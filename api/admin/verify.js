const AUTH_URL = "https://ep-nameless-leaf-bo7uny6x.neonauth.c-11.us-east-2.aws.neon.tech/neondb/auth";
const ALLOWED_ORIGINS = new Set([
  "https://mualimi-sudani.vercel.app",
  "https://mualimi-sudani-alooooshmk-6487.vercel.app",
  "https://mualimi-sudani-git-main-alooooshmk-6487.vercel.app",
  "https://mualimi-sudani.pages.dev",
]);

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Vary", "Origin");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ authorized: false, error: "method_not_allowed" });
  }

  const origin = req.headers.origin || "";
  if (!ALLOWED_ORIGINS.has(origin)) {
    return res.status(403).json({ authorized: false, error: "origin_not_allowed" });
  }

  const body = typeof req.body === "string"
    ? (() => { try { return JSON.parse(req.body); } catch { return null; } })()
    : req.body;
  const token = typeof body?.sessionToken === "string" ? body.sessionToken.trim() : "";
  if (token.length < 16 || token.length > 2048 || /[;\r\n]/.test(token)) {
    return res.status(401).json({ authorized: false, error: "invalid_session_token" });
  }

  try {
    const cookieValue = encodeURIComponent(token);
    // Neon Managed Better Auth uses the neon-auth cookie prefix.
    const cookie = [
      "neon-auth.session_token=" + cookieValue,
      "__Secure-neon-auth.session_token=" + cookieValue,
    ].join("; ");

    const verification = await fetch(AUTH_URL + "/get-session", {
      method: "GET",
      headers: {
        Cookie: cookie,
        Accept: "application/json",
        Origin: "https://mualimi-sudani.vercel.app",
      },
      redirect: "error",
      cache: "no-store",
    });

    if (!verification.ok) {
      return res.status(401).json({ authorized: false, error: "invalid_or_expired_session" });
    }

    const payload = await verification.json();
    const user = payload?.user || payload?.data?.user;
    const session = payload?.session || payload?.data?.session;
    if (!user || !session) {
      return res.status(401).json({ authorized: false, error: "session_not_found" });
    }

    const email = String(user.email || "").trim().toLowerCase();
    if (user.role !== "admin" || email !== "aloooosh.m.k@gmail.com") {
      return res.status(403).json({ authorized: false, error: "admin_access_denied" });
    }

    return res.status(200).json({
      authorized: true,
      user: { email: user.email, name: user.name || user.email, role: user.role },
    });
  } catch {
    return res.status(502).json({ authorized: false, error: "session_verification_unavailable" });
  }
}
