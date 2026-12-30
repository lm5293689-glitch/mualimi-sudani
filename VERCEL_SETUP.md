# Vercel preview setup

This branch adds Node.js serverless routes under `api/` while retaining the existing Cloudflare Pages Functions under `functions/`. Cloudflare Pages remains unchanged.

## Required Vercel environment variables

Configure these in the Vercel project settings; never commit their values:

- `DATABASE_URL` — Neon production or (preferably for preview testing) a separate Neon branch connection string. Used only by the server-side admin authorization route.
- `APP_ORIGIN` — exact HTTPS origin assigned to the Vercel project, e.g. `https://your-project.vercel.app`. Update it if the project domain changes.
- `NEON_AI_GATEWAY_BASE_URL` — Neon AI Gateway base URL.
- `NEON_AI_GATEWAY_TOKEN` — Neon AI Gateway token (Sensitive/Encrypted).
- `NEON_AUTH_JWKS_URL` — optional override; defaults to the existing Neon Auth JWKS endpoint.

Set variables for Preview first. Do not add production secrets until the preview has passed review.

## Neon Auth trusted origins

Add the exact Vercel preview origin to Neon Auth trusted origins for the relevant branch before testing browser sign-in. Preserve all existing trusted origins. Do not change or replace existing authentication tables or passwords.

## Routes

- `POST /api/admin/verify`
- `POST /api/admin/request-link`
- `GET /api/ask-senir/models`
- `POST /api/ask-senir`

The routes validate Neon session JWTs on the server. Admin access additionally requires the existing `public.app_profiles` record to have `role=admin`, `is_super_admin=true`, and the approved administrator email.

## Preview validation checklist

1. Confirm the Vercel build succeeds.
2. Confirm public pages load.
3. Confirm student sign-in and sign-out.
4. Confirm non-admin accounts receive HTTP 403 from admin verification.
5. Confirm the authorized administrator receives access only after database verification.
6. Confirm Ask Senir rejects unauthenticated requests and loads models only when its gateway environment variables are configured.
7. Keep the existing Cloudflare Pages production site unchanged until all checks pass.
