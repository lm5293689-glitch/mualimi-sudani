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


test("Neon function source is a directory with a discoverable Node entrypoint", async () => {
  const config = await readFile(new URL("../neon.ts", import.meta.url), "utf8");
  assert.match(config, /source:\s*"src"/);
  assert.match(config, /runtime:\s*"nodejs24"/);
  assert.match(api, /export default \{/);
});
