import { createRemoteJWKSet, jwtVerify } from "jose";
import pg from "pg";

const { Pool } = pg;
const requiredEnv = ["DATABASE_URL", "NEON_AUTH_BASE_URL", "NEON_AUTH_JWKS_URL"];
for (const key of requiredEnv) {
  if (!process.env[key]) throw new Error(`Missing required environment variable: ${key}`);
}

const allowedOrigins = new Set([
  "https://mualimi-sudani.pages.dev",
  "http://localhost:8788",
  "http://127.0.0.1:8788",
]);
const issuer = new URL(process.env.NEON_AUTH_BASE_URL).origin;
const jwks = createRemoteJWKSet(new URL(process.env.NEON_AUTH_JWKS_URL));
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3, idleTimeoutMillis: 30_000 });

function corsHeaders(origin) {
  const headers = new Headers({ "Vary": "Origin" });
  if (origin && allowedOrigins.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");
    headers.set("Access-Control-Max-Age", "600");
  }
  return headers;
}

function json(data, status = 200, headers = new Headers()) {
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(data), { status, headers });
}

async function readJson(request, maxBytes = 12_000) {
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > maxBytes) {
    throw Object.assign(new Error("Payload too large"), { status: 413 });
  }
  if (!request.body) throw Object.assign(new Error("Invalid JSON"), { status: 400 });
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw Object.assign(new Error("Payload too large"), { status: 413 });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const raw = new TextDecoder().decode(
    chunks.reduce((all, chunk) => {
      const joined = new Uint8Array(all.length + chunk.length);
      joined.set(all);
      joined.set(chunk, all.length);
      return joined;
    }, new Uint8Array()),
  );
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error("Invalid JSON"), { status: 400 });
  }
}

async function authenticate(request) {
  const header = request.headers.get("authorization") || "";
  if (!/^Bearer\s+\S+$/i.test(header)) return null;
  try {
    const { payload } = await jwtVerify(header.replace(/^Bearer\s+/i, ""), jwks, { issuer });
    if (typeof payload.sub !== "string" || !payload.sub) return null;
    return payload.sub;
  } catch {
    return null;
  }
}

async function resolveProfile(authUserId) {
  const result = await pool.query(
    "SELECT id, full_name, email, role FROM public.app_profiles WHERE auth_user_id = $1 LIMIT 1",
    [authUserId],
  );
  return result.rows[0] || null;
}

function positiveId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

async function handle(request) {
  const origin = request.headers.get("origin");
  const headers = corsHeaders(origin);

  if (request.method === "OPTIONS") {
    if (origin && !allowedOrigins.has(origin)) return new Response(null, { status: 403, headers });
    return new Response(null, { status: 204, headers });
  }
  if (origin && !allowedOrigins.has(origin)) return json({ error: "Origin not allowed" }, 403, headers);

  const authUserId = await authenticate(request);
  if (!authUserId) return json({ error: "Unauthorized" }, 401, headers);

  const profile = await resolveProfile(authUserId);
  if (!profile) return json({ error: "profile_not_provisioned" }, 409, headers);

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, "") || "/";

  if (request.method === "GET" && path === "/api/me") {
    const onboarding = await pool.query(
      "SELECT status, current_step, study_year, university, preferred_subject_id, learning_goals, started_at, completed_at, updated_at FROM public.student_onboarding WHERE student_id = $1",
      [profile.id],
    );
    return json({ profile, onboarding: onboarding.rows[0] || null }, 200, headers);
  }

  if (request.method === "PUT" && path === "/api/me/onboarding") {
    const body = await readJson(request);
    const allowed = ["study_year", "university", "preferred_subject_id", "learning_goals", "current_step"];
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some((key) => !allowed.includes(key))) {
      return json({ error: "Invalid fields" }, 400, headers);
    }
    const studyYear = body.study_year ?? null;
    const university = body.university == null ? null : String(body.university).trim();
    const subjectId = body.preferred_subject_id ?? null;
    const goals = body.learning_goals == null ? null : String(body.learning_goals).trim();
    const step = body.current_step ?? "profile";
    const steps = new Set(["welcome", "profile", "choose_subject", "explore_content", "first_exam", "completed"]);
    if ((studyYear !== null && (!Number.isInteger(studyYear) || studyYear < 1 || studyYear > 10)) ||
        (university !== null && university.length > 200) ||
        (subjectId !== null && !positiveId(subjectId)) ||
        (goals !== null && goals.length > 1000) || !steps.has(step)) {
      return json({ error: "Invalid onboarding values" }, 422, headers);
    }
    const result = await pool.query(
      `INSERT INTO public.student_onboarding
        (student_id, study_year, university, preferred_subject_id, learning_goals, current_step, status, completed_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $6 = 'completed' THEN 'completed' ELSE 'in_progress' END,
         CASE WHEN $6 = 'completed' THEN now() ELSE NULL END, now())
       ON CONFLICT (student_id) DO UPDATE SET
         study_year = EXCLUDED.study_year,
         university = EXCLUDED.university,
         preferred_subject_id = EXCLUDED.preferred_subject_id,
         learning_goals = EXCLUDED.learning_goals,
         current_step = EXCLUDED.current_step,
         status = EXCLUDED.status,
         completed_at = EXCLUDED.completed_at,
         updated_at = now()
       RETURNING status, current_step, study_year, university, preferred_subject_id, learning_goals, started_at, completed_at, updated_at`,
      [profile.id, studyYear, university, subjectId, goals, step],
    );
    return json({ onboarding: result.rows[0] }, 200, headers);
  }

  if (request.method === "GET" && path === "/api/me/support-tickets") {
    const result = await pool.query(
      "SELECT id, category, subject, message, status, admin_response, created_at, updated_at FROM public.student_support_tickets WHERE student_id = $1 ORDER BY created_at DESC LIMIT 50",
      [profile.id],
    );
    return json({ tickets: result.rows }, 200, headers);
  }

  if (request.method === "POST" && path === "/api/me/support-tickets") {
    const body = await readJson(request);
    const categories = new Set(["general", "account", "content", "exam", "technical"]);
    const category = body?.category ?? "general";
    const subject = typeof body?.subject === "string" ? body.subject.trim() : "";
    const message = typeof body?.message === "string" ? body.message.trim() : "";
    if (!categories.has(category) || subject.length < 3 || subject.length > 160 ||
        message.length < 5 || message.length > 5000) {
      return json({ error: "Invalid support ticket" }, 422, headers);
    }
    const result = await pool.query(
      "INSERT INTO public.student_support_tickets (student_id, category, subject, message) VALUES ($1, $2, $3, $4) RETURNING id, category, subject, message, status, created_at",
      [profile.id, category, subject, message],
    );
    return json({ ticket: result.rows[0] }, 201, headers);
  }

  return json({ error: "Not found" }, 404, headers);
}

export default {
  async fetch(request) {
    try {
      return await handle(request);
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : 500;
      if (status >= 500) console.error("Student API request failed");
      return json({ error: status === 500 ? "Internal server error" : error.message }, status, corsHeaders(request.headers.get("origin")));
    }
  },
};
