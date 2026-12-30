import { createRemoteJWKSet, jwtVerify } from "jose";

const AUTH_ISSUER = "https://ep-nameless-leaf-bo7uny6x.neonauth.c-11.us-east-2.aws.neon.tech";
const JWKS = createRemoteJWKSet(new URL(
  "https://ep-nameless-leaf-bo7uny6x.neonauth.c-11.us-east-2.aws.neon.tech/neondb/auth/.well-known/jwks.json"
));

// This immutable Neon user ID is the only account allowed into the owner dashboard.
const OWNER_USER_ID = "53bb61c4-6e15-43b5-a9fd-66169336d396";
const OWNER_EMAIL = "aloooosh.m.k@gmail.com";
const ALLOWED_ORIGINS = new Set([
  "https://mualimi-sudani.vercel.app",
  "https://mualimi-sudani-alooooshmk-6487.vercel.app",
  "https://mualimi-sudani-git-main-alooooshmk-6487.vercel.app",
  "https://mualimi-sudani-cjxflcvbf-alooooshmk-6487.vercel.app",
  "https://mualimi-sudani.pages.dev"
]);

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("Vary", "Origin, Authorization");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ authorized: false, error: "method_not_allowed" });
  }

  const origin = req.headers.origin || "";
  if (!ALLOWED_ORIGINS.has(origin)) {
    return res.status(403).json({ authorized: false, error: "origin_not_allowed" });
  }

  const authorization = String(req.headers.authorization || "");
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || "";
  if (!token || token.length > 8192 || /[\r\n]/.test(token)) {
    return res.status(401).json({ authorized: false, error: "missing_bearer_token" });
  }

  try {
    // Neon Managed Auth returns a short-lived EdDSA JWT in session.token.
    // Verify its signature and issuer/audience using Neon's published JWKS.
    const { payload } = await jwtVerify(token, JWKS, {
      issuer: AUTH_ISSUER,
      audience: AUTH_ISSUER,
      algorithms: ["EdDSA"]
    });

    const userId = String(payload.sub || "");
    const email = String(payload.email || "").trim().toLowerCase();

    // Do not trust a role sent by the browser. The verified immutable user ID
    // and verified JWT email identify the single platform owner.
    if (userId !== OWNER_USER_ID || email !== OWNER_EMAIL) {
      return res.status(403).json({ authorized: false, error: "owner_access_denied" });
    }

    return res.status(200).json({
      authorized: true,
      user: {
        id: userId,
        email: OWNER_EMAIL,
        name: String(payload.name || OWNER_EMAIL),
        role: "owner"
      }
    });
  } catch (error) {
    console.error("Neon owner JWT verification failed:", error?.code || error?.name || "verification_error");
    return res.status(401).json({ authorized: false, error: "invalid_or_expired_neon_token" });
  }
}
