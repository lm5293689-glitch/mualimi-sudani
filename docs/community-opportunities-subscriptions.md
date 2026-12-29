# Community, opportunities, and subscription data model

This additive migration defines the development schema for:
- events, workshops, and event registration;
- moderated student forum posts;
- opt-in study-buddy profiles and requests;
- moderated jobs, volunteering, training, and scholarship opportunities;
- free, Student Plus, and institutional plan catalogue;
- subscription and payment transaction references.

## Safety and implementation gates
- Applied successfully to the isolated Neon development branch `student-onboarding-dev` (`br-still-river-bocsy20e`) on 2026-12-29. It has NOT been applied to production.
- Apply only to the isolated development branch after schema review and backups.
- Never modify `neon_auth`.
- Never accept a student/profile ID from the browser as the owner. Resolve the authenticated subject to `public.app_profiles.id` on the server.
- Public listings must filter to `status = 'published'`; forum posts must filter to `moderation_status = 'published'`.
- Forum posts and opportunity submissions require moderation before publication.
- Study-buddy discovery is opt-in (`is_visible = true`); protect email and other private profile fields from discovery responses.
- Event registrations and buddy requests must be scoped to the authenticated student. Enforce capacity and duplicate handling transactionally.
- Do not store card numbers, CVV, bank credentials, or raw payment webhook payloads.
- Paid subscription activation must only follow a verified, idempotent payment-provider webhook. Never activate a paid plan from a client-side success redirect.
- Prices for paid plans remain unset pending owner approval of currency, pricing, payment provider, supported countries, fees, refunds, and tax handling.
- No payment provider is configured and no payment processing is active.

## Recommended API sequence
1. Read published events and opportunities.
2. Register/cancel event attendance using the authenticated profile ID.
3. Create/update an opt-in study-buddy profile and send/respond to requests.
4. Submit forum posts and opportunities into moderation queues.
5. Read plan catalogue and current subscription.
6. Add payment checkout only after provider selection and webhook verification design.
