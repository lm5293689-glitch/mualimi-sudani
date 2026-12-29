# Student API contract (development branch)

Status: implementation contract only. No endpoint has been deployed or connected to the browser.

## Runtime and identity

- Target: a Neon Function attached only to the isolated `student-onboarding-dev` branch.
- Runtime: Node.js 24.
- Verify every browser request's `Authorization: Bearer <token>` with `jose`:
  - JWKS URL: injected `NEON_AUTH_JWKS_URL`.
  - issuer: `new URL(NEON_AUTH_BASE_URL).origin`.
  - require a non-empty verified JWT `sub`; reject missing, malformed, expired, wrong-issuer, or unverifiable tokens with HTTP 401.
- Browser obtains the short-lived token from the existing `@neon/auth` client using `auth.token()` and `data.token`. Do not send a cookie or a browser-supplied user/profile ID as proof of identity.
- A valid JWT authenticates a user; it does not authorize access to arbitrary student rows.

## Profile resolution

After JWT verification, resolve the application profile on the server only:

```sql
SELECT id, role
FROM public.app_profiles
WHERE auth_user_id = $1
LIMIT 1;
```

Bind `$1` to the verified JWT `sub`. If no profile exists, return a controlled `409 profile_not_provisioned` response. Do not create a profile implicitly until the approved provisioning rule and required fields are defined. Never accept `student_id`, `auth_user_id`, or `role` from request JSON.

## Initial endpoints

| Method | Path | Contract |
| --- | --- | --- |
| GET | `/api/me` | Return the authenticated user's own minimal profile and onboarding state. |
| PUT | `/api/me/onboarding` | Validate allowed onboarding fields; upsert only for the server-resolved profile ID. |
| GET | `/api/me/support-tickets` | List only tickets owned by the server-resolved profile ID. |
| POST | `/api/me/support-tickets` | Validate category, subject, and message; set owner from verified profile, never from body. |

All SQL must use parameterized statements. Every student query must include an ownership predicate using the server-resolved profile ID. Admin/editor operations are out of scope until a trusted role policy is defined and tested.

## Required rejection and isolation tests

1. No Authorization header -> 401.
2. Invalid, expired, or wrong-issuer JWT -> 401.
3. Valid JWT with no `app_profiles` mapping -> 409; no row is created.
4. Body contains another student's `student_id` or `auth_user_id` -> ignored/rejected; cannot change query ownership.
5. Student A cannot read or update Student B's onboarding.
6. Student A cannot list, read, or modify Student B's support tickets.
7. Student token cannot invoke admin/editor operations.
8. Database failure -> generic 5xx; do not return SQL, connection strings, tokens, or stack traces.

## Deployment gates

- Confirm the Neon Functions service is available and explicitly scoped to the dev branch.
- Add a reproducible function source/package setup and test JWT verification against the branch's actual JWKS before any student data route is enabled.
- Keep database access limited to the required application tables. Do not use a browser credential or expose `DATABASE_URL`.
- Do not modify `neon_auth`, auth settings, production, or production data.
- Do not connect the static dashboard to these endpoints until the negative cross-user tests pass.
- Deployment, production changes, permissions, and PR merge remain approval-gated.


## Community and subscription routes (source added; not deployed)
- `GET /api/events`: published upcoming events.
- `POST /api/me/event-registrations`: authenticated registration with capacity check under a row lock.
- `GET /api/opportunities?type=...`: published job, volunteer, training, or scholarship records.
- `GET /api/community/posts`: published/moderated posts.
- `POST /api/me/community-posts`: submit for moderation (not published immediately).
- `GET /api/study-buddies`: opt-in profiles only; omits email.
- `PUT /api/me/study-buddy-profile`: update own profile only.
- `POST /api/me/study-buddy-requests`: send a request only to an opted-in visible profile.
- `GET /api/plans`, `GET /api/me/subscription`: plan catalogue and subscription state.

Schema source: `database/migrations/20261229_community_opportunities_subscriptions.sql`. Migration is not applied. Routes are not deployed or integration-tested. Payment checkout and entitlement activation are intentionally not implemented pending provider selection and verified webhook design.


## First-login profile provisioning
`POST /api/me/profile` accepts only a display name. The API derives `auth_user_id` from the verified JWT subject, hard-codes the new role to `student`, and uses `ON CONFLICT DO NOTHING` so an existing role/profile is never overwritten. The browser cannot submit a profile ID or role. This inserts into `public.app_profiles` only; it does not modify Better Auth configuration or `neon_auth`. The endpoint is still untested and not deployed.
