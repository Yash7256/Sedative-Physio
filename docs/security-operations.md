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
  effects, failures are recorded (safe error class only) and become reclaimable
  when Clerk retries. A retry that sees a still-processing delivery receives
  503; only a durable `processed` transition or an already-processed duplicate
  receives 200. Out-of-order events cannot regress a profile: a stale payload
  triggers a fresh authoritative Clerk read instead.
- **Authorization**: user-owned data is always scoped by the local user id
  resolved from the verified Clerk identity. The one admin operation
  (CDN cache purge, `POST /api/cache/purge`) requires a Clerk user id on
  the server-side `CACHE_ADMIN_USER_IDS` allowlist.
- **Rate limiting**: shared Upstash Redis store in production
  (server/src/lib/rate-limit.ts); sensitive routes fail closed. Public
  catalog, analytics, image-proxy and contact limiters explicitly fail open
  during a store outage to preserve public availability; store failures emit
  a structured log containing the limiter name and safe error class only.
- **Cookie request protection**: state-changing requests carrying Clerk's
  `__session` cookie must include an exact configured allowed `Origin`.
  Bearer-only requests and the Clerk/Razorpay webhook paths are excluded.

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
   reclaims them atomically. Processing failures emit a structured
   `clerk_webhook_processing_failed` log with `svixId`, normalized event
   type, error class, resulting failure status and whether the ledger recorded
   the failure; raw provider messages and payloads are excluded.
5. To investigate exhausted retries, inspect failed ledger rows with a
   read-only query:
   ```sql
   SELECT "svixId", "eventType", "status", "errorName", "receivedAt", "updatedAt"
   FROM "ClerkWebhookEvent"
   WHERE "status" = 'failed'
   ORDER BY "updatedAt" ASC;
   ```
   Redeliver the event from Clerk's webhook delivery UI. This sends it
   through the existing signature-verified endpoint and conditional ledger
   claim. Do not expose a retry endpoint, edit ledger status by hand, or
   replay stored payloads; the ledger intentionally does not store payloads.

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

### Profile update reconciliation

- A profile name update writes Clerk first, then performs an optimistic,
  tombstone-scoped PostgreSQL update. If Clerk rejects the write, the API
  returns a gateway error and the local row is untouched. If PostgreSQL
  fails after Clerk succeeds, the API also returns a retryable gateway error;
  it never reports success and does not attempt a rollback that could replace
  a newer Clerk edit.
- For `fullName`, retry the identical PATCH or use Clerk's verified
  `user.updated` webhook redelivery. The webhook sync is idempotent and
  rereads current Clerk state when the delivery is stale. For `collegeName`,
  which Clerk does not own, retry the identical PATCH. Do not edit the local
  row or clear a tombstone manually. If retries continue failing, use the
  request ID and sanitized profile-update error class to investigate the
  database/provider outage before retrying.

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
- **Store failure logs**: inspect `rate_limit_store_failed` events. They
  include only limiter name, operation and a safe error class. Public
  routes continue on store failure; sensitive routes return a generic 503.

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
  the local row: email, verification timestamp, name and college are
  cleared, and `deletedAt` is stamped. The Clerk ID remains on the
  tombstone as a unique lifecycle key so delayed or concurrent provisioning
  cannot recreate that identity. If deletion arrives before local
  provisioning, a minimal tombstone is created. The row and its
  orders/enrollments are retained for financial/history integrity
  (`Order.userId` is `ON DELETE RESTRICT` by design). An audit row
  (`profile_anonymised`) records the event.
- A tombstoned profile can never be adopted or revived. A genuinely new
  Clerk identity registering with the same email gets a clean profile with
  no access to the old account's history.
- Recovery of an accidentally deleted account is a manual, product-owner
  decision: profile PII is gone by design; enrollments/orders remain
  attached to the tombstoned row. Any recovery requires verifying identity
  out-of-band and an explicit lifecycle procedure; do not clear the
  tombstone key as part of normal provisioning. Escalate before attempting.

## 9. Audit-log retention

- **Recorded events** (`AuthAuditLog`): `profile_created`,
  `profile_relinked`, `profile_updated` (changed-field booleans only),
  `profile_anonymised`, `profile_email_conflict`, `cache_purged` (actor
  Clerk id + catalog names in metadata),
  `webhook_verification_failed` (error name only). Each row carries the
  local user id where resolvable, request IP and truncated user-agent.
  Audit-write failures never fail the user request.
- **Retention policy**: retain `AuthAuditLog` rows for at least 90 days.
  `pruneProcessedWebhookEvents` deletes only `ClerkWebhookEvent` rows with
  `status = 'processed'` and `processedAt` older than 90 days; failed and
  processing rows are excluded. Cleanup failures emit a structured
  `clerk_webhook_cleanup_failed` log with an error class only. **There is
  no scheduler configured in this repository**, so automatic pruning is
  not active. Configure a private database scheduler (daily is recommended)
  to run this exact retention predicate with a least-privilege database role:
  ```sql
  DELETE FROM "ClerkWebhookEvent"
  WHERE "status" = 'processed'
    AND "processedAt" < NOW() - INTERVAL '90 days';
  ```
  This operation is repeatable and excludes `failed` and `processing`
  records. The scheduler is deployment infrastructure and remains unverified
  until its schedule, role and execution logs are confirmed. Configure the
  database scheduler's own failed-run notification for this SQL job; the
  application's `clerk_webhook_cleanup_failed` event applies when the
  repository cleanup function is invoked. Do not expose
  the cleanup as a public route. Until the schedule is active, monitor table
  growth and the `webhook_verification_failed` volume during signing-secret incidents
  (§4).
- **Audit persistence failures**: application operations retain the existing
  best-effort audit policy. Inspect `audit_persistence_failed` structured
  logs and alert on sustained or repeated failures. Each record includes the
  safe audit event name, request ID and error class; it excludes IP,
  user-agent, database message and credential data. Correlate using the
  request ID in platform logs.
- **Access**: audit tables are server-side only; never expose them via
  API. Investigate with read-only DB access; do not edit rows in place.

## 10. Production deployment checklist

- [ ] `NODE_ENV=production`; app refuses to start with missing Clerk
      secret/publishable key or webhook secret (verify by booting a
      preview without them — it must fail).
- [ ] `CLERK_AUTHORIZED_PARTIES` and `CORS_ALLOWED_ORIGINS` set to the
      exact production origins (no trailing slash, no localhost, no
      wildcards; `www` and apex are distinct origins).
- [ ] Cookie-authenticated browser writes are verified against those exact
      origins; missing or unapproved origins receive 403, and both provider
      webhook endpoints remain reachable without browser-origin headers.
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

## 11. Session and deployment boundaries

- Clerk session JWTs are verified statelessly by `clerkMiddleware`; this
  application does not perform a session-state lookup on each API request.
  A revoked session stops receiving refreshed tokens, while an already-issued
  JWT can remain cryptographically valid until its `exp`. This repository
  requires and verifies expiration but does not configure a fixed JWT
  lifetime. Confirm the actual lifetime in the Clerk instance configuration.
- After Clerk deletion is reflected in the local tombstone, local profile
  resolution excludes the account and protected application data is denied
  even if a token has not yet expired. Until the deletion webhook is applied,
  the remaining exposure is bounded by webhook delivery/recovery and the
  token's expiration; immediate revocation is not implemented here.
- Implemented in repository: Clerk token verification, exact origin allowlists,
  cookie-origin check, webhook ledger and safe logs, shared production Redis
  rate limiting, and safe profile/tombstone checks.
- Requires deployment configuration: exact CORS/authorized-party origins,
  Upstash credentials, production database credentials, and a daily private
  database schedule for the processed-webhook retention predicate above.
- Requires external provider settings: Clerk webhook subscriptions and JWT
  session lifetime, plus provider delivery/redelivery access. These settings
  are not verified by repository inspection.
- Not yet verified: production cookie attributes/browser behavior, proxy
  forwarding, external cleanup schedule, backup/restore drills, and alert
  delivery for the structured operational logs.

## 12. Production configuration status

The statuses below describe repository evidence only. No production values
or provider settings were inspected or changed.

| Configuration item | Status | Evidence or missing requirement |
|---|---|---|
| Clerk production secret | REQUIRES PRODUCTION CONFIGURATION | `assertProductionConfig` requires a non-empty server secret; the deployed value is not inspected here. |
| Clerk production publishable key | REQUIRES PRODUCTION CONFIGURATION | The repository validates key shape at startup; the production key and instance are external. |
| Clerk authorized-party origins | REQUIRES PRODUCTION CONFIGURATION | Exact-origin parsing and production localhost rejection are implemented; production origins must be supplied and verified. |
| Clerk webhook endpoint | IMPLEMENTED IN REPOSITORY | The handler is mounted at `/api/auth/webhooks/clerk`; public endpoint reachability after deployment is unverified. |
| Clerk webhook signing secret | REQUIRES PRODUCTION CONFIGURATION | Startup checks its presence; the deployed secret and signature verification delivery are external. |
| Clerk `user.created` event subscription | REQUIRES EXTERNAL VERIFICATION | The code handles this event; the Clerk dashboard subscription is not visible in the repo. |
| Clerk `user.updated` event subscription | REQUIRES EXTERNAL VERIFICATION | The code handles this event; the Clerk dashboard subscription is not visible in the repo. |
| Clerk `user.deleted` event subscription | REQUIRES EXTERNAL VERIFICATION | The code handles this event; the Clerk dashboard subscription is not visible in the repo. |
| Clerk session/JWT lifetime | REQUIRES EXTERNAL VERIFICATION | JWT expiration is verified in code, but the actual Clerk session lifetime is not configured in this repository. |
| Clerk cookie security settings | REQUIRES EXTERNAL VERIFICATION | Cookie issuance and attributes are Clerk-managed. Verify `Secure` and `HttpOnly`, select `SameSite` for the deployed origin topology, and test browser requests with credentials. |
| PostgreSQL production connection | REQUIRES PRODUCTION CONFIGURATION | Prisma reads `DATABASE_URL`; the production connection target is external. |
| PostgreSQL connection/query timeouts | REQUIRES EXTERNAL VERIFICATION | Catalog reads have a 5-second application deadline; no repository-wide production PostgreSQL connection timeout is configured here. Verify driver and host limits. |
| Webhook ledger retention schedule | REQUIRES PRODUCTION CONFIGURATION | The safe 90-day function and exact daily SQL predicate are documented; no repository scheduler exists. |
| CORS production frontend origins | REQUIRES PRODUCTION CONFIGURATION | CORS accepts configured exact origins with credentials; production values are external. |
| Credentialed CORS behavior | IMPLEMENTED IN REPOSITORY | Express CORS uses the exact configured origin list and `credentials: true`. |
| CSRF origin validation | IMPLEMENTED IN REPOSITORY | Cookie-authenticated state-changing requests require an allowed `Origin`; webhook paths are excluded. |
| Upstash production credentials | REQUIRES PRODUCTION CONFIGURATION | Production shared storage needs the Upstash REST URL and token; values are external. |
| Shared production rate-limit storage | IMPLEMENTED IN REPOSITORY | Production uses the shared Upstash store unless the documented memory override is enabled. Actual deployment behavior is unverified. |
| Rate-limit store failure policy | IMPLEMENTED IN REPOSITORY | Sensitive routes fail closed; public catalog, analytics, image, and contact routes explicitly fail open. |
| Webhook failure alert | REQUIRES PRODUCTION CONFIGURATION | Configure the production log monitor for `clerk_webhook_processing_failed` and `clerk_webhook_cleanup_failed`; no alert integration is present in the repository. |
| Audit failure alert | REQUIRES PRODUCTION CONFIGURATION | Configure the production log monitor for `audit_persistence_failed`; no alert integration is present in the repository. |
| Rate-limit failure alert | REQUIRES PRODUCTION CONFIGURATION | Configure the production log monitor for `rate_limit_store_failed`; no alert integration is present in the repository. |
| Database connection pool limits | REQUIRES EXTERNAL VERIFICATION | `PrismaPg` receives `DATABASE_URL` without explicit repository pool limits; verify and configure host/driver limits for the deployment. |
| Automated backup schedule and retention | REQUIRES PRODUCTION CONFIGURATION | No backup configuration is present. Configure schedule and retention according to the owner-approved recovery objectives. |
| Database restoration procedure and test | NOT IMPLEMENTED | No documented restore procedure or restore-drill evidence was found. Prepare and test restoration using an isolated target before relying on backups. |
| Database monitoring | REQUIRES PRODUCTION CONFIGURATION | No database monitoring integration is present in the repository; configure availability, connection saturation, storage, and backup-failure monitoring in the production platform. |
| Upstash credential validation | IMPLEMENTED IN REPOSITORY | Production limiter construction requires URL and token and does not silently fall back to per-instance memory. Missing config can prevent startup; sensitive operation failures return 503. Readiness reports Redis false when the app can run. |
| Integration test isolation | IMPLEMENTED IN REPOSITORY | Vitest starts fresh in-memory PGlite on loopback with an ephemeral port, sets `DATABASE_URL` to it, syncs current Prisma schema, and closes the instance at teardown. |
| Integration test execution consent | REQUIRES EXTERNAL VERIFICATION | The setup invokes `prisma db push --accept-data-loss`; Prisma’s explicit AI-action consent guard must be satisfied before the integration project runs. |

For monitoring, route these structured event names from the production
application logs to the existing hosting/log-monitoring alert facility and
configure notifications to the responsible operators. The repository does
not identify a monitoring vendor, destination, threshold, or on-call target;
those must be selected and verified by the deployment owner. Do not include
raw request bodies, headers, provider messages, or secret values in alerts.

## 13. Integration test preparation

The complete server suite, including integration tests, is:

```sh
npm --prefix server test
```

To run only the integration project:

```sh
npm --prefix server test -- --project integration
```

Vitest integration setup creates an in-memory PGlite database, binds it to a
random local loopback port, sets `DATABASE_URL` to that temporary endpoint,
and runs `prisma db push --accept-data-loss` to create the schema from the
current Prisma schema. The instance is closed at teardown; it is not a shared
or production database. The Prisma safety guard still requires explicit
current-user consent before an AI-invoked integration run. Do not bypass the
guard or point the harness at any other database. Unit tests do not start
PGlite and can run without this consent.

Before an authorized integration run, ensure no inherited `DATABASE_URL`
override is used for another environment; the harness replaces it with the
fresh loopback PGlite URL before invoking Prisma. No Clerk, Upstash, backup,
or production credentials are required by the PGlite harness; provider calls
in the auth integration tests are mocked.

## 14. Database backup and recovery procedure

This repository does not configure database backups or provide evidence of a
restore drill. The production owner must:

1. Configure automated PostgreSQL backups and retention in the database
   provider according to owner-approved recovery-point and recovery-time
   objectives. Record those objectives, schedule, retention, and responsible
   operators in the deployment runbook; this repository sets no values.
2. Configure alerts for backup failures and database availability, storage,
   and connection saturation using the existing provider monitoring facility.
3. Test recovery by restoring a selected backup to a separate isolated
   database using the provider-supported procedure. Never restore over
   production during a drill.
4. Point an isolated application/test environment at the restored database,
   verify schema and representative data integrity, then run approved
   application checks. Record the restore point, duration, outcome, and
   follow-up actions.
5. Keep the tested restore procedure and operator access requirements with
   the production incident runbook. Restoration remains unverified until an
   owner completes and records a restore drill.
