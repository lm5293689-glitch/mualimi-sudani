import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const api = await readFile(new URL("../src/index.mjs", import.meta.url), "utf8");

test("JWT verification pins the issuer and requires a subject", () => {
  assert.match(api, /jwtVerify\([^\n]+\{ issuer \}\)/);
  assert.match(api, /typeof payload\.sub !== "string" \|\| !payload\.sub/);
});

test("student identity is resolved only from the verified token subject", () => {
  assert.match(api, /resolveProfile\(authUserId\)/);
  assert.match(api, /WHERE auth_user_id = \$1/);
  assert.doesNotMatch(api, /request\.json\(\).*auth_user_id/s);
});

test("first-login provisioning fixes the role to student and ignores client identity fields", () => {
  assert.match(api, /Object\.keys\(body\)\.some\(\(key\) => key !== "full_name"\)/);
  assert.match(api, /VALUES \(\$1, \$2, 'student'\) ON CONFLICT \(auth_user_id\) DO NOTHING/);
});

test("student-owned queries use the server-resolved profile id", () => {
  assert.match(api, /WHERE student_id = \$1/);
  assert.match(api, /\[profile\.id\]/);
  assert.match(api, /INSERT INTO public\.community_posts \(author_id, title, body, category\)[\s\S]*?\[profile\.id,/);
});

test("SQL values are parameterized rather than interpolated from request data", () => {
  assert.match(api, /pool\.query\([\s\S]*?\[authUserId\]/);
  assert.match(api, /pool\.query\([\s\S]*?\[profile\.id, title, content, category\]/);
});

test("responses are non-cacheable and unsupported browser origins are rejected", () => {
  assert.match(api, /Cache-Control", "no-store"/);
  assert.match(api, /Origin not allowed/);
  assert.match(api, /allowedOrigins\.has\(origin\)/);
  assert.ok(api.includes('"https://feat-platform-expansion-v2.mualimi-sudani.pages.dev"'));
});

test("first-login, moderation, and private study-buddy routes remain present", () => {
  assert.match(api, /\/api\/me\/profile/);
  assert.match(api, /moderation_status = 'published'/);
  assert.match(api, /b\.is_visible = true/);
  assert.doesNotMatch(api, /SELECT[\s\S]{0,200}email[\s\S]{0,100}FROM public\.study_buddy_profiles/);
});

test("admin routes authorize from Neon Auth, independently of app_profiles", () => {
  assert.match(api, /path\.startsWith\("\/api\/admin"\)/);
  assert.match(api, /FROM neon_auth\."user" WHERE id = \$1/);
  assert.match(api, /authUser\.rows\[0\]\.role !== "admin"/);
  assert.ok(api.indexOf('path.startsWith("/api/admin")') < api.indexOf("const profile = await resolveProfile(authUserId)"));
});

test("admin writes use parameterized SQL and a fixed route/table allowlist", () => {
  assert.match(api, /INSERT INTO public\.learning_content[\s\S]*?\[title,/);
  assert.match(api, /UPDATE public\.community_posts SET moderation_status=\$2/);
  assert.match(api, /UPDATE public\.community_events SET status=\$2/);
  assert.match(api, /UPDATE public\.opportunities SET status=\$2/);
  assert.match(api, /DELETE FROM public\.learning_content WHERE id=\$1/);
  assert.doesNotMatch(api, /request\.json\(\)[\s\S]{0,300}role\s*=/);
});

test("admin API exposes read-only payment records and does not activate paid subscriptions", () => {
  assert.match(api, /\/api\/admin\/payments/);
  assert.match(api, /Payment status is read-only here/);
  assert.doesNotMatch(api, /UPDATE public\.student_subscriptions SET status='active'/);
});

test("admin API supports moderation, support, curriculum and content management", () => {
  for (const route of ["/api/admin/categories", "/api/admin/subjects", "/api/admin/content",
    "/api/admin/questions", "/api/admin/posts", "/api/admin/support-tickets",
    "/api/admin/events", "/api/admin/opportunities", "/api/admin/plans"]) {
    assert.ok(api.includes(route), `missing admin route: ${route}`);
  }
});
