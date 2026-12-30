# LMS Database Architecture (final, post-P7)

Canonical model map for the LMS implemented in phases P1–P7 of
`implmentation/LMS_IMPLEMENTATION_PLAN.md`. Migration safety rules live in
`implmentation/LMS_MIGRATION_POLICY.md`.

## Identity (unchanged)

Clerk is the identity provider. `User` is the local profile keyed by
`clerkUserId`; `AuthAuditLog` records profile lifecycle events;
`ClerkWebhookEvent` is the Clerk delivery ledger (unique Svix id).

## Catalogue (P1)

- `Course` — stable identity/slug; lifecycle in `status`
  (DRAFT/PUBLISHED/ARCHIVED) — the legacy `isPublished` mirror was
  contracted away in P7. Optional `categoryId` → `CourseCategory`
  (self-referencing hierarchy, unique slug).
- `CourseVersion` — immutable curriculum snapshots (unique
  course+versionNumber; partial unique index allows at most one
  PUBLISHED version per course; publishing archives the predecessor
  transactionally in `server/src/courses/catalogue.ts`).
- `CourseSection` — belongs to exactly one `CourseVersion`
  (unique version+order). The direct `courseId` link was contracted
  away in P7; reach the course via the version.
- `Lesson` — shared content identity (unique section+slug and
  section+order); lifecycle in `status` (legacy `isPublished`,
  `content`, `videoUrl` contracted away in P7 after backfill into the
  typed content tables).
- `VideoContent` / `ArticleContent` — 1:1 typed bodies per lesson.
- `LessonAsset` — object-storage metadata (binaries stay in R2;
  downloads are minted only after the lesson-access check).
- `Tutor` is the instructor identity (no separate profile table).
  `CourseInstructor` links tutors to courses (unique pair);
  `CourseTagAssignment`, `CoursePrerequisite` (DB CHECK: never
  self-referencing) complete the catalogue graph.
- `CoursePrice` — integer minor units; at most one active row per course
  is maintained by the service (deactivate-then-insert in one tx).
  The legacy `Course.price`/`isFree` mirrors were contracted away in P7;
  public DTOs still expose derived `price`/`isFree`.

## Commerce & recorded access (P2)

- `Order` — financial container (Razorpay references retained);
  `courseIds` array contracted away in P7.
- `OrderItem` — purchased thing (RECORDED_COURSE with courseId, or
  LIVE_BATCH with batchId; DB CHECK enforces the shape). Title/price are
  purchase-time snapshots.
- `Payment` — attempts (unique provider+providerPaymentId);
  `Refund` — partial/full refunds (unique providerRefundId), recorded
  for every processed refund webhook.
- `PaymentWebhookEvent` — unique (provider, providerEventId) ledger;
  deliveries are claimed before fulfilment and reclaimed on retry.
- `CourseEnrollment` — the recorded entitlement: pinned
  `courseVersionId`, unique `sourceOrderItemId` (fulfilment idempotency),
  unique (user, course), ACTIVE/SUSPENDED/EXPIRED/REVOKED, optional
  expiry, `grantedByUserId` for manual grants. Refunds revoke, never
  delete. The legacy generic `Enrollment` model was contracted away in
  P7 (dual-write removed; backfill in P2 preserved IDs).

## Live batches (P3)

- `CourseBatch` — one course + one curriculum version, schedule window,
  timezone, optional capacity (`null` = unlimited), `priceMinor` for
  direct purchase, enrollment window, status lifecycle.
- `BatchInstructor` (unique batch+instructor), `CourseBatchOffer`
  (unique course+batch+type; INCLUDED offers are explicit — recorded
  ownership alone never auto-registers), `BatchEnrollment` (unique
  user+batch, unique sourceOrderItemId, PAID / INCLUDED_WITH_COURSE /
  ADMIN_GRANTED sources), `LiveSession`, `SessionAttendance`
  (unique session+user).
- Seat allocation locks the batch row (`SELECT … FOR UPDATE`) inside the
  registration/fulfilment transaction.

## Progress (P4)

- `LessonProgress` — unique (user, lesson), percent 0–100 and position
  ≥ 0 by DB CHECK, NOT_STARTED/IN_PROGRESS/COMPLETED.
- `LearningActivity` — append-only meaningful activity (progress numbers
  only, no sensitive metadata).
- Course progress is **computed** from LessonProgress
  (`getCourseProgress`); there is deliberately no second aggregate table
  to diverge.

## Assessments (P5)

- `Quiz` (per course version, optional lesson, passingScore,
  maxAttempts), `Question` (unique quiz+order), `QuizOption`
  (correctness private — never selected by student reads).
- `QuizAttempt` (unique quiz+user+number; Restrict to quiz so history
  survives curriculum changes), `QuizAnswer` (unique attempt+question,
  server-graded all-or-nothing per question).
- `Assignment`, `Submission` (unique assignment+user; resubmission
  replaces text and clears any review in one tx), `SubmissionReview`
  (unique submission; reviewer is a `Tutor`).

## Certificates (P6)

- `CertificateTemplate` (design config JSON only; no binaries in DB),
  `Certificate` (unique number + verificationId; exactly one entitlement
  source by CHECK; unique entitlement links prevent duplicate issuance;
  Restrict FKs preserve history across archival). Revocation stamps
  `revokedAt`/reason and never deletes.

## Referential-action conventions

- Historical/commercial/educational records (orders, payments, refunds,
  attempts, submissions, certificates, batches, versions): **Restrict**
  — deletion is blocked rather than cascading into history.
- Owned children (sections→version lessons→content/progress, offers,
  instructors, attendance): Cascade.
- Entitlement provenance links (`sourceOrderItemId`,
  `sourceCourseEnrollmentId`): SetNull so the entitlement record
  survives item cleanup.

## Migration sequence

| Migration | Phase | Kind |
|---|---|---|
| `…_add_clerk_webhook_events` | auth remediation | expand |
| `20261230000000_add_course_versioning` | P1 | expand + backfill v1/prices/instructors |
| `20261230010000_add_commerce_recorded_access` | P2 | expand + backfill OrderItems/CourseEnrollments |
| `20261230020000_add_live_batches` | P3 | expand (+ OrderItem.batchId FK) |
| `20261230030000_add_learning_progress` | P4 | expand |
| `20261230040000_add_assessments` | P5 | expand |
| `20261230050000_add_certificates` | P6 | expand |
| `20261230060000_contract_order_course_ids` | P7 | contract (guarded) |
| `20261230061000_contract_enrollment_model` | P7 | contract (guarded) |
| `20261230062000_contract_section_course_id` | P7 | contract (guarded) |
| `20261230063000_contract_course_is_published` | P7 | contract (guarded) |
| `20261230064000_contract_lesson_mirrors` | P7 | content backfill + contract (guarded) |
| `20261230065000_contract_course_pricing` | P7 | contract (guarded) |

Each contract migration first verifies its expand-phase backfill with a
`DO $$ … RAISE EXCEPTION` guard and aborts rather than dropping data
silently. Production application remains `prisma migrate deploy` by the
operator (see `LMS_MIGRATION_POLICY.md`); agents never run migrations
against production.
