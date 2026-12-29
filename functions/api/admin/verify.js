const AUTH_URL = "https://ep-nameless-leaf-bo7uny6x.neonauth.c-11.us-east-2.aws.neon.tech/neondb/auth";

export async function onRequestPost({ request }) {
  const origin = request.headers.get("Origin") || "";
  if (origin !== "https://mualimi-sudani.pages.dev") {
    return Response.json({ authorized: false, error: "origin_not_allowed" }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }

  let body;
  try { body = await request.json(); } catch {
    return Response.json({ authorized: false }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  const token = typeof body?.sessionToken === "string" ? body.sessionToken.trim() : "";
  if (token.length < 16 || token.length > 2048 || /[;\r\n]/.test(token)) {
    return Response.json({ authorized: false }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  try {
    const cookie = [
      "better-auth.session_token=" + encodeURIComponent(token),
      "__Secure-better-auth.session_token=" + encodeURIComponent(token)
    ].join("; ");
    const verified = await fetch(AUTH_URL + "/get-session", {
      method: "GET",
      headers: { "Cookie": cookie, "Accept": "application/json", "Origin": "https://mualimi-sudani.pages.dev" },
      redirect: "error",
      cf: { cacheTtl: 0 }
    });
    if (!verified.ok) {
      return Response.json({ authorized: false }, { status: 401, headers: { "Cache-Control": "no-store" } });
    }
    const payload = await verified.json();
    const user = payload?.user || payload?.data?.user;
    const session = payload?.session || payload?.data?.session;
    if (!user || !session) {
      return Response.json({ authorized: false }, { status: 401, headers: { "Cache-Control": "no-store" } });
    }
    const email = String(user.email || "").toLowerCase();
    const authorized = user.role === "admin" && email === "aloooosh.m.k@gmail.com";
    if (!authorized) {
      return Response.json({ authorized: false }, { status: 403, headers: { "Cache-Control": "no-store" } });
    }
    return Response.json({
      authorized: true,
      user: { email: user.email, name: user.name || user.email, role: user.role }
    }, { headers: { "Cache-Control": "no-store", "Vary": "Origin" } });
  } catch {
    return Response.json({ authorized: false, error: "session_verification_failed" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
