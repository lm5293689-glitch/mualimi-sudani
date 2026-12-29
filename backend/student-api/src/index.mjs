import { createRemoteJWKSet, jwtVerify } from "jose";
import pg from "pg";

const { Pool } = pg;
const requiredEnv = ["DATABASE_URL", "NEON_AUTH_BASE_URL", "NEON_AUTH_JWKS_URL"];
for (const key of requiredEnv) {
  if (!process.env[key]) throw new Error(`Missing required environment variable: ${key}`);
}

const allowedOrigins = new Set([
  "https://mualimi-sudani.pages.dev",
  "https://feat-platform-expansion-v2.mualimi-sudani.pages.dev",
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

  // Safe first-login provisioning: the verified JWT subject is the only identity key.
  // The client may provide a display name, but can never choose a profile ID or role.
  if (request.method === "POST" && (new URL(request.url).pathname.replace(/\/$/, "") || "/") === "/api/me/profile") {
    const body = await readJson(request);
    const fullName = typeof body?.full_name === "string" ? body.full_name.trim() : "";
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some((key) => key !== "full_name") ||
        fullName.length < 2 || fullName.length > 160) {
      return json({ error: "Invalid profile details" }, 422, headers);
    }
    await pool.query(
      "INSERT INTO public.app_profiles (auth_user_id, full_name, role) VALUES ($1, $2, 'student') ON CONFLICT (auth_user_id) DO NOTHING",
      [authUserId, fullName],
    );
    const provisioned = await resolveProfile(authUserId);
    return json({ profile: provisioned }, 200, headers);
  }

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


  // Public catalogue endpoints still require a valid student profile in this initial API version.
  if (request.method === "GET" && path === "/api/events") {
    const result = await pool.query(
      "SELECT id, title, description, event_type, starts_at, ends_at, location, registration_url, capacity FROM public.community_events WHERE status = 'published' AND starts_at >= now() ORDER BY starts_at ASC LIMIT 100",
    );
    return json({ events: result.rows }, 200, headers);
  }

  if (request.method === "GET" && path === "/api/opportunities") {
    const type = url.searchParams.get("type");
    const allowedTypes = new Set(["job", "volunteer", "training", "scholarship"]);
    if (type && !allowedTypes.has(type)) return json({ error: "Invalid opportunity type" }, 400, headers);
    const result = await pool.query(
      "SELECT id, opportunity_type, title, organization, description, location, source_url, application_url, deadline FROM public.opportunities WHERE status = 'published' AND ($1::text IS NULL OR opportunity_type = $1) AND (deadline IS NULL OR deadline >= now()) ORDER BY deadline ASC NULLS LAST, created_at DESC LIMIT 100",
      [type || null],
    );
    return json({ opportunities: result.rows }, 200, headers);
  }


  if (request.method === "GET" && path === "/api/me/subscription") {
    const result = await pool.query(
      "SELECT s.id, s.plan_code, s.status, s.current_period_start, s.current_period_end, p.name AS plan_name FROM public.student_subscriptions s JOIN public.subscription_plans p ON p.code = s.plan_code WHERE s.student_id = $1 ORDER BY s.created_at DESC LIMIT 1",
      [profile.id],
    );
    return json({ subscription: result.rows[0] || { plan_code: "free", status: "active", plan_name: "الخطة المجانية" } }, 200, headers);
  }

  if (request.method === "POST" && path === "/api/me/event-registrations") {
    const body = await readJson(request);
    const eventId = body?.event_id;
    if (Object.keys(body || {}).some((key) => key !== "event_id") || !positiveId(eventId)) {
      return json({ error: "Invalid event registration" }, 422, headers);
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const event = await client.query(
        "SELECT id, capacity, starts_at FROM public.community_events WHERE id = $1 AND status = 'published' FOR UPDATE",
        [eventId],
      );
      if (!event.rows[0] || new Date(event.rows[0].starts_at) <= new Date()) {
        await client.query("ROLLBACK");
        return json({ error: "Event unavailable" }, 409, headers);
      }
      if (event.rows[0].capacity !== null) {
        const count = await client.query(
          "SELECT count(*)::int AS registered FROM public.event_registrations WHERE event_id = $1 AND status = 'registered'",
          [eventId],
        );
        if (count.rows[0].registered >= event.rows[0].capacity) {
          await client.query("ROLLBACK");
          return json({ error: "Event is full" }, 409, headers);
        }
      }
      const result = await client.query(
        "INSERT INTO public.event_registrations (event_id, student_id) VALUES ($1, $2) ON CONFLICT (event_id, student_id) DO NOTHING RETURNING id, event_id, status, created_at",
        [eventId, profile.id],
      );
      if (!result.rows[0]) {
        await client.query("ROLLBACK");
        return json({ error: "Already registered" }, 409, headers);
      }
      await client.query("COMMIT");
      return json({ registration: result.rows[0] }, 201, headers);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  if (request.method === "GET" && path === "/api/plans") {
    const result = await pool.query(
      "SELECT code, name, description, price_minor, currency, billing_interval FROM public.subscription_plans WHERE is_active = true ORDER BY CASE code WHEN 'free' THEN 0 WHEN 'student_plus' THEN 1 ELSE 2 END",
    );
    return json({ plans: result.rows }, 200, headers);
  }

  if (request.method === "GET" && path === "/api/community/posts") {
    const result = await pool.query(
      "SELECT p.id, p.title, p.body, p.category, p.created_at, a.full_name AS author_name FROM public.community_posts p JOIN public.app_profiles a ON a.id = p.author_id WHERE p.moderation_status = 'published' ORDER BY p.created_at DESC LIMIT 50",
    );
    return json({ posts: result.rows }, 200, headers);
  }

  if (request.method === "POST" && path === "/api/me/community-posts") {
    const body = await readJson(request);
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    const content = typeof body?.body === "string" ? body.body.trim() : "";
    const category = body?.category ?? "general";
    const categories = new Set(["general", "study", "clinical", "research", "events"]);
    if (Object.keys(body || {}).some((key) => !["title", "body", "category"].includes(key)) ||
        title.length < 3 || title.length > 180 || content.length < 3 || content.length > 12000 ||
        !categories.has(category)) {
      return json({ error: "Invalid community post" }, 422, headers);
    }
    const result = await pool.query(
      "INSERT INTO public.community_posts (author_id, title, body, category) VALUES ($1, $2, $3, $4) RETURNING id, title, category, moderation_status, created_at",
      [profile.id, title, content, category],
    );
    return json({ post: result.rows[0], notice: "Post submitted for moderation" }, 201, headers);
  }

  if (request.method === "GET" && path === "/api/study-buddies") {
    const result = await pool.query(
      "SELECT b.student_id, a.full_name, b.study_year, b.university, b.subjects, b.study_mode, b.availability_note FROM public.study_buddy_profiles b JOIN public.app_profiles a ON a.id = b.student_id WHERE b.is_visible = true AND b.student_id <> $1 ORDER BY b.updated_at DESC LIMIT 100",
      [profile.id],
    );
    return json({ study_buddies: result.rows }, 200, headers);
  }

  if (request.method === "PUT" && path === "/api/me/study-buddy-profile") {
    const body = await readJson(request);
    const allowed = ["study_year", "university", "subjects", "study_mode", "availability_note", "is_visible"];
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some((key) => !allowed.includes(key))) {
      return json({ error: "Invalid fields" }, 400, headers);
    }
    const studyYear = body.study_year ?? null;
    const university = body.university == null ? null : String(body.university).trim();
    const subjects = body.subjects ?? [];
    const mode = body.study_mode ?? "both";
    const note = body.availability_note == null ? null : String(body.availability_note).trim();
    const visible = body.is_visible ?? false;
    if ((studyYear !== null && (!Number.isInteger(studyYear) || studyYear < 1 || studyYear > 10)) ||
        (university !== null && university.length > 200) ||
        !Array.isArray(subjects) || subjects.length > 20 ||
        subjects.some((s) => typeof s !== "string" || !s.trim() || s.length > 80) ||
        !new Set(["online", "in_person", "both"]).has(mode) ||
        (note !== null && note.length > 500) || typeof visible !== "boolean") {
      return json({ error: "Invalid study-buddy profile values" }, 422, headers);
    }
    const result = await pool.query(
      `INSERT INTO public.study_buddy_profiles
        (student_id, study_year, university, subjects, study_mode, availability_note, is_visible, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now())
       ON CONFLICT (student_id) DO UPDATE SET
         study_year = EXCLUDED.study_year, university = EXCLUDED.university,
         subjects = EXCLUDED.subjects, study_mode = EXCLUDED.study_mode,
         availability_note = EXCLUDED.availability_note, is_visible = EXCLUDED.is_visible,
         updated_at = now()
       RETURNING student_id, study_year, university, subjects, study_mode, availability_note, is_visible, updated_at`,
      [profile.id, studyYear, university, subjects.map((s) => s.trim()), mode, note, visible],
    );
    return json({ study_buddy_profile: result.rows[0] }, 200, headers);
  }

  if (request.method === "POST" && path === "/api/me/study-buddy-requests") {
    const body = await readJson(request);
    const recipientId = body?.recipient_id;
    const message = body?.message == null ? null : String(body.message).trim();
    if (Object.keys(body || {}).some((key) => !["recipient_id", "message"].includes(key)) ||
        !positiveId(recipientId) || recipientId === profile.id ||
        (message !== null && message.length > 1000)) {
      return json({ error: "Invalid study-buddy request" }, 422, headers);
    }
    const result = await pool.query(
      `INSERT INTO public.study_buddy_requests (requester_id, recipient_id, message)
       SELECT $1, b.student_id, $3 FROM public.study_buddy_profiles b
       WHERE b.student_id = $2 AND b.is_visible = true
       ON CONFLICT (requester_id, recipient_id) DO NOTHING
       RETURNING id, recipient_id, status, created_at`,
      [profile.id, recipientId, message],
    );
    if (!result.rows[0]) return json({ error: "Recipient unavailable or request already exists" }, 409, headers);
    return json({ request: result.rows[0] }, 201, headers);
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
