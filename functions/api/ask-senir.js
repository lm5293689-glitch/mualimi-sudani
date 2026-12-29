const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});

const AUTH_BASE = "https://ep-nameless-leaf-bo7uny6x.neonauth.c-11.us-east-2.aws.neon.tech/neondb/auth";
const AUTH_JWKS = "https://ep-nameless-leaf-bo7uny6x.neonauth.c-11.us-east-2.aws.neon.tech/neondb/auth/.well-known/jwks.json";
const AUTH_ISSUER = new URL(AUTH_BASE).origin;
let jwksCache = null;
let jwksFetchedAt = 0;

function base64urlBytes(value) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function getJwks(env) {
  const now = Date.now();
  if (jwksCache && now - jwksFetchedAt < 5 * 60 * 1000) return jwksCache;
  const url = env.NEON_AUTH_JWKS_URL || AUTH_JWKS;
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error("JWKS_UNAVAILABLE");
  jwksCache = await response.json();
  jwksFetchedAt = now;
  return jwksCache;
}

async function verifySessionToken(request, env) {
  const authorization = request.headers.get("Authorization") || "";
  if (!authorization.toLowerCase().startsWith("bearer ")) return false;
  const token = authorization.slice(7).trim();
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  try {
    const header = JSON.parse(new TextDecoder().decode(base64urlBytes(parts[0])));
    const claims = JSON.parse(new TextDecoder().decode(base64urlBytes(parts[1])));
    const now = Math.floor(Date.now() / 1000);
    if (header.alg !== "EdDSA" || !header.kid || claims.iss !== AUTH_ISSUER ||
        !claims.sub || typeof claims.exp !== "number" || claims.exp <= now ||
        (typeof claims.nbf === "number" && claims.nbf > now)) return false;
    const jwks = await getJwks(env);
    const jwk = (jwks.keys || []).find((key) => key.kid === header.kid && key.kty === "OKP" && key.crv === "Ed25519");
    if (!jwk) return false;
    const publicKey = await crypto.subtle.importKey("raw", base64urlBytes(jwk.x), { name: "Ed25519" }, false, ["verify"]);
    const signed = new TextEncoder().encode(parts[0] + "." + parts[1]);
    return await crypto.subtle.verify({ name: "Ed25519" }, publicKey, base64urlBytes(parts[2]), signed);
  } catch {
    return false;
  }
}

async function getModels(env) {
  if (!env.NEON_AI_GATEWAY_BASE_URL || !env.NEON_AI_GATEWAY_TOKEN) throw new Error("AI_GATEWAY_NOT_CONFIGURED");
  const response = await fetch(new URL("/v1/models", env.NEON_AI_GATEWAY_BASE_URL), {
    headers: { Authorization: "Bearer " + env.NEON_AI_GATEWAY_TOKEN },
  });
  if (!response.ok) throw new Error("MODEL_CATALOG_UNAVAILABLE");
  const data = await response.json();
  return (data.data || []).filter((model) => model.enabled === true);
}

export async function onRequestGet({ request, env }) {
  if (!await verifySessionToken(request, env)) return json({ error: "سجّل الدخول أولاً لاستخدام اسأل سنير." }, 401);
  try {
    const models = await getModels(env);
    return json({ models: models.map(({ id, name }) => ({ id, name })) });
  } catch (error) {
    return json({ error: error.message === "AI_GATEWAY_NOT_CONFIGURED" ? "لم يتم إعداد بوابة الذكاء الاصطناعي بعد." : "تعذر تحميل النماذج المتاحة." }, 503);
  }
}

export async function onRequestPost({ request, env }) {
  if (!await verifySessionToken(request, env)) return json({ error: "سجّل الدخول أولاً لاستخدام اسأل سنير." }, 401);
  let body;
  try { body = await request.json(); } catch { return json({ error: "صيغة الطلب غير صحيحة." }, 400); }
  if (!Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > 12) {
    return json({ error: "أرسل من 1 إلى 12 رسالة في كل طلب." }, 400);
  }
  const messages = body.messages.map((message) => {
    if (!message || !["user", "assistant"].includes(message.role) ||
        typeof message.content !== "string" || message.content.length > 4000) return null;
    return { role: message.role, content: message.content };
  });
  if (messages.some((message) => !message) || !messages.some((message) => message.role === "user")) {
    return json({ error: "محتوى الرسائل غير صالح." }, 400);
  }
  try {
    const models = await getModels(env);
    if (!models.length) return json({ error: "لا توجد نماذج مفعّلة في بوابة Neon. تحقق من الرصيد وإتاحة النماذج." }, 503);
    const requested = typeof body.model === "string" ? body.model : "";
    const selected = models.find((model) => model.id === requested) ||
      models.find((model) => model.id === "gpt-5-mini") || models[0];
    const response = await fetch(new URL("/v1/chat/completions", env.NEON_AI_GATEWAY_BASE_URL), {
      method: "POST",
      headers: {
        Authorization: "Bearer " + env.NEON_AI_GATEWAY_TOKEN,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: selected.id,
        messages: [
          { role: "system", content: "أنت اسأل سنير، مساعد تعليمي طبي باللغة العربية. اشرح المفاهيم الطبية بدقة ووضوح، وميّز بين المعلومات التعليمية والنصيحة الطبية الفردية. لا تختلق مراجع أو جرعات أو حقائق؛ صرّح بعدم اليقين عند الحاجة، وشجّع الرجوع إلى المراجع الطبية المعتمدة والإشراف السريري. لا تطلب بيانات تعريفية أو معلومات مرضى." },
          ...messages,
        ],
        temperature: 0.3,
        max_tokens: 1200,
      }),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) return json({ error: response.status === 403
      ? "النموذج غير متاح حالياً لهذا الحساب أو لا يوجد رصيد كافٍ."
      : "تعذر على نموذج الذكاء الاصطناعي إكمال الإجابة." }, 502);
    const reply = result && result.choices && result.choices[0] && result.choices[0].message && result.choices[0].message.content;
    if (typeof reply !== "string" || !reply.trim()) return json({ error: "وصل رد فارغ من النموذج." }, 502);
    return json({ reply: reply.trim(), model: selected.id });
  } catch (error) {
    return json({ error: error.message === "AI_GATEWAY_NOT_CONFIGURED" ? "لم يتم إعداد بوابة الذكاء الاصطناعي بعد." : "حدث خطأ أثناء الاتصال بالمساعد." }, 502);
  }
}
