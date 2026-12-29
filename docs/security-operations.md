# Security Operations Manual — Authentication

Operational companion to `docs/auth-production-readiness-report.md`. It
describes how authentication actually works in this codebase today and what
to do when credentials, secrets or dependencies fail. **Never put real
secret values in this document, in tickets, or in chat logs.**

## 1. Authentication architecture

- **Clerk is the identity provider**: sign-up, sign-in, sessions, MFA and
  session revocation are Clerk's. This application issues no tokens or
  passwords of its own.
- **Backend verification**: `clerkMiddleware` (server/src/app.ts) verifies
  the Clerk session on every request; routes then derive identity *only*
  from that verified context (`readAuthUserId`, server/src/lib/clerk.ts).
  Client-supplied user IDs, roles, or metadata are never trusted.
  `authorizedParties` restricts which browser origins Clerk accepts
  sessions from (server/src/auth/config.ts).
- **Local user mapping**: a `User` row keyed by `clerkUserId` mirrors the
  Clerk identity (email is stored only when Clerk reports it verified;
  app-owned fields such as college name live only locally). Rows are
  created by the Clerk webhook or just-in-time on the first authenticated
  request (`ensureAuthProfile`); a verified-email legacy row may be
  adopted, never a tombstoned one.
- **Webhooks**: `POST /api/auth/webhooks/clerk` verifies the Svix
  signature against the *raw* request body before any parsing, then
  applies the event through the idempotent profile sync. Deliveries are
  recorded in the `ClerkWebhookEvent` ledger keyed by the unique Svix
  delivery id; duplicates are acknowledged without re-running side
  effects, failures are recorded (error name only) and become reclaimable
  when Clerk retries. Out-of-order events cannot regress a profile: a
  stale payload triggers a fresh authoritative Clerk read instead.
- **Authorization**: user-owned data is always scoped by the local user id
  resolved from the verified Clerk identity. The one admin operation
  (CDN cache purge, `POST /api/cache/purge`) requires a Clerk user id on
  the server-side `CACHE_ADMIN_USER_IDS` allowlist.
- **Rate limiting**: shared Upstash Redis store in production
  (server/src/lib/rate-limit.ts); sensitive routes fail closed.

## 2. Secret management

Required environment variables (names only — values live in the host's
secret store, e.g. Vercel env / Clerk dashboard):

| Variable | Used for |
|---|---|
| `CLERK_SECRET_KEY` | Clerk Backend API (server, startup-checked in production) |
| `CLERK_PUBLISHABLE_KEY` (or `VITE_CLERK_PUBLISHABLE_KEY`) | Clerk frontend key (shape-validated at startup) |
| `CLERK_WEBHOOK_SECRET` | Svix verification of Clerk webhooks (startup-checked; readiness reports `clerkWebhook`) |
| `CLERK_AUTHORIZED_PARTIES` | Exact browser origins Clerk accepts sessions from (falls back to `CORS_ALLOWED_ORIGINS`) |
| `CORS_ALLOWED_ORIGINS` | Exact browser origins for CORS/Timing-Allow-Origin |
| `DATABASE_URL` | PostgreSQL connection |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Shared rate-limit store |
| `RATE_LIMIT_ALLOW_MEMORY` | Emergency-only escape hatch: `1` downgrades to per-instance memory limits (see §6) |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Payments |
| `IMAGE_PROXY_ALLOWED_HOSTS` | Image proxy host allowlist |
| `CACHE_ADMIN_USER_IDS` | Comma-separated Clerk user ids allowed to purge CDN cache |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_ENDPOINT` | Note storage |
| `VERCEL_ACCESS_TOKEN` (or `VERCEL_TOKEN`), `VERCEL_PROJECT_ID`/`VERCEL_PROJECT_NAME`, `VERCEL_TEAM_ID`, `VERCEL_ENV` | CDN cache purge |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `CONTACT_EMAIL` | Contact-form mail |
| `NODE_ENV` | Must be `production` in prod; enables the startup config gate |

**Rotation procedure (any secret):**

1. Create the new credential in the provider (Clerk dashboard / Upstash /
   Razorpay / R2 / Vercel) without revoking the old one yet.
2. Update the host env vars to the new value; redeploy/restart so the new
   value is loaded everywhere (serverless: a fresh deployment).
3. Verify: `GET /api/health/ready` reports `ready` (it checks Clerk keys
   and webhook-secret *presence*), sign in with a test account, and confirm
   one webhook delivery succeeds in the provider's logs.
4. Only then revoke the old credential in the provider.
5. Record the rotation (date, provider, rotation completed — never the
   value) in your incident/change log.

Secrets must never be printed by the app: startup errors are generic by
design (they name no variable and echo no value), and logs record error
*names* only.

## 3. Compromised Clerk credentials

1. **Contain**: in the Clerk dashboard, roll the affected API key
   immediately (this invalidates the old secret server-side). If the
   publishable key leaked, it is not secret by itself (it ships to
   browsers) — but a leaked *secret* key is a full Backend-API compromise:
   treat all Clerk data as readable by the attacker.
2. **Rotate + redeploy** per §2 (new secret key → env → redeploy → verify
   `/ready` + test sign-in), then revoke the old key.
3. **Session impact**: consider revoking user sessions in the Clerk
   dashboard if you suspect forged sessions; users re-authenticate via
   Clerk normally.
4. **Review**: check Clerk's logs for Backend-API calls from unknown IPs
   by the old key; check `AuthAuditLog` for unexpected
   `profile_created`/`profile_relinked` events around the window.
5. **Record**: incident entry with timeline and rotation confirmation.

## 4. Compromised webhook secret (`CLERK_WEBHOOK_SECRET`)

1. Roll the webhook signing secret in the Clerk dashboard (webhook
   endpoint settings) and update the env var + redeploy (§2).
2. **Delivery implications**: deliveries signed with the old secret will
   fail verification (expected 400s and `webhook_verification_failed`
   audit rows during the window). Clerk retries failed deliveries with
   backoff; after rotation, redeliver any failed deliveries from the
   Clerk dashboard's webhook log (Svix reapplies the *new* signature on
   redelivery).
3. **Verify**: send a test webhook from the dashboard; confirm a 200 and a
   `ClerkWebhookEvent` row transitioning `processing → processed`;
   confirm no new `webhook_verification_failed` rows.
4. Failed deliveries before rotation are reclaimable: our handler marks
   processing failures `failed`, and Clerk's retry (or manual redelivery)
   reclaims them atomically — side effects will not run twice.

## 5. Clerk outage

- **Expected behaviour**: existing Clerk sessions are verified by
  `clerkMiddleware` (JWKS-based); if Clerk's *Backend API* (`getUser`) is
  unreachable, new-profile provisioning fails with a retryable 5xx (by
  design, not a misleading 401), while already-provisioned users keep
  working. A Clerk 404 (user deleted) is treated as "no profile", 401.
- **Signals**: spike in 5xx on `/api/auth/me`, Clerk status page.
- **User impact**: signed-out users cannot sign in; signed-in users with
  profiles are largely unaffected.
- **Recovery**: verify `/api/health/ready` (`clerk` check), test sign-in,
  then confirm provisioning resumes (check for `profile_created` audit
  rows); no data repair should be needed.

## 6. Redis outage (Upstash)

- **Expected behaviour**: sensitive limiters (auth `/me`, both webhooks,
  payments writes) are **fail-closed**: store errors return
  `503 Service temporarily unavailable` rather than silently allowing
  unlimited traffic. Public read paths fail open by design. The Clerk
  webhook additionally has a global (constant-key) ceiling that does not
  depend on client IP headers.
- **Emergency stopgap only**: setting `RATE_LIMIT_ALLOW_MEMORY=1`
  downgrades to per-instance in-memory limits (weaker on serverless).
  Use it to restore availability during a prolonged outage, and remove it
  as soon as Redis is back.
- **Recovery**: restore Upstash connectivity/credentials, remove the
  stopgap env var, redeploy, confirm 429 behaviour with a burst test
  against a sensitive route; check for `503` spikes subsiding.

## 7. Suspicious authentication activity

Signals and first checks:

- **Repeated failed authentication**: monitor 401 rates per route. Audit
  rows are not written for anonymous 401s (unbounded-growth concern);
  use the platform access logs + the structured error log (route +
  request id + error name, never bodies/headers).
- **Unusual webhook failures**: `AuthAuditLog.event =
  'webhook_verification_failed'` rows (error name only) and the
  `ClerkWebhookEvent` ledger (failed deliveries by Svix id). A burst of
  verification failures after a secret rotation is expected (§4); a burst
  with no recent rotation suggests probing or a misconfigured sender.
  Note these rows are rate-bounded by the webhook limiters, not an
  unbounded write channel.
- **Unusual profile-update volume**: `profile_updated` audit rows carry
  local user id, IP and user-agent. A single account updating at the
  rate-limit ceiling (10/min PATCH) is a candidate for manual review in
  the Clerk dashboard (possible token misuse).
- **Unexpected account events**: `profile_created` bursts (sign-up spam —
  check Clerk bot protection is on), `profile_relinked` (legacy adoption
  — verify the Clerk identity is the expected owner),
  `profile_email_conflict` (email-uniqueness collisions to reconcile),
  `profile_anonymised` (deletions — confirm they match intended
  deletions), `cache_purged` (confirm the Clerk user id in metadata is an
  expected admin).
- Escalate to credential rotation (§3/§4) if activity matches a leaked
  secret pattern; otherwise revoke the specific Clerk session/user in the
  dashboard.

## 8. Account deletion and recovery

- Deleting a user in Clerk sends `user.deleted`; the app **anonymises**
  the local row in one transaction: `clerkUserId`, `email`,
  `emailVerifiedAt`, `fullName`, `collegeName` are nulled and `deletedAt`
  is stamped. The row and its orders/enrollments are retained for
  financial/history integrity (`Order.userId` is `ON DELETE RESTRICT` by
  design). An audit row (`profile_anonymised`) records the event.
- A tombstoned profile can never be adopted or revived: if the same
  person registers again with the same email, they get a clean new
  profile with no access to the old account's history.
- Recovery of an accidentally deleted account is a manual, product-owner
  decision: the PII is gone by design; enrollments/orders remain attached
  to the tombstoned row and can be re-linked to a recreated profile only
  after verifying identity out-of-band. Escalate before attempting.

## 9. Audit-log retention

- **Recorded events** (`AuthAuditLog`): `profile_created`,
  `profile_relinked`, `profile_updated` (changed-field booleans only),
  `profile_anonymised`, `profile_email_conflict`, `cache_purged` (actor
  Clerk id + catalog names in metadata),
  `webhook_verification_failed` (error name only). Each row carries the
  local user id where resolvable, request IP and truncated user-agent.
  Audit-write failures never fail the user request.
- **Retention policy (target, not yet automated)**: retain `AuthAuditLog`
  rows for at least 90 days; retain `ClerkWebhookEvent` rows until 90 days
  after `processedAt`, dropping only terminal (`processed`) rows —
  `failed` rows are kept until a retry resolves them. **No automated
  pruning exists today** — this is a known gap (Phase 10 follow-up):
  until a pruning job exists, run the deletions manually on a schedule
  and monitor table growth, especially `webhook_verification_failed`
  volume during any signing-secret incident (§4).
- **Access**: audit tables are server-side only; never expose them via
  API. Investigate with read-only DB access; do not edit rows in place.

## 10. Production deployment checklist

- [ ] `NODE_ENV=production`; app refuses to start with missing Clerk
      secret/publishable key or webhook secret (verify by booting a
      preview without them — it must fail).
- [ ] `CLERK_AUTHORIZED_PARTIES` and `CORS_ALLOWED_ORIGINS` set to the
      exact production origins (no trailing slash, no localhost, no
      wildcards; `www` and apex are distinct origins).
- [ ] Clerk dashboard: email verification required at sign-up; webhook
      endpoint `/api/auth/webhooks/clerk` subscribed to `user.created`,
      `user.updated`, `user.deleted`; redirect URLs limited to real
      domains; bot protection on.
- [ ] Webhook secret rotated into the new env and a test delivery
      verified (§4).
- [ ] Upstash Redis vars set (shared store live; `RATE_LIMIT_ALLOW_MEMORY`
      unset); burst a sensitive route and confirm shared 429s.
- [ ] `DATABASE_URL` points at the production PostgreSQL (never the
      embedded test database); migrations applied via the normal deploy
      pipeline; `prisma migrate deploy` is the only sanctioned path.
- [ ] `GET /api/health/ready` returns `ready` with all checks true
      (`database`, `clerk`, `clerkWebhook`, `redis`, `storage`,
      `payments`) and exposes booleans only.
- [ ] `CACHE_ADMIN_USER_IDS` contains only the intended admin Clerk ids.
- [ ] Razorpay webhook subscribed and secret set; a test
      `payment.captured` delivery is accepted.
- [ ] After deploy: sign in a test account, load `/api/auth/me`, update
      the profile, sign out, and confirm protected routes reject the
      signed-out request.
