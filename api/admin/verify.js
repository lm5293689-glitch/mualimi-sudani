import { neon } from "@neondatabase/serverless";
import { isAllowedOrigin, verifyNeonSessionToken } from "../../lib/server-auth.js";

function reply(res, status, body) {
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("X-Content-Type-Options", "nosniff");
  return res.status(status).json(body);
}

export default async function handler(req, res) {
  if (req.method !== "POST") return reply(res, 405, { authorized: false, error: "method_not_allowed" });
  if (!isAllowedOrigin(req)) return reply(res, 403, { authorized: false, error: "origin_not_allowed" });
  const token = typeof req.body?.sessionToken === "string" ? req.body.sessionToken.trim() : "";
  if (!token) return reply(res, 401, { authorized: false, error: "invalid_session" });
  if (!process.env.DATABASE_URL) return reply(res, 503, { authorized: false, error: "admin_verification_not_configured" });

  let payload;
  try {
    payload = await verifyNeonSessionToken(token);
    if (!payload) return reply(res, 401, { authorized: false, error: "invalid_session" });
  } catch (error) {
    console.warn("Admin JWT verification rejected", error?.name || "JWTError");
    return reply(res, 401, { authorized: false, error: "invalid_session" });
  }

  try {
    const sql = neon(process.env.DATABASE_URL);
    const rows = await sql`SELECT email, full_name, role, is_super_admin
      FROM public.app_profiles WHERE auth_user_id = ${payload.sub} LIMIT 1`;
    const profile = rows[0];
    const authorized = Boolean(
      profile &&
      profile.role === "admin" &&
      profile.is_super_admin === true &&
      String(profile.email || "").toLowerCase() === "aloooosh.m.k@gmail.com"
    );
    if (!authorized) return reply(res, 403, { authorized: false, error: "admin_access_required" });
    return reply(res, 200, {
      authorized: true,
      user: { email: profile.email, name: profile.full_name || profile.email, role: "admin" },
    });
  } catch (error) {
    console.error("Admin profile lookup failed", error?.name || "DatabaseError");
    return reply(res, 503, { authorized: false, error: "admin_verification_unavailable" });
  }
}
