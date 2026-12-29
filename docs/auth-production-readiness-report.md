# Authentication Production-Readiness Report

Implements `docs/1.md` end to end against the existing Clerk-based architecture
(no custom JWT/session code; Clerk remains the identity source of truth).
Earlier `implmentation/OPENCODE_IMPLEMENTATION_PLAN.md` phases P1–P8 were
already merged, so this pass re-audited each `1.md` phase against current code
and fixed only confirmed gaps, tests first.

Baseline (`main` @ `b6c8f3a9`): server 352 tests ✓, client 205 ✓,
typecheck/lint/build ✓, `check:deploy`/`test:deps` ✓ — server audit **failed**
(1 critical, 3 high, 1 moderate) and CI confirmed the same.

## A. Implementation report

| # | Phase | Problem | Change | Tests |
|---|-------|---------|--------|-------|
| 1 | 1 deps (`af9962c9`) | Critical/high advisories; server CI audit red, build skipped | `npm audit fix` (axios via razorpay 1.20→1.23, cross-spawn 7.0.6→7.1.2, semver 7.8.5→7.8.6) in root+server locks; `mysql2` override `^3.27.0` in both manifests (prisma pins vulnerable 3.24.4; app is PostgreSQL, mysql2 is prisma-CLI-only) | audits 0 vulns; suites green |
| 2 | 2 config (`b0d0225d`) | Startup gate never checked Clerk secret/webhook secret; localhost only warned for authorized parties; wildcard hosts accepted; readiness lacked webhook check | `assertProductionConfig` throws in production on missing secret/webhook secret and on localhost authorized parties; `parseOrigins` rejects `*` hosts; readiness adds `clerkWebhook` boolean | config +4, ready +1 |
| 3 | 3 provisioning (`39f88005`) | Legacy adoption was an unconditional update (racing claim overwrite); provisioning trusted any Clerk payload id | Adoption is now conditional `updateMany(where:{id, clerkUserId:null, deletedAt:null})` with winner re-read; `readClerkUser` refuses payloads whose id ≠ requested id | profile-sync +4, provision +1 |
| 4 | 5 webhooks (`4aa1f533`) | Stale `user.updated` could regress profile email; event timestamps discarded; body limit implicit | `updated_at` carried through normalisation/provisioning; sync returns `stale` when event predates last write and the webhook then re-reads Clerk authoritatively (`authoritative:true`); explicit `100kb` JSON limit | verify +1, sync +3, order +1 |
| 5 | 6 frontend (`889676ac`) | Account switch kept previous profile visible until fetch resolved; PATCH could write after switch; no sign-out cache eviction | Profile cleared on identity change and never exposed when `profile.clerkUserId ≠ current`; `updateProfile` identity-guarded via ref; non-`public` React Query caches cancelled/removed on identity change, public catalog kept | client auth +3 |
| 6 | 10 audit (`fd9bb082`) | Profile updates, cache purges, webhook verification failures left no audit trail | New events `profile_updated`, `cache_purged`, `webhook_verification_failed` via existing `recordAuditEventSafely` (IP/UA captured, failures never fail the request, error names only) | profile-update +1, order +1, cache assertion |
| 7 | 9 limits (`95a05fd4`) | Razorpay webhook had no rate limiter | 300/min/IP fail-closed limiter ahead of signature verification, mirroring the Clerk webhook flood guard | payments +1 (301st request → 429) |

Phase 4 (backend boundary) required no code: audit of every route found
verified-context identity everywhere, ownership checks on user-owned data, no
client-supplied user IDs, and no confirmed IDOR. Phase 7 (authorization) was
already PASS: cache purge requires auth + server-side Clerk-id allowlist
(fail-closed), and no role is ever trusted from client input or
`publicMetadata`.

## B. Security findings

Fixed: dependency advisories (critical cross-spawn, high axios/mysql2);
production startup with missing Clerk secrets; wildcard/localhost authorized
parties; adoption race overwriting a concurrent claim; provisioning from a
mismatched Clerk payload; stale webhook regression; cross-account profile
exposure window in the SPA; unlimitered Razorpay webhook; missing audit rows.

Accepted residuals (documented, not silently ignored):

- **Webhook delivery idempotency record (Medium, needs migration):** there is
  no persisted Svix delivery/event table; duplicate safety relies on profile
  upserts + DB uniques + the new stale guard. Adding an event model requires
  a Prisma migration — prohibited by `AGENTS.md` without owner approval, and
  `1.md` §1.4 stop conditions apply. Owner decision required.
- **No central tombstone gate in `requireAuth` (Low):** user-data routes all
  filter `deletedAt: null`; the residual surface is the cache-admin route.
  Anonymisation nulls `clerkUserId` and Clerk deletes the identity/session,
  so a deleted user cannot present a valid session. Left as is (see §E).
- **Primary-email fallback (`addresses[0]`) (Informational):** intentional,
  pre-existing tested behaviour when no primary id resolves; only *verified*
  addresses are stored or used for adoption.
- **Manual 401 retry in profile fetch (Informational):** bounded
  (400/800/1600/3200ms) for the provisioning transient; React Query itself
  never retries 401/400/403/404.
- **Payments optional-auth shape (Informational):** routes resolve identity
  via Clerk context and reject anonymous writes explicitly; reads degrade
  to empty lists by existing contract. No IDOR found.
- **Audit growth from verification failures (Medium-low):** each failed Clerk
  signature verification now writes a `webhook_verification_failed` row.
  The delivery limiters bound this (300/min/IP, 3000/min global), but there
  is no retention/trimming job for `AuthAuditLog` yet — add one (see §E).
  Independent diff review (Phase 13) raised this; no other findings.
- **Client moderate advisories (Low):** `fflate` via `online-3d-viewer`
  (moderate, client dev/full audit only; the production `--omit=dev
  --audit-level=high` gate is clean at root and server).

## C. Test report

- Server: **366 passed** (51 files; baseline 352, +14 new/strengthened).
- Client: **208 passed** (28 files; baseline 205, +3 account-switch tests).
- Root: `test:deps` 3/3 ✓, `check:deploy` ✓ (28 root packages cover all
  server imports). `it.fails` remaining: **0**.
- Typecheck, lint (warnings only, pre-existing), server+client builds ✓.
- All new tests are mocked unit tests (Clerk/Prisma at module boundaries).
  **No live Clerk E2E was run** — none is faked as such; §14.4 requires a
  real Clerk test environment (see §E).

## D. Dependency report

| Package | Was | Now | Path | Advisory |
|---------|-----|-----|------|----------|
| axios | 1.20.0 | 1.23.0 | razorpay (runtime) | high ×2 |
| cross-spawn | 7.0.6 | 7.1.2 | prisma → @prisma/dev → foreground-child | critical ×3 |
| semver | 7.8.5 | 7.8.6 | sharp | moderate |
| mysql2 | 3.24.4 (prisma-pinned) | ^3.27.0 override | prisma (dev CLI; app uses PostgreSQL) | high |

Root and server manifests/locks kept in sync (`test:deps` deep-equality
green; overrides identical). No new dependencies were added.

## E. Remaining work (requires human/environment access)

1. **Owner decision:** add a DB-backed Clerk webhook delivery record
   (migration) for strict idempotency (§8.4), or accept upsert-based safety.
2. **Live verification:** Clerk dashboard settings (verified email at sign-up,
   webhook subscriptions, redirect allowlist), Vercel env values, and a real
   Clerk E2E + staging load/multi-instance run (§§14.4, 15) — not performed
   here; no test database/Clerk environment was available, and production
   must not be load-tested without approval.
3. **Performance validation (§15):** not measured — needs a test DB/Redis.
   Schema indexes exist (`clerkUserId`/`email` unique). Single-flight for
   concurrent first-login Clerk reads (§7.4) is absent by design; DB
   uniqueness is the correctness mechanism, races converge via P2002 paths.
4. **History/credentials (OPENCODE P0, human-only):** rotating secrets that
   lived in history and purging history cannot be verified from code; a
   green current secret scan is not proof of revocation.
5. Optional: revisit the tombstone gate on `requireAuth` admin routes, and
   promote the SPA CSP from report-only to enforcing after a clean period.
6. Add an `AuthAuditLog` retention/aggregation job (e.g. prune or roll up
   `webhook_verification_failed` rows older than N days); the rate is already
   bounded by the webhook limiters.

## Remediation-plan status addendum

<**Decision record — webhook idempotency: Option A approved by the repository
owner.** A persistent `ClerkWebhookEvent` ledger (Prisma model +
migration `20261229000000_add_clerk_webhook_events`) keyed by the unique
Svix delivery id. The handler claims a delivery by inserting a `processing`
row before any side effect; duplicates are acknowledged without
re-executing. Failure transitions to `failed` (error name only) and Clerk's
retry reclaims it atomically; a `processing` row abandoned for >10 minutes
(crashed handler) is reclaimable the same way. No payload/PII is stored.
Retention: `processedAt`/`receivedAt` indexes support pruning terminal
rows (suggested: delete `processed` rows older than 90 days via operations;
`failed` rows are retained until a retry resolves them). This supersedes
the "needs migration" residual in §E.1. Real-database concurrency proof
belongs to the remediation plan's Phase 3 (integration tests against
PostgreSQL); Phase 2 tests are mocked-Prisma unit tests.

**Phase 3 (database integration tests, `test/auth-database-integration`):**
real-PostgreSQL integration suite (`auth-integration.int.test.ts`, 10 tests)
running against an ephemeral embedded PGlite instance (declared devDeps;
schema synced via `prisma db push` at test setup — migration-history replay
diverges from the shipped schema, and Prisma Migrate's AI-consent gate for
`db push` was explicitly consented to for this ephemeral-only use). Covers
first-login provisioning, repeated provisioning, 8-way concurrent
provisioning, legacy adoption incl. a two-identity race, tombstone
non-revival, anonymisation with order preservation, cross-user isolation,
unique constraints, and concurrent webhook-ledger claims. Two real bugs
were found and fixed: (1) the adoption-race loser was left with no profile
(`noop`) instead of a fresh row; (2) `conflictsOn` did not recognise Prisma
7's driver-adapter error shape (`meta.driverAdapterError.cause.constraint
.index`), so real email-conflict fallbacks never fired. Server suite:
388 tests green, typecheck/lint/build green, audits 0.
- **Phase 4 (live Clerk staging verification): BLOCKED — NOT VERIFIED.**
  No staging Clerk instance, staging deployment, test database or Redis
  credentials exist in the development environment, and production secrets
  must not be substituted. Deferred by owner decision until staging is
  provisioned; all §14.4 scenarios remain unverified live.
- **Phase 5 (performance/concurrency on staging): BLOCKED** on the same
  staging environment as Phase 4.
