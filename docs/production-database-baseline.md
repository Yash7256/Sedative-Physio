# Production Database Baseline (Phase 3 — read-only recording)

Status: **awaiting operator-run outputs** (2026-12-31). Backup waived by
operator decision (see readiness report, Phase 2). No writes have been
made to production by this process; the one failed `migrate deploy`
attempt (baseline `CREATE TYPE` collision) rolled back transactionally.

## How to capture (operator, in `server\`)

```powershell
npx prisma migrate status
```

Expected context: the squashed baseline migration will show as not
applied / previously failed from the 2026-12-31 attempt — that is the
expected starting state, not a new problem. Do **not** run
`migrate resolve` or `migrate deploy` yet.

Then, in the Prisma Cloud console SQL editor against production
(read-only SELECTs only), run:

```sql
SELECT version();

SELECT migration_name, finished_at IS NOT NULL AS finished,
       rolled_back_at IS NOT NULL AS rolled_back
FROM _prisma_migrations ORDER BY started_at;

SELECT 'User' AS t, count(*) FROM "User"
UNION ALL SELECT 'AuthAuditLog', count(*) FROM "AuthAuditLog"
UNION ALL SELECT 'ClerkWebhookEvent', count(*) FROM "ClerkWebhookEvent"
UNION ALL SELECT 'Note', count(*) FROM "Note"
UNION ALL SELECT 'Model3D', count(*) FROM "Model3D"
UNION ALL SELECT 'Tutor', count(*) FROM "Tutor"
UNION ALL SELECT 'Course', count(*) FROM "Course"
UNION ALL SELECT 'CourseSection', count(*) FROM "CourseSection"
UNION ALL SELECT 'Lesson', count(*) FROM "Lesson"
UNION ALL SELECT 'Order', count(*) FROM "Order"
UNION ALL SELECT 'Enrollment', count(*) FROM "Enrollment";
```

(Counts only — never paste row data, emails, or connection details.)

## Recorded baseline

| Item | Value |
|---|---|
| PostgreSQL version | _pending operator output_ |
| `migrate status` summary | _pending_ |
| Applied migrations | _pending_ |
| Failed migration records | _pending (baseline attempt of 2026-12-31 expected)_ |
| Pending migrations (expected) | `20260101000000_baseline_pre_lms` (to be resolved, not applied) + 13 LMS-era (`20261229…`, `2026123000…`–`2026123007…`) |

| Table | Rows (exact count) |
|---|---|
| User | _pending_ |
| AuthAuditLog | _pending_ |
| ClerkWebhookEvent | _pending_ |
| Note | _pending_ |
| Model3D | _pending_ |
| Tutor | _pending_ |
| Course | _pending_ |
| CourseSection | _pending_ |
| Lesson | _pending_ |
| Order | _pending_ |
| Enrollment | _pending (legacy; expected to drop to 0 existence after contract)_ |

Notes on interpretation:

- If any LMS-era table already exists in production (e.g. from an
  earlier manual `db push`), record it — that changes the Phase 4
  equivalence check.
- `Enrollment` counts matter most: the P2 backfill copies them to
  `CourseEnrollment` and the P7 contract drops the table only after a
  guard verifies every legacy row has a counterpart.
- Counts taken here are the comparison baseline for the Phase 6
  post-migration verification.
