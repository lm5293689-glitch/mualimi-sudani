const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});

function sameOrigin(request) {
  const origin = request.headers.get("Origin");
  return !origin || new URL(origin).host === new URL(request.url).host;
}

async function requireSession(request, env) {
  if (!env.NEON_AUTH_URL) throw new Error("AUTH_NOT_CONFIGURED");
  const cookie = request.headers.get("Cookie");
  if (!cookie) return false;
  const authUrl = new URL("/api/auth/get-session", env.NEON_AUTH_URL);
  const response = await fetch(authUrl, {
    headers: { Cookie: cookie, Accept: "application/json" },
    redirect: "manual",
  });
  if (!response.ok) return false;
  const session = await response.json().catch(() => null);
  return Boolean(session && session.user && session.session);
}

async function getModels(env) {
  if (!env.NEON_AI_GATEWAY_BASE_URL || !env.NEON_AI_GATEWAY_TOKEN) {
    throw new Error("AI_GATEWAY_NOT_CONFIGURED");
  }
  const response = await fetch(new URL("/v1/models", env.NEON_AI_GATEWAY_BASE_URL), {
    headers: { Authorization: `Bearer ${env.NEON_AI_GATEWAY_TOKEN}` },
  });
  if (!response.ok) throw new Error("MODEL_CATALOG_UNAVAILABLE");
  const data = await response.json();
  return (data.data || []).filter((model) => model.enabled === true);
}

export async function onRequestGet({ request, env }) {
  if (!sameOrigin(request)) return json({ error: "طلب غير مسموح." }, 403);
  let authenticated = false;
  try { authenticated = await requireSession(request, env); }
  catch (error) {
    if (error.message === "AUTH_NOT_CONFIGURED") return json({ error: "لم يكتمل إعداد تسجيل الدخول على الخادم." }, 503);
    return json({ error: "تعذر التحقق من جلسة الدخول." }, 502);
  }
  if (!authenticated) return json({ error: "سجّل الدخول أولاً لاستخدام اسأل سنير." }, 401);
  try {
    const models = await getModels(env);
    return json({ models: models.map(({ id, name }) => ({ id, name })) });
  } catch (error) {
    return json({ error: error.message === "AI_GATEWAY_NOT_CONFIGURED" ? "لم يتم إعداد بوابة الذكاء الاصطناعي بعد." : "تعذر تحميل النماذج المتاحة." }, 503);
  }
}

export async function onRequestPost({ request, env }) {
  if (!sameOrigin(request)) return json({ error: "طلب غير مسموح." }, 403);
  let authenticated = false;
  try { authenticated = await requireSession(request, env); }
  catch (error) {
    if (error.message === "AUTH_NOT_CONFIGURED") return json({ error: "لم يكتمل إعداد تسجيل الدخول على الخادم." }, 503);
    return json({ error: "تعذر التحقق من جلسة الدخول." }, 502);
  }
  if (!authenticated) return json({ error: "سجّل الدخول أولاً لاستخدام اسأل سنير." }, 401);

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
    const endpoint = new URL("/v1/chat/completions", env.NEON_AI_GATEWAY_BASE_URL);
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.NEON_AI_GATEWAY_TOKEN}`,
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
    if (!response.ok) {
      return json({ error: response.status === 403
        ? "النموذج غير متاح حالياً لهذا الحساب أو لا يوجد رصيد كافٍ."
        : "تعذر على نموذج الذكاء الاصطناعي إكمال الإجابة." }, 502);
    }
    const reply = result?.choices?.[0]?.message?.content;
    if (typeof reply !== "string" || !reply.trim()) return json({ error: "وصل رد فارغ من النموذج." }, 502);
    return json({ reply: reply.trim(), model: selected.id });
  } catch (error) {
    if (error.message === "AI_GATEWAY_NOT_CONFIGURED") return json({ error: "لم يتم إعداد بوابة الذكاء الاصطناعي بعد." }, 503);
    return json({ error: "حدث خطأ أثناء الاتصال بالمساعد." }, 502);
  }
}
