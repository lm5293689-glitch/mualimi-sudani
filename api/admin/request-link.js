import { AUTH_BASE_URL, getRequestOrigin, isAllowedOrigin } from "../../lib/server-auth.js";

function reply(res, status, body) {
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("X-Content-Type-Options", "nosniff");
  return res.status(status).json(body);
}

export default async function handler(req, res) {
  if (req.method !== "POST") return reply(res, 405, { sent: false, error: "method_not_allowed" });
  if (!isAllowedOrigin(req)) return reply(res, 403, { sent: false, error: "origin_not_allowed" });
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  if (email !== "aloooosh.m.k@gmail.com") {
    return reply(res, 403, { sent: false, error: "not_authorized", message: "هذا البريد غير مفوض لدخول بوابة المشرفين." });
  }
  const origin = getRequestOrigin(req);
  const appOrigin = process.env.APP_ORIGIN ? new URL(process.env.APP_ORIGIN).origin : origin;
  try {
    const response = await fetch(AUTH_BASE_URL + "/sign-in/magic-link", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", Origin: appOrigin },
      body: JSON.stringify({ email, callbackURL: appOrigin + "/admin.html" }),
      redirect: "error",
    });
    if (!response.ok) {
      console.error("Admin magic-link request rejected", response.status);
      return reply(res, 502, { sent: false, error: "email_send_failed", message: "تعذر إرسال رابط الدخول الآن. تحقق من إعدادات البريد وحاول مجدداً." });
    }
    return reply(res, 200, { sent: true, message: "إذا كان الحساب مفوضاً ومسجلاً، أُرسل رابط دخول مؤقت إلى البريد المعتمد." });
  } catch (error) {
    console.error("Admin magic-link service unavailable", error?.name || "UnknownError");
    return reply(res, 502, { sent: false, error: "auth_unavailable", message: "خدمة تسجيل الدخول غير متاحة مؤقتاً." });
  }
}
