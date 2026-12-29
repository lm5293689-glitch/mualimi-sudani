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
    headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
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

  const url = new URL(request.url);
  const path = url.pathname.replace(/\\/$/, "") || "/";

  // Admin APIs deliberately authorize against the Managed Better Auth user record,
  // not app_profiles: the designated administrator may not have an application profile.
  if (path.startsWith("/api/admin")) {
    const authUser = await pool.query(
      'SELECT role, banned FROM neon_auth."user" WHERE id = $1 LIMIT 1',
      [authUserId],
    );
    if (!authUser.rows[0] || authUser.rows[0].banned || authUser.rows[0].role !== "admin") {
      return json({ error: "Forbidden: administrator access required" }, 403, headers);
    }

    const idFromPath = (pattern) => {
      const match = path.match(pattern);
      if (!match) return null;
      const id = Number(match[1]);
      return positiveId(id) ? id : null;
    };
    const bodyObject = async (allowedKeys) => {
      const body = await readJson(request);
      if (!body || typeof body !== "object" || Array.isArray(body) ||
          Object.keys(body).some((key) => !allowedKeys.includes(key))) {
        throw Object.assign(new Error("Invalid fields"), { status: 422 });
      }
      return body;
    };

    if (request.method === "GET" && path === "/api/admin/overview") {
      const [students, content, questions, pendingPosts, pendingOpportunities, openTickets, events, payments] = await Promise.all([
        pool.query("SELECT count(*)::int AS count FROM public.app_profiles"),
        pool.query("SELECT count(*)::int AS count FROM public.learning_content"),
        pool.query("SELECT count(*)::int AS count FROM public.exam_questions"),
        pool.query("SELECT count(*)::int AS count FROM public.community_posts WHERE moderation_status = 'pending'"),
        pool.query("SELECT count(*)::int AS count FROM public.opportunities WHERE status = 'pending_review'"),
        pool.query("SELECT count(*)::int AS count FROM public.student_support_tickets WHERE status IN ('open','in_progress')"),
        pool.query("SELECT count(*)::int AS count FROM public.community_events"),
        pool.query("SELECT count(*)::int AS count FROM public.payment_transactions WHERE status = 'pending'"),
      ]);
      return json({ overview: {
        students: students.rows[0].count, learning_content: content.rows[0].count,
        exam_questions: questions.rows[0].count, pending_posts: pendingPosts.rows[0].count,
        pending_opportunities: pendingOpportunities.rows[0].count, open_tickets: openTickets.rows[0].count,
        events: events.rows[0].count, pending_payments: payments.rows[0].count,
      } }, 200, headers);
    }

    if (path === "/api/admin/categories" && request.method === "GET") {
      const result = await pool.query("SELECT id, name FROM public.content_categories ORDER BY name");
      return json({ categories: result.rows }, 200, headers);
    }
    if (path === "/api/admin/categories" && request.method === "POST") {
      const body = await bodyObject(["name"]);
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (name.length < 2 || name.length > 100) return json({ error: "Invalid category name" }, 422, headers);
      const result = await pool.query("INSERT INTO public.content_categories (name) VALUES ($1) RETURNING id, name", [name]);
      return json({ category: result.rows[0] }, 201, headers);
    }
    {
      const id = idFromPath(/^\\/api\\/admin\\/categories\\/(\\d+)$/);
      if (id && request.method === "PATCH") {
        const body = await bodyObject(["name"]);
        const name = typeof body.name === "string" ? body.name.trim() : "";
        if (name.length < 2 || name.length > 100) return json({ error: "Invalid category name" }, 422, headers);
        const result = await pool.query("UPDATE public.content_categories SET name = $2 WHERE id = $1 RETURNING id, name", [id, name]);
        return result.rowCount ? json({ category: result.rows[0] }, 200, headers) : json({ error: "Not found" }, 404, headers);
      }
      if (id && request.method === "DELETE") {
        const result = await pool.query("DELETE FROM public.content_categories WHERE id = $1 RETURNING id", [id]);
        return result.rowCount ? json({ deleted: true }, 200, headers) : json({ error: "Not found" }, 404, headers);
      }
    }

    if (path === "/api/admin/subjects" && request.method === "GET") {
      const result = await pool.query("SELECT id, name, category, created_at FROM public.subjects ORDER BY category, name");
      return json({ subjects: result.rows }, 200, headers);
    }
    if (path === "/api/admin/subjects" && request.method === "POST") {
      const body = await bodyObject(["name", "category"]);
      const name = typeof body.name === "string" ? body.name.trim() : "";
      const category = typeof body.category === "string" ? body.category.trim() : "Medical Sciences";
      if (name.length < 2 || name.length > 160 || category.length > 100) return json({ error: "Invalid subject" }, 422, headers);
      const result = await pool.query("INSERT INTO public.subjects (name, category) VALUES ($1, $2) RETURNING id, name, category", [name, category || "Medical Sciences"]);
      return json({ subject: result.rows[0] }, 201, headers);
    }
    {
      const id = idFromPath(/^\\/api\\/admin\\/subjects\\/(\\d+)$/);
      if (id && request.method === "PATCH") {
        const body = await bodyObject(["name", "category"]);
        const name = typeof body.name === "string" ? body.name.trim() : "";
        const category = typeof body.category === "string" ? body.category.trim() : "Medical Sciences";
        if (name.length < 2 || name.length > 160 || category.length > 100) return json({ error: "Invalid subject" }, 422, headers);
        const result = await pool.query("UPDATE public.subjects SET name = $2, category = $3 WHERE id = $1 RETURNING id, name, category", [id, name, category]);
        return result.rowCount ? json({ subject: result.rows[0] }, 200, headers) : json({ error: "Not found" }, 404, headers);
      }
      if (id && request.method === "DELETE") {
        const result = await pool.query("DELETE FROM public.subjects WHERE id = $1 RETURNING id", [id]);
        return result.rowCount ? json({ deleted: true }, 200, headers) : json({ error: "Not found" }, 404, headers);
      }
    }

    if (path === "/api/admin/content" && request.method === "GET") {
      const result = await pool.query(
        "SELECT c.id, c.title, c.description, c.content_type, c.subject_id, s.name AS subject_name, c.category_id, k.name AS category_name, c.file_url, c.external_url, c.is_published, c.created_at FROM public.learning_content c LEFT JOIN public.subjects s ON s.id=c.subject_id LEFT JOIN public.content_categories k ON k.id=c.category_id ORDER BY c.created_at DESC LIMIT 250",
      );
      return json({ content: result.rows }, 200, headers);
    }
    if (path === "/api/admin/content" && request.method === "POST") {
      const body = await bodyObject(["title", "description", "content_type", "subject_id", "category_id", "file_url", "external_url", "is_published"]);
      const title = typeof body.title === "string" ? body.title.trim() : "";
      const types = new Set(["book", "summary", "audio", "video", "exam_pdf", "lecture", "notes"]);
      const nullableId = (v) => v == null ? null : positiveId(v) ? v : NaN;
      const subjectId = nullableId(body.subject_id), categoryId = nullableId(body.category_id);
      if (title.length < 2 || title.length > 240 || !types.has(body.content_type) ||
          Number.isNaN(subjectId) || Number.isNaN(categoryId) ||
          (body.description != null && String(body.description).length > 4000) ||
          (body.file_url != null && String(body.file_url).length > 2000) ||
          (body.external_url != null && String(body.external_url).length > 2000) ||
          (body.is_published != null && typeof body.is_published !== "boolean")) {
        return json({ error: "Invalid learning content" }, 422, headers);
      }
      const result = await pool.query(
        "INSERT INTO public.learning_content (title, description, content_type, subject_id, category_id, file_url, external_url, is_published) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
        [title, body.description ?? null, body.content_type, subjectId, categoryId, body.file_url ?? null, body.external_url ?? null, body.is_published ?? false],
      );
      return json({ content: result.rows[0] }, 201, headers);
    }
    {
      const id = idFromPath(/^\\/api\\/admin\\/content\\/(\\d+)$/);
      if (id && request.method === "PATCH") {
        const body = await bodyObject(["title", "description", "content_type", "subject_id", "category_id", "file_url", "external_url", "is_published"]);
        const fields = ["title", "description", "content_type", "subject_id", "category_id", "file_url", "external_url", "is_published"];
        if (!Object.keys(body).length) return json({ error: "No fields supplied" }, 422, headers);
        const current = await pool.query("SELECT * FROM public.learning_content WHERE id=$1", [id]);
        if (!current.rows[0]) return json({ error: "Not found" }, 404, headers);
        const merged = { ...current.rows[0], ...body };
        const types = new Set(["book", "summary", "audio", "video", "exam_pdf", "lecture", "notes"]);
        if (typeof merged.title !== "string" || merged.title.trim().length < 2 || merged.title.trim().length > 240 ||
            !types.has(merged.content_type) || typeof merged.is_published !== "boolean") return json({ error: "Invalid learning content" }, 422, headers);
        const result = await pool.query(
          "UPDATE public.learning_content SET title=$2, description=$3, content_type=$4, subject_id=$5, category_id=$6, file_url=$7, external_url=$8, is_published=$9, updated_at=now() WHERE id=$1 RETURNING *",
          [id, merged.title.trim(), merged.description ?? null, merged.content_type, merged.subject_id ?? null, merged.category_id ?? null, merged.file_url ?? null, merged.external_url ?? null, merged.is_published],
        );
        return json({ content: result.rows[0] }, 200, headers);
      }
      if (id && request.method === "DELETE") {
        const result = await pool.query("DELETE FROM public.learning_content WHERE id=$1 RETURNING id", [id]);
        return result.rowCount ? json({ deleted: true }, 200, headers) : json({ error: "Not found" }, 404, headers);
      }
    }

    if (path === "/api/admin/questions" && request.method === "GET") {
      const result = await pool.query("SELECT q.id, q.subject_id, s.name AS subject_name, q.question_text, q.options, q.correct_answer, q.explanation, q.difficulty, q.created_at FROM public.exam_questions q LEFT JOIN public.subjects s ON s.id=q.subject_id ORDER BY q.created_at DESC LIMIT 250");
      return json({ questions: result.rows }, 200, headers);
    }
    if (path === "/api/admin/questions" && request.method === "POST") {
      const body = await bodyObject(["subject_id", "question_text", "options", "correct_answer", "explanation", "difficulty"]);
      const question = typeof body.question_text === "string" ? body.question_text.trim() : "";
      if (question.length < 5 || question.length > 5000 || !body.options || typeof body.options !== "object" ||
          Array.isArray(body.options) || Object.keys(body.options).length < 2 || Object.keys(body.options).length > 8 ||
          (body.correct_answer != null && (typeof body.correct_answer !== "string" || body.correct_answer.length > 100)) ||
          !new Set(["easy", "medium", "hard"]).has(body.difficulty ?? "medium") ||
          (body.subject_id != null && !positiveId(body.subject_id))) return json({ error: "Invalid exam question" }, 422, headers);
      const result = await pool.query("INSERT INTO public.exam_questions (subject_id, question_text, options, correct_answer, explanation, difficulty) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *",
        [body.subject_id ?? null, question, JSON.stringify(body.options), body.correct_answer ?? null, body.explanation ?? null, body.difficulty ?? "medium"]);
      return json({ question: result.rows[0] }, 201, headers);
    }
    {
      const id = idFromPath(/^\\/api\\/admin\\/questions\\/(\\d+)$/);
      if (id && request.method === "DELETE") {
        const result = await pool.query("DELETE FROM public.exam_questions WHERE id=$1 RETURNING id", [id]);
        return result.rowCount ? json({ deleted: true }, 200, headers) : json({ error: "Not found" }, 404, headers);
      }
    }

    if (path === "/api/admin/events" && request.method === "GET") {
      const result = await pool.query("SELECT * FROM public.community_events ORDER BY starts_at DESC LIMIT 200");
      return json({ events: result.rows }, 200, headers);
    }
    if (path === "/api/admin/events" && request.method === "POST") {
      const body = await bodyObject(["title", "description", "event_type", "starts_at", "ends_at", "location", "registration_url", "capacity", "status"]);
      const title = typeof body.title === "string" ? body.title.trim() : "";
      const description = typeof body.description === "string" ? body.description.trim() : "";
      if (title.length < 3 || title.length > 180 || description.length < 3 || description.length > 8000 ||
          !new Set(["event", "workshop", "webinar", "conference"]).has(body.event_type ?? "event") ||
          !body.starts_at || Number.isNaN(Date.parse(body.starts_at)) ||
          (body.ends_at && Number.isNaN(Date.parse(body.ends_at))) ||
          !new Set(["draft", "published", "cancelled", "completed"]).has(body.status ?? "draft") ||
          (body.capacity != null && (!Number.isInteger(body.capacity) || body.capacity < 1))) return json({ error: "Invalid event" }, 422, headers);
      const result = await pool.query("INSERT INTO public.community_events (title,description,event_type,starts_at,ends_at,location,registration_url,capacity,status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *",
        [title, description, body.event_type ?? "event", body.starts_at, body.ends_at ?? null, body.location ?? null, body.registration_url ?? null, body.capacity ?? null, body.status ?? "draft"]);
      return json({ event: result.rows[0] }, 201, headers);
    }
    {
      const id = idFromPath(/^\\/api\\/admin\\/events\\/(\\d+)$/);
      if (id && request.method === "PATCH") {
        const body = await bodyObject(["status"]);
        if (!new Set(["draft", "published", "cancelled", "completed"]).has(body.status)) return json({ error: "Invalid event status" }, 422, headers);
        const result = await pool.query("UPDATE public.community_events SET status=$2, updated_at=now() WHERE id=$1 RETURNING *", [id, body.status]);
        return result.rowCount ? json({ event: result.rows[0] }, 200, headers) : json({ error: "Not found" }, 404, headers);
      }
    }

    if (path === "/api/admin/opportunities" && request.method === "GET") {
      const result = await pool.query("SELECT * FROM public.opportunities ORDER BY created_at DESC LIMIT 200");
      return json({ opportunities: result.rows }, 200, headers);
    }
    if (path === "/api/admin/opportunities" && request.method === "POST") {
      const body = await bodyObject(["opportunity_type", "title", "organization", "description", "location", "source_url", "application_url", "deadline", "status"]);
      const title = typeof body.title === "string" ? body.title.trim() : "";
      const organization = typeof body.organization === "string" ? body.organization.trim() : "";
      const description = typeof body.description === "string" ? body.description.trim() : "";
      if (!new Set(["job", "volunteer", "training", "scholarship"]).has(body.opportunity_type) ||
          title.length < 3 || title.length > 180 || organization.length < 2 || organization.length > 180 ||
          description.length < 3 || description.length > 10000 ||
          !new Set(["pending_review", "published", "expired", "rejected"]).has(body.status ?? "pending_review")) return json({ error: "Invalid opportunity" }, 422, headers);
      const result = await pool.query("INSERT INTO public.opportunities (opportunity_type,title,organization,description,location,source_url,application_url,deadline,status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *",
        [body.opportunity_type, title, organization, description, body.location ?? null, body.source_url ?? null, body.application_url ?? null, body.deadline ?? null, body.status ?? "pending_review"]);
      return json({ opportunity: result.rows[0] }, 201, headers);
    }
    {
      const id = idFromPath(/^\\/api\\/admin\\/opportunities\\/(\\d+)$/);
      if (id && request.method === "PATCH") {
        const body = await bodyObject(["status"]);
        if (!new Set(["pending_review", "published", "expired", "rejected"]).has(body.status)) return json({ error: "Invalid opportunity status" }, 422, headers);
        const result = await pool.query("UPDATE public.opportunities SET status=$2, reviewed_by=NULL, updated_at=now() WHERE id=$1 RETURNING *", [id, body.status]);
        return result.rowCount ? json({ opportunity: result.rows[0] }, 200, headers) : json({ error: "Not found" }, 404, headers);
      }
    }

    if (path === "/api/admin/posts" && request.method === "GET") {
      const result = await pool.query("SELECT p.id,p.title,p.body,p.category,p.moderation_status,p.created_at,a.full_name AS author_name FROM public.community_posts p JOIN public.app_profiles a ON a.id=p.author_id ORDER BY p.created_at DESC LIMIT 200");
      return json({ posts: result.rows }, 200, headers);
    }
    {
      const id = idFromPath(/^\\/api\\/admin\\/posts\\/(\\d+)$/);
      if (id && request.method === "PATCH") {
        const body = await bodyObject(["moderation_status"]);
        if (!new Set(["pending", "published", "hidden", "rejected"]).has(body.moderation_status)) return json({ error: "Invalid moderation status" }, 422, headers);
        const result = await pool.query("UPDATE public.community_posts SET moderation_status=$2, updated_at=now() WHERE id=$1 RETURNING id,title,moderation_status", [id, body.moderation_status]);
        return result.rowCount ? json({ post: result.rows[0] }, 200, headers) : json({ error: "Not found" }, 404, headers);
      }
    }

    if (path === "/api/admin/support-tickets" && request.method === "GET") {
      const result = await pool.query("SELECT t.id,t.student_id,a.full_name,t.category,t.subject,t.message,t.status,t.admin_response,t.created_at,t.updated_at FROM public.student_support_tickets t JOIN public.app_profiles a ON a.id=t.student_id ORDER BY t.created_at DESC LIMIT 200");
      return json({ tickets: result.rows }, 200, headers);
    }
    {
      const id = idFromPath(/^\\/api\\/admin\\/support-tickets\\/(\\d+)$/);
      if (id && request.method === "PATCH") {
        const body = await bodyObject(["status", "admin_response"]);
        if (!new Set(["open", "in_progress", "resolved", "closed"]).has(body.status) ||
            (body.admin_response != null && (typeof body.admin_response !== "string" || body.admin_response.length > 5000))) return json({ error: "Invalid support ticket update" }, 422, headers);
        const result = await pool.query("UPDATE public.student_support_tickets SET status=$2, admin_response=$3, resolved_at=CASE WHEN $2 IN ('resolved','closed') THEN now() ELSE NULL END, updated_at=now() WHERE id=$1 RETURNING id,status,admin_response,updated_at",
          [id, body.status, body.admin_response ?? null]);
        return result.rowCount ? json({ ticket: result.rows[0] }, 200, headers) : json({ error: "Not found" }, 404, headers);
      }
    }

    if (path === "/api/admin/plans" && request.method === "GET") {
      const result = await pool.query("SELECT code,name,description,price_minor,currency,billing_interval,is_active FROM public.subscription_plans ORDER BY code");
      return json({ plans: result.rows }, 200, headers);
    }
    {
      const code = path.match(/^\\/api\\/admin\\/plans\\/([a-z_]+)$/)?.[1];
      if (code && request.method === "PATCH") {
        const body = await bodyObject(["name", "description", "price_minor", "currency", "billing_interval", "is_active"]);
        if ((body.price_minor != null && (!Number.isSafeInteger(body.price_minor) || body.price_minor < 0)) ||
            (body.currency != null && !/^[A-Z]{3}$/.test(body.currency)) ||
            (body.billing_interval != null && !new Set(["none", "month", "year", "custom"]).has(body.billing_interval)) ||
            (body.is_active != null && typeof body.is_active !== "boolean")) return json({ error: "Invalid plan update" }, 422, headers);
        const current = await pool.query("SELECT * FROM public.subscription_plans WHERE code=$1", [code]);
        if (!current.rows[0]) return json({ error: "Not found" }, 404, headers);
        const p = { ...current.rows[0], ...body };
        const result = await pool.query("UPDATE public.subscription_plans SET name=$2,description=$3,price_minor=$4,currency=$5,billing_interval=$6,is_active=$7,updated_at=now() WHERE code=$1 RETURNING code,name,description,price_minor,currency,billing_interval,is_active",
          [code, p.name, p.description, p.price_minor, p.currency, p.billing_interval, p.is_active]);
        return json({ plan: result.rows[0] }, 200, headers);
      }
    }
    if (path === "/api/admin/payments" && request.method === "GET") {
      const result = await pool.query("SELECT id,student_id,subscription_id,provider,provider_payment_ref,amount_minor,currency,status,created_at,updated_at FROM public.payment_transactions ORDER BY created_at DESC LIMIT 200");
      return json({ payments: result.rows, note: "Payment status is read-only here; paid access must be activated only by a verified provider webhook." }, 200, headers);
    }

    return json({ error: "Admin route not found" }, 404, headers);
  }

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
