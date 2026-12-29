# Student onboarding implementation and security plan

Status: planning note for the isolated `feat/student-onboarding-schema` branch.
This document does not change production, authentication settings, or the database.

## Verified current state

- The repository is a static HTML/CSS/JavaScript site. It has `index.html`,
  `auth.html`, `reset-password.html`, and `subject.html`; there is no
  dashboard or onboarding page yet.
- `auth.html` uses the Neon Better Auth client for email sign-up, sign-in,
  session lookup, password reset, and sign-out.
- `public.app_profiles` links an application profile to an auth user through
  the unique `auth_user_id` text column.
- The isolated Neon branch contains the additive `student_onboarding` and
  `student_support_tickets` tables from the migration in this PR.
- Read-only inspection of the isolated branch found no RLS policies on the
  public tables, no trigger on `app_profiles`, and no public-schema helper
  functions. The inspected tables currently show grants only to
  `neondb_owner`.
- The production branch was inspected for comparison only. No production
  writes were made.

## Security boundary (must be resolved before UI data integration)

Do not connect browser JavaScript directly to the database using an owner
credential or any privileged connection string. Do not assume that hiding
student identifiers in the UI is an authorization control.

Before enabling profile, onboarding, progress, or support writes:

1. Add a server-side request handler (or an equivalently trusted backend) that
   validates the active Neon Better Auth session on every request.
2. Derive the auth user ID from the verified session on the server. Never
   accept `auth_user_id`, `student_id`, or a role from browser-submitted data
   as authoritative.
3. Resolve the matching `public.app_profiles` row server-side. Decide and
   test the safe profile-provisioning path for newly registered users; there
   is currently no verified database trigger doing this.
4. Scope every student read/write to the profile ID resolved from that verified
   session. Enforce admin/editor permissions on the server from a trusted
   profile/authorization lookup, not a client-side flag.
5. Choose and test a database access model: narrowly scoped server-side SQL
   with explicit ownership predicates, or RLS with a documented and verified
   trusted identity propagation mechanism. Do not invent JWT claim names or
   assume the browser's auth session is automatically visible to Postgres.
6. Grant only the minimum required database privileges to the backend role.
   Do not grant broad table access to anonymous or browser-facing roles.
7. Add negative tests proving one student cannot read or modify another
   student's onboarding, progress, or support tickets; verify unauthenticated
   requests and non-admin admin actions are rejected.

## Proposed student journey

1. Sign in or create an account using the existing `auth.html` flow.
2. Open a protected student dashboard after the server confirms the session.
3. Complete a profile step (display name, university, study year).
4. Select a preferred subject from `public.subjects`.
5. Browse published books, summaries, audio/video lectures, and previous exams.
6. Start a first quiz and record an attempt only through the trusted backend.
7. Show onboarding completion and a link to support.

## UI and API implementation sequence

- Build a responsive onboarding/dashboard shell with clear loading, empty,
  error, and signed-out states. Reuse the current Arabic RTL visual language.
- Implement the trusted session/profile API before connecting any form to
  persistent student data.
- Add onboarding read/upsert endpoints that derive the student ID on the
  server and validate the allowed step transitions.
- Add support-ticket create/list endpoints with server-derived ownership.
- Add integration tests for the authorization cases above, then browser tests
  for sign-in, onboarding, refresh persistence, sign-out, and mobile layout.

## Release gates

- Keep all work on an isolated development branch.
- Do not merge this PR, publish the site, apply migrations to production, alter
  Neon Auth configuration, or modify anything in the `neon_auth` schema without
  explicit user approval.
- A successful schema migration on a development branch is not proof that the
  browser-to-backend authorization model is secure.
