# LMS Migration Policy

Applies to every LMS phase (`implmentation/LMS_IMPLEMENTATION_PLAN.md`).
Scoped authorization lives in `AGENTS.md` → "LMS implementation".

## Naming

- One migration per logical change, directory
  `server/prisma/migrations/<YYYYMMDDHHMMSS>_<snake_case_description>/migration.sql`,
  timestamped after the latest existing migration.
- Name states the change, e.g. `add_course_versions`,
  `backfill_course_version_v1`, `add_order_items`.
- Additive (expand) and destructive (contract) steps are **separate
  migrations**, never combined.

## Expand-and-contract

1. **Expand** — add new tables/columns (nullable or safe defaults). Old
   code keeps working.
2. **Backfill** — populate new structures from existing records inside the
   migration (set-based SQL) or an idempotent service step; preserve IDs
   wherever the plan requires it.
3. **Switch** — application reads/writes move to the new model while old
   structures are still present.
4. **Contract (later phase/migration)** — only after all readers/writers
   have moved and compatibility is verified: drop legacy columns/tables.
   `Order.courseIds` and the legacy `Enrollment` model are removed in P7,
   not earlier.

## Backfill requirements

- Backfills must be set-based, resumable/idempotent where practical, and
  fail loudly rather than silently dropping records.
- Record verification per migration (in the PR description):

  | Verification | Requirement |
  |---|---|
  | Source row count | Recorded before migration |
  | Destination row count | Recorded after migration |
  | Missing records | Zero |
  | Duplicate records | Zero unless explicitly permitted |
  | Invalid foreign keys | Zero |
  | Orphaned records | Zero |
  | Data snapshots | Spot-checked |
  | Existing IDs | Preserved where required |

- Historical snapshots that cannot be reconstructed (e.g. original
  per-course prices for old orders) must be marked as inferred/fallback,
  never fabricated as fact.

## Rollback limitations

- Expand migrations roll back by reverting the application PR; the added
  (empty or backfilled) structures are harmless if left behind.
- Backfill data steps are forward-only: rolling back code does not un-copy
  data. Contract steps (drops) are **irreversible** without a restore —
  which is why they happen in P7, after verification, in their own
  migrations.
- Never use `prisma migrate reset` on any database containing user data.

## Data preservation

- Existing `Course`/`CourseSection`/`Lesson` identities, slugs, ordering,
  preview/publication flags, `Enrollment` history and order/Razorpay
  references must survive every phase (see each phase's migration steps).
- No cascading deletes for historical commercial/educational records;
  referential actions are chosen per model in the schema and reviewed in
  the PR.

## Production deployment procedure (human-controlled)

0.4 Restriction stands: **the agent never runs migrations against
production.** The deployment pipeline/operator runs, in order:

1. Backup/snapshot the production database; record row counts for tables
   the migration touches.
2. `prisma migrate deploy` (applies pending migrations in order).
3. Run the application release that matches the new schema (expand-phase
   code is compatible with pre-contract schema by design).
4. Verify counts + spot-checks from the PR's verification table; run
   `/api/health/ready`.
5. Only in a later, separate release: contract migrations.

## History repair (baseline squash)

Added by the production-remediation investigation (2026-12-30). The
pre-LMS chain (2026-01-01…2026-11-26) was never replayable from empty:
the initial baseline already contained the course tables that
`add_courses` re-created, `align_note_to_schema` dropped a constraint
and columns no earlier migration created, and the reconcile migration
assumed columns the baseline lacked. Production evidently reached its
shape via out-of-band reconciliation (`migrate resolve` baselines).

Policy for history repair:

- Squashing to a generated baseline is permitted only with: (1) the
  baseline generated from the last known-good schema (`migrate diff
  --from-empty`), (2) full fresh-replay proof via `migrate deploy` on a
  disposable database ending in **zero drift** vs `schema.prisma`,
  (3) a populated-database simulation proving the post-baseline chain
  preserves rows, and (4) a documented existing-database procedure:
  verify schema equality, then `prisma migrate resolve --applied
  <baseline>` followed by `migrate deploy` for pending migrations.
  Empirically (Prisma 7.10.1), `migrate deploy` tolerates modified or
  removed already-applied migration files.
- Never edit an already-applied migration's SQL semantics silently;
  conditional guards and BOM/encoding fixes are the only tolerated
  in-place edits, and they must be listed in the PR.
- Migration files must be written without a UTF-8 BOM (PowerShell
  `Out-File` adds one; Prisma's engine rejects it with `42601`).
  Strip and verify bytes when authoring via shell.

## Local validation

- Migrations are validated against a disposable database (the embedded
  PGlite test harness, `server/src/test/pglite-global-setup.ts`, syncs
  the current schema; new-migration SQL is additionally exercised by the
  integration tests where backfills are involved).
- `prisma validate` must pass; the generated client is regenerated with
  `prisma generate` + `server/scripts/patch-prisma-imports.mjs` and
  committed (never hand-edited).
- `prisma db push` is a test-harness device for ephemeral databases only;
  it is never a substitute for a committed migration.
