import { isAllowedOrigin, verifyNeonSessionToken } from "../lib/server-auth.js";

function reply(res, status, body) {
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("X-Content-Type-Options", "nosniff");
  return res.status(status).json(body);
}

async function authenticate(req) {
  const authorization = req.headers.authorization || "";
  if (!authorization.toLowerCase().startsWith("bearer ")) return false;
  try { return Boolean(await verifyNeonSessionToken(authorization.slice(7).trim())); }
  catch { return false; }
}

async function getModels() {
  if (!process.env.NEON_AI_GATEWAY_BASE_URL || !process.env.NEON_AI_GATEWAY_TOKEN) {
    throw new Error("AI_GATEWAY_NOT_CONFIGURED");
  }
  const base = process.env.NEON_AI_GATEWAY_BASE_URL.endsWith("/")
    ? process.env.NEON_AI_GATEWAY_BASE_URL
    : process.env.NEON_AI_GATEWAY_BASE_URL + "/";
  const response = await fetch(new URL("v1/models", base), {
    headers: { Authorization: "Bearer " + process.env.NEON_AI_GATEWAY_TOKEN },
  });
  if (!response.ok) throw new Error("MODEL_CATALOG_UNAVAILABLE");
  const data = await response.json();
  return (data.data || []).filter((model) => model.enabled === true);
}

export default async function handler(req, res) {
  if (!["GET", "POST"].includes(req.method)) return reply(res, 405, { error: "method_not_allowed" });
  if (req.headers.origin && !isAllowedOrigin(req)) return reply(res, 403, { error: "origin_not_allowed" });
  if (!await authenticate(req)) return reply(res, 401, { error: "سجّل الدخول أولاً لاستخدام اسأل سنير." });

  if (req.method === "GET") {
    try {
      const models = await getModels();
      return reply(res, 200, { models: models.map(({ id, name }) => ({ id, name })) });
    } catch (error) {
      return reply(res, 503, { error: error.message === "AI_GATEWAY_NOT_CONFIGURED"
        ? "لم يتم إعداد بوابة الذكاء الاصطناعي بعد."
        : "تعذر تحميل النماذج المتاحة." });
    }
  }

  const body = req.body && typeof req.body === "object" ? req.body : {};
  if (!Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > 12) {
    return reply(res, 400, { error: "أرسل من 1 إلى 12 رسالة في كل طلب." });
  }
  const messages = body.messages.map((message) => {
    if (!message || !["user", "assistant"].includes(message.role) ||
        typeof message.content !== "string" || message.content.length > 4000) return null;
    return { role: message.role, content: message.content };
  });
  if (messages.some((message) => !message) || !messages.some((message) => message.role === "user")) {
    return reply(res, 400, { error: "محتوى الرسائل غير صالح." });
  }

  try {
    const models = await getModels();
    if (!models.length) return reply(res, 503, { error: "لا توجد نماذج مفعّلة في بوابة Neon. تحقق من الرصيد وإتاحة النماذج." });
    const requested = typeof body.model === "string" ? body.model : "";
    const selected = models.find((model) => model.id === requested) ||
      models.find((model) => model.id === "gpt-5-mini") || models[0];
    const base = process.env.NEON_AI_GATEWAY_BASE_URL.endsWith("/")
      ? process.env.NEON_AI_GATEWAY_BASE_URL
      : process.env.NEON_AI_GATEWAY_BASE_URL + "/";
    const response = await fetch(new URL("v1/chat/completions", base), {
      method: "POST",
      headers: {
        Authorization: "Bearer " + process.env.NEON_AI_GATEWAY_TOKEN,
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
    if (!response.ok) return reply(res, 502, { error: response.status === 403
      ? "النموذج غير متاح حالياً لهذا الحساب أو لا يوجد رصيد كافٍ."
      : "تعذر على نموذج الذكاء الاصطناعي إكمال الإجابة." });
    const answer = result?.choices?.[0]?.message?.content;
    if (typeof answer !== "string" || !answer.trim()) return reply(res, 502, { error: "وصل رد فارغ من النموذج." });
    return reply(res, 200, { reply: answer.trim(), model: selected.id });
  } catch (error) {
    return reply(res, 502, { error: error.message === "AI_GATEWAY_NOT_CONFIGURED"
      ? "لم يتم إعداد بوابة الذكاء الاصطناعي بعد."
      : "حدث خطأ أثناء الاتصال بالمساعد." });
  }
}
