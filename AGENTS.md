# AGENTS.md — معلمي السوداني

## Project goal
Build and maintain the Arabic-first educational platform "معلمي السوداني" in this repository. Preserve the existing static site and improve it incrementally with secure, tested backend integration.

## Before every task
1. Read this file and the relevant project README/API documentation.
2. Inspect the current branch, working tree, recent commits, and open pull requests.
3. Inspect the current Neon branch and confirm its ID before any database operation.
4. Work only on a dedicated development branch or task worktree. Never commit directly to `main`.

## Product priorities
1. Academic structure: years 1–3 by semester and subjects; year 4 as Clinical Clerkship with Medicine, Paediatrics, Surgery, and Obstetrics & Gynaecology; represent shared basic sciences clearly. Treat curriculum mapping as provisional until checked against an official university curriculum.
2. Student learning: books, summaries, recorded lectures/audio, examinations, OSCE resources, and progress tracking.
3. Student community: moderated academic forum, events and workshops, event registration, and opt-in study-buddy matching.
4. Careers: jobs, volunteering, training, fellowships, and scholarships, with verified source links and deadlines.
5. Specialty portals: Medicine, Paediatrics, Surgery, and Obstetrics & Gynaecology.
6. Announcements: Medical Council and Sudan Medical Specialization Board notices. Do not fabricate official announcements or WhatsApp group links.
7. Subscriptions: preserve an always-free plan. Do not activate paid checkout or choose a payment provider until the owner confirms the beneficiary's legal country, currency, and provider.
8. AI helpers: Claude, Gemini, and OpenAI integrations must run server-side only and require approved secrets. Never ask users to paste secrets into chat or commit credentials.

## Security boundaries — mandatory
- Never modify, migrate, or query-write to any `neon_auth` table or schema.
- Never change authentication configuration, trusted origins, roles, or user permissions without explicit owner approval.
- Never run migrations or destructive operations against Neon production.
- Database schema changes are allowed only on the isolated development branch after confirming its exact branch ID.
- Never expose database URLs, API keys, JWTs, passwords, or other secrets in code, logs, commits, or PR descriptions.
- Derive student identity from verified server-side auth tokens; never trust client-supplied owner IDs or roles.
- Use parameterized SQL, validate inputs, enforce ownership checks, and test authorization boundaries.
- Do not store payment-card data. Paid entitlements must only follow verified provider webhooks, never client redirects.
- Do not publish, merge to `main`, or deploy production without explicit owner approval.

## Engineering workflow
1. Make the smallest useful change that advances the priorities above.
2. Keep frontend pages accessible, responsive, RTL-friendly, and usable on mobile.
3. Add or update automated tests for changed behavior, especially authentication, authorization, validation, and data isolation.
4. Run syntax checks, tests, and relevant build checks. Report exactly what ran and its result.
5. Review the diff for secrets, unsafe SQL, accidental production configuration, and changes to `neon_auth`.
6. Commit changes to the development branch and update the existing pull request where appropriate. Do not merge it.
7. Clearly distinguish implemented and tested features from mockups, placeholders, or unconnected interfaces.

## Current known constraints
- The existing `backend/student-api` is a development-only prototype and is not deployed. Do not deploy until runtime, auth token, profile provisioning, and authorization tests pass.
- The root `auth.html` has historically pointed at production Auth. Do not change its auth target until a deliberate dev/prod environment strategy is approved.
- The Neon development branch is `student-onboarding-dev` (`br-still-river-bocsy20e`). Reconfirm before use; never assume this remains current.
- The expansion pull request is #2. Check its current status before modifying it.
- Payment processing and external AI providers are not active unless verified otherwise.

## Completion report
For each task, report in Arabic:
- what changed and what remains a mockup/unconnected;
- commit and PR links;
- tests actually run and their results;
- any blockers requiring owner action.
Never claim deployment, integration, or test success without direct verification.
