# Student API (development only)

This is an initial authenticated API implementation for the isolated Neon development branch. It is not deployed and the static dashboard is not connected to it.

## Routes

- `GET /api/me` — authenticated profile and onboarding record.
- `PUT /api/me/onboarding` — update a strict allowlist of onboarding fields.
- `GET /api/me/support-tickets` — list tickets for the authenticated profile only.
- `POST /api/me/support-tickets` — create a ticket owned by the authenticated profile.

## Security properties

- Every non-OPTIONS route requires a Managed Neon Auth JWT.
- JWT signature and issuer are verified against injected `NEON_AUTH_JWKS_URL` and `NEON_AUTH_BASE_URL`.
- The verified token `sub` resolves `public.app_profiles.auth_user_id`; owner IDs in request JSON are never used.
- All SQL is parameterized and all student reads/writes are scoped to the server-resolved `app_profiles.id`.
- Request bodies are bounded; responses are non-cacheable; CORS allows only the current Pages origin and local Wrangler preview origins.
- No admin endpoints are implemented.

## Verified branch facts (2026-12-29)

- The isolated Neon branch `student-onboarding-dev` has Managed Better Auth enabled; its JWKS and issuer base URL are present.
- Its trusted origin list includes `https://mualimi-sudani.pages.dev`; localhost is enabled.
- The `public.app_profiles` table exists with the expected `id`, `auth_user_id`, `full_name`, `email`, and `role` columns, but currently contains no rows. Until an approved profile-provisioning flow exists, authenticated users without a matching row receive 409 by design.
- The current root `auth.html` still points to the production Auth URL. Do not use that page to obtain development-branch tokens; do not change its Auth target until a deliberate dev/prod environment strategy is implemented.
- No Neon Function is deployed on the development branch yet.

## Local development — do not deploy yet

1. Review the linked Neon project and explicitly link the CLI to the development branch `student-onboarding-dev`, never `production`.
2. From this directory install dependencies and authenticate the Neon CLI.
3. Pull only the development branch environment into a local ignored env file. Confirm the branch ID is `br-still-river-bocsy20e`.
4. Run `npm run dev` and test against development-only accounts and data.
5. Before deployment, verify the Neon Auth branch exposes the expected JWKS and issuer, and verify the exact token returned by the existing browser client using `auth.token()` / `data.token`.

No credentials, environment files, tokens, or database URLs belong in Git. Never edit `neon_auth`. Do not run deploy until the branch target and auth token contract are confirmed.

## Required tests before connecting the dashboard

- Missing, malformed, expired and wrong-issuer bearer token -> 401.
- Valid token with no matching application profile -> 409.
- Two independent student accounts cannot read each other's onboarding or tickets.
- Supplying another user's `student_id` or `auth_user_id` in a request cannot alter ownership.
- Invalid values and oversized bodies are rejected.
- Unsupported origins are rejected.
- Database failures return a generic 500 without leaking SQL or credentials.

The function uses only the application tables `public.app_profiles`, `public.student_onboarding`, and `public.student_support_tickets`. It does not create schema or perform migrations.


## Community and opportunities API (development schema pending)
The API source now includes authenticated routes for:
- `GET /api/events` — published upcoming events/workshops.
- `POST /api/me/event-registrations` — register the authenticated student; event capacity is checked while locking the event row.
- `GET /api/opportunities?type=job|volunteer|training|scholarship` — published opportunities only.
- `GET /api/community/posts` — published, moderated forum posts only.
- `POST /api/me/community-posts` — submit a post into the pending moderation queue.
- `GET /api/study-buddies` — opt-in visible study-buddy profiles only; no email is returned.
- `PUT /api/me/study-buddy-profile` — create/update the authenticated student's opt-in profile.
- `POST /api/me/study-buddy-requests` — request contact with a visible study-buddy profile.
- `GET /api/plans` and `GET /api/me/subscription` — plan catalogue and current subscription status.

These routes depend on `database/migrations/20261229_community_opportunities_subscriptions.sql`, applied successfully to the isolated Neon development branch `student-onboarding-dev` (`br-still-river-bocsy20e`) on 2026-12-29. It has NOT been applied to production. The API has NOT been deployed or integration-tested. Do not deploy until migration review, profile provisioning, runtime tests, and authorization tests are complete.

Paid checkout is intentionally absent. Paid plan prices remain unset; payment rows contain provider references only. Never store card data or activate paid entitlements from client redirects.


## First-login profile provisioning
`POST /api/me/profile` accepts only a display name. The API derives `auth_user_id` from the verified JWT subject, hard-codes the new role to `student`, and uses `ON CONFLICT DO NOTHING` so an existing role/profile is never overwritten. The browser cannot submit a profile ID or role. This inserts into `public.app_profiles` only; it does not modify Better Auth configuration or `neon_auth`. The endpoint is still untested and not deployed.

## Admin API (development only)
The same Neon Function now includes a server-authorized `/api/admin/*` route group. Each request verifies the Managed Auth JWT, then reads the global role and banned state from `neon_auth.user`; it does not rely on an `app_profiles` row for the administrator. The browser cannot submit a role or identity to authorize itself.

Implemented routes:
- Overview counters: `GET /api/admin/overview`.
- Content taxonomy and academic data: categories, subjects, learning content, and exam questions (create/list/update/delete where supported).
- Community operations: events, opportunities, forum moderation, and support-ticket response/status.
- Subscription administration: plan catalogue and price/active-state edits; payment transactions are read-only.
- Every mutation uses a fixed route/table allowlist and parameterized SQL. Paid entitlements are not activated by admin browser requests; payment provider webhook verification is still required.

The Pages same-origin proxy is `functions/api/admin/[[path]].js`. The preview hostname `feat-primary-navigation-hier.mualimi-sudani.pages.dev` is pinned to the isolated development Neon Function. Production intentionally fails closed until its own production API is deployed and `NEON_API_URL` is configured in Cloudflare Pages production settings. The development Neon Function `studentapi` is deployed and active on branch `student-onboarding-dev`; production has no corresponding admin API deployment.

The designated admin account was also assigned the `admin` role on the isolated development branch and verified there. Production role assignment remains separately verified. Do not copy the production database URL or credentials into Git.
