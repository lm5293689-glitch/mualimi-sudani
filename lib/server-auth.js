import { createRemoteJWKSet, jwtVerify } from "jose";

export const AUTH_BASE_URL = "https://ep-nameless-leaf-bo7uny6x.neonauth.c-11.us-east-2.aws.neon.tech/neondb/auth";
export const AUTH_ISSUER = new URL(AUTH_BASE_URL).origin;
const JWKS_URL = process.env.NEON_AUTH_JWKS_URL || AUTH_BASE_URL + "/.well-known/jwks.json";
const JWKS = createRemoteJWKSet(new URL(JWKS_URL));

export function getRequestOrigin(req) {
  const value = req.headers.origin;
  if (typeof value !== "string") return "";
  try { return new URL(value).origin; } catch { return ""; }
}

export function isAllowedOrigin(req) {
  const origin = getRequestOrigin(req);
  if (!origin) return false;
  const configured = process.env.APP_ORIGIN;
  if (configured) {
    try { if (origin === new URL(configured).origin) return true; } catch {}
  }
  const vercelUrl = process.env.VERCEL_URL;
  if (vercelUrl && origin === "https://" + vercelUrl) return true;
  return origin === "https://mualimi-sudani-preview-alooooshmk-6487.vercel.app" ||
    origin === "https://mualimi-sudani.pages.dev" ||
    origin === "https://feat-platform-expansion-v2.mualimi-sudani.pages.dev" ||
    origin === "https://feat-primary-navigation-hier.mualimi-sudani.pages.dev";
}

export async function verifyNeonSessionToken(token) {
  if (typeof token !== "string" || token.length < 40 || token.length > 8192 || /[;\\r\\n]/.test(token)) {
    return null;
  }
  const { payload } = await jwtVerify(token, JWKS, {
    issuer: AUTH_ISSUER,
    algorithms: ["EdDSA"],
  });
  if (typeof payload.sub !== "string" || !payload.sub) return null;
  return payload;
}
