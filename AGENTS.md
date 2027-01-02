# Agent rules for Sedative-Physio-Blog

Read `implmentation/OPENCODE_IMPLEMENTATION_PLAN.md` before any auth-hardening work.

## Ground rules
1. One phase = one branch (`sec/pN-<topic>`) = one PR. Never mix phases.
2. Tests first. Show red then green. The existing `it.fails` tests are the spec: flip them to `it`, never rewrite their assertions. If a test looks wrong, stop and ask. There are 37 `it.fails` call sites (41 runtime cases because one sits in a loop) — see section 0.5 of the plan.
3. Keep Clerk. No custom credential, JWT or session code.
4. No schema migrations. No edits under `server/generated/**` or `server/prisma/migrations/**`. Stop and ask if one seems needed.
5. No new dependencies except `@upstash/redis` in P4. Keep root and `server/package.json` in sync; run `npm run check:deploy`.
6. Never print or log secrets or PII. Never read `.env*`.
7. Fail closed: missing config, store errors on sensitive routes, and unknown input deny.
8. Smallest diff that meets the acceptance criteria. No drive-by refactors.
9. Do not push, rotate keys, rewrite history, or touch Clerk/Vercel/Razorpay/Upstash/GitHub settings.
10. When context gets long, start a fresh session with `AGENTS.md`, the phase section, and `git diff main...HEAD`.

## LMS implementation (scoped authorization)

For the LMS project (`implmentation/LMS_IMPLEMENTATION_PLAN.md`, branches
`lms/p0-*` … `lms/p7-*`) only, the following are authorized:

- Prisma schema changes and **new migrations under `server/prisma/migrations/`** for LMS models, following `implmentation/LMS_MIGRATION_POLICY.md` (expand-and-contract; additive first).
- Regenerating the Prisma client through the supported command (`prisma generate` + the repo patch script) — never hand-editing `server/generated/**`.
- Applying migrations only to **disposable local/test databases** (e.g. the embedded PGlite harness) for validation.
- Git commits, branch pushes, and GitHub PR creation for LMS phase branches (stacked PRs per the plan).

Everything else above still applies without exception: keep Clerk (no custom auth/JWT/session code), never read `.env*`, never log/print secrets or PII, no new dependencies without approval (client/server parity + `npm run check:deploy`), fail closed, smallest diff.

Still prohibited for LMS work: running migrations or `db push` against any production/shared database, destructive resets or seed deletions against real data, rewriting git history, merging PRs without owner authorization, and touching Clerk/Vercel/Razorpay/Upstash/GitHub settings.

## Quiz and leaderboard (owner authorization)

The owner asked for the agent to do all quiz work on `main`. For this work only, the agent may:
edit `server/prisma/schema.prisma`, add the migration `20270102000000_add_quiz_leaderboard`,
regenerate `server/generated/**`, apply only that migration's SQL to the configured database,
mark it applied, commit on `main`, and push `main` without force.
This replaces the "no push" and "no production migration" rules for this work. All other rules still apply.
