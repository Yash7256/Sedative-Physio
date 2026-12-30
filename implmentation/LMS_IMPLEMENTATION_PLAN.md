# Sedative Physio — Full LMS Database Implementation Plan

**Repository:** `Yash7256/Sedative-Physio`
**Scope:** Full LMS database architecture and supporting backend/frontend integration
**Execution style:** Autonomous, phase-by-phase
**Agent capability assumption:** Very weak coding agent. Requires explicit instructions, small tasks, exact verification commands, and minimal independent decision-making.

> Canonical copy of the owner-supplied LMS plan (P0 governance task 4).
> Migration safety rules are expanded in `implmentation/LMS_MIGRATION_POLICY.md`;
> git/schema authorizations are scoped in `AGENTS.md` → "LMS implementation".

## P0 baseline (recorded 2026-12-30, `main` @ `fccd7c97`)

- Server tests: 388 passed (54 files) via `npm --prefix server test` (PGlite harness via temp wrapper with owner-consented `PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION` for the ephemeral test DB only)
- Client tests: 208 passed (28 files)
- Server typecheck ✓, server lint ✓, client lint ✓ (pre-existing warnings only), production build ✓ (`npm run build` exit 0)
- `npm run check:deploy` ✓ (28 root packages), `npm run test:deps` ✓ 3/3
- Schema at baseline: `User, AuthAuditLog, ClerkWebhookEvent, Note, Model3D, Tutor, Course, CourseSection, Lesson, Order, Enrollment`; 16 migrations.
- No baseline failures were fixed under P0 (none found).

---

# 0. PRIMARY EXECUTION INSTRUCTIONS

You are implementing the full LMS architecture for Sedative Physio.

You must follow this document from beginning to end.

## 0.1 Mandatory execution behaviour

1. Read `AGENTS.md`, `implmentation/OPENCODE_IMPLEMENTATION_PLAN.md`, `server/prisma/schema.prisma`, and the relevant source files before changing anything.
2. Inspect the current Git branch, working tree, and latest commit.
3. Never overwrite or discard existing user changes.
4. Work on one phase at a time.
5. Create a separate Git branch for every phase.
6. Write tests before implementation.
7. Run the failing tests and confirm they fail for the expected reason.
8. Implement only the current phase.
9. Run all required tests, lint, typecheck, build, and migration validation.
10. Review your own diff for unrelated changes.
11. Commit the completed phase.
12. Push the branch and create a GitHub pull request.
13. Record the PR URL and commit SHA in the execution report.
14. Automatically proceed to the next phase.
15. Never wait for a user reply between phases.

**Do not ask the user to approve ordinary implementation decisions.** Follow this plan and its stated defaults.

If a technical obstacle occurs:
- Investigate it.
- Use the existing repository patterns.
- Implement the safest compatible solution.
- Add tests.
- Document any unavoidable limitation in the PR.
- Continue where safe.

Do not silently skip a requirement or claim that a task is complete without evidence.

## 0.2 Git workflow

Use the following branch structure:

| Phase | Branch |
|---|---|
| P0 | `lms/p0-agent-governance` |
| P1 | `lms/p1-course-catalogue` |
| P2 | `lms/p2-commerce-recorded-access` |
| P3 | `lms/p3-live-batches` |
| P4 | `lms/p4-learning-progress-content` |
| P5 | `lms/p5-assessments` |
| P6 | `lms/p6-certification` |
| P7 | `lms/p7-hardening-cleanup` |

Each phase must have:
- One branch.
- One phase-specific implementation commit, with additional commits only if necessary.
- One pull request.
- A clear test report.
- A clear migration report.

### Pull request dependency rule

The phases depend on one another.

Therefore, create stacked pull requests:

- P0 targets `main`.
- P1 targets the P0 branch.
- P2 targets the P1 branch.
- P3 targets the P2 branch.
- P4 targets the P3 branch.
- P5 targets the P4 branch.
- P6 targets the P5 branch.
- P7 targets the P6 branch.

This avoids pretending that later phases can compile independently of earlier unmerged schema changes.

After an earlier PR is merged, retarget its dependent PRs to the appropriate base branch. Do not merge PRs automatically unless the repository owner has separately authorized merging.

If a branch cannot be pushed or a PR cannot be created, report the actual failure and continue with local work only if it is safe. Never claim a PR exists when it does not.

## 0.3 Existing repository rules

The current repository rules include:
- Keep Clerk authentication.
- Do not introduce custom authentication or session systems.
- Do not expose secrets or personal information.
- Do not read `.env` files.
- Do not edit Prisma generated output manually.
- Avoid unrelated refactoring.
- Use tests-first development.

Preserve these requirements.

The current prohibition on migrations and pushes conflicts with this LMS project. P0 must update the applicable agent instructions to authorize only the LMS database migrations and Git operations described here.

Do not remove unrelated security protections.

## 0.4 Do not do these things

- Do not run migrations against production.
- Do not run `prisma db push`.
- Do not delete production records.
- Do not reset the database.
- Do not use destructive seed operations.
- Do not manually edit generated Prisma client files.
- Do not create fake payment records.
- Do not automatically enrol students into every batch.
- Do not expose correct quiz answers through public endpoints.
- Do not change Clerk authentication.
- Do not introduce a second payment provider.
- Do not install unnecessary dependencies.
- Do not rewrite unrelated modules.
- Do not merge pull requests automatically.

---

# 1. FINAL ARCHITECTURAL REQUIREMENTS

The system supports two independent products.

## 1.1 Recorded courses

Students can independently purchase recorded courses.

A successful purchase creates a recorded-course entitlement.

The entitlement determines:
- Which student owns access.
- Which course is accessible.
- Which curriculum version is accessible.
- When access starts.
- When access expires.
- Why access was granted.
- Whether access is active, suspended, expired, or revoked.

## 1.2 Live batches

Students can independently purchase live batches.

A batch represents a scheduled delivery of a course.

It contains:
- Batch name.
- Course.
- Curriculum version.
- Start and end dates.
- Timezone.
- Capacity.
- Enrollment window.
- Assigned instructors.
- Live sessions.
- Attendance records.

## 1.3 Included live batches

A recorded course may include eligibility for a live batch.

This must be configured explicitly.

A student who purchases a recorded course must not automatically receive access to every batch associated with that course.

The student must satisfy the configured offer conditions and successfully register for an available batch.

## 1.4 Separate access records

Use two separate models:

- `CourseEnrollment`
- `BatchEnrollment`

Do not combine them into one generic enrollment model.

## 1.5 Commerce separation

Use:

- `Order`
- `OrderItem`
- `Payment`
- `Refund`
- `PaymentWebhookEvent`

An order is a financial transaction container.

An order item represents something purchased.

A payment records a payment attempt or transaction.

A refund records a refund.

An enrollment records access.

These must remain separate concepts.

---

# 2. P0 — AGENT GOVERNANCE AND BASELINE

**Branch:** `lms/p0-agent-governance`
**Objective:** Prepare the repository and coding-agent instructions for safe autonomous LMS implementation.

## Tasks

### Task 1: Inspect the repository

Read:
- `AGENTS.md`
- `implmentation/OPENCODE_IMPLEMENTATION_PLAN.md`
- `server/prisma/schema.prisma`
- `server/package.json`
- Root `package.json`
- Existing Prisma migration directories.
- Course services and routers.
- Payment services and routers.
- Course frontend pages.
- Cart and checkout implementation.
- Existing unit and integration tests.

Do not change code yet.

### Task 2: Establish the baseline

Run the existing:
- Server tests.
- Client tests.
- Server typecheck.
- Server lint.
- Client lint.
- Production build.
- Deployment dependency check.

Record the actual results.

Do not fix unrelated baseline failures.

### Task 3: Update `AGENTS.md`

Add a clearly scoped LMS implementation section.

It must authorize:
- Prisma schema changes for the LMS.
- Prisma migrations for the LMS.
- Generated Prisma client regeneration through the supported command.
- Git commits.
- Git pushes.
- GitHub pull request creation.

It must continue prohibiting:
- Production database migration execution.
- Secret exposure.
- `.env` reading.
- Unrelated authentication changes.
- Destructive database resets.
- Manual edits to generated files.

### Task 4: Create the new implementation plan

Create:

`implmentation/LMS_IMPLEMENTATION_PLAN.md`

Copy this complete plan into that file.

Make it the canonical plan for the LMS implementation.

### Task 5: Document migration safety

Create:

`implmentation/LMS_MIGRATION_POLICY.md`

Document:
- Migration naming.
- Expand-and-contract migrations.
- Backfill requirements.
- Rollback limitations.
- Data preservation requirements.
- Production deployment procedure.
- Backup and verification requirements.

## Acceptance criteria

- Baseline results are documented.
- LMS implementation instructions are explicit.
- Authentication restrictions remain intact.
- Migration policy exists.
- No application database schema has been changed.

## Commit

`docs(lms): establish autonomous LMS implementation plan`

Create the P0 PR.

---

# 3. P1 — COURSE CATALOGUE AND CURRICULUM VERSIONING

**Branch:** `lms/p1-course-catalogue`
**Objective:** Build the foundation of the LMS catalogue.

## Models to implement

### Course

`Course`

Fields:
- id
- title
- slug
- shortDescription
- description
- thumbnail
- level
- language
- estimatedHours
- status
- archivedAt
- createdAt
- updatedAt

Keep the existing course identity stable.

Do not create duplicate course records simply because a course is revised.

### CourseVersion

`CourseVersion`

Fields:
- id
- courseId
- versionNumber
- titleSnapshot
- descriptionSnapshot
- status
- publishedAt
- createdAt
- updatedAt

Constraints:
- Unique `(courseId, versionNumber)`.
- One active published version per course, enforced using an appropriate database constraint or transactional service logic.

A course version represents a published curriculum state.

### CourseSection

Fields:
- id
- courseVersionId
- title
- description
- order
- createdAt
- updatedAt

Constraint:
- Unique `(courseVersionId, order)`.

### Lesson

Fields:
- id
- sectionId
- title
- slug
- type
- duration
- isPreview
- status
- order
- createdAt
- updatedAt

Constraint:
- Unique `(sectionId, slug)`.
- Unique `(sectionId, order)`.

Retain existing lesson types where compatible.

### Tutor and InstructorProfile

Keep existing `Tutor` data compatible.

Create or adapt `InstructorProfile` only after determining whether the existing Tutor model can be safely extended or mapped.

Do not create duplicate instructor identities.

### CourseInstructor

Fields:
- courseId
- instructorId
- role
- assignedAt

Constraint:
- Unique `(courseId, instructorId)`.

### CourseCategory

Fields:
- id
- name
- slug
- parentId
- createdAt
- updatedAt

Support hierarchical categories.

### CourseTag

Fields:
- id
- name
- slug

### CourseTagAssignment

Fields:
- courseId
- tagId

Constraint:
- Unique `(courseId, tagId)`.

### CoursePrerequisite

Fields:
- courseId
- prerequisiteCourseId

Prevent:
- Self-referencing prerequisites.
- Duplicate relationships.

### CoursePrice

Fields:
- id
- courseId
- amountMinor
- currency
- isActive
- effectiveFrom
- effectiveUntil
- createdAt

Use integer minor units for currency.

For INR:
- ₹100 = 10000 paise.
- ₹499 = 49900 paise.

Do not use floating-point money values.

## Content model

Keep `Lesson` as the shared content identity.

Create:
- `VideoContent`
- `ArticleContent`
- `LessonAsset`

Do not put every possible content type into one table with many unrelated nullable fields.

Use the existing lesson types and extend only where required.

## Existing-data migration

This is a critical phase.

Existing `Course`, `CourseSection`, and `Lesson` records must survive.

Migration steps:

1. Create the new versioning tables.
2. Create version 1 for every existing course.
3. Associate every existing course with its initial version.
4. Associate existing sections with the corresponding version.
5. Preserve lesson IDs wherever possible.
6. Preserve existing section and lesson ordering.
7. Preserve preview and publication settings.
8. Preserve existing course URLs and slugs.
9. Backfill instructor relationships from the existing Tutor relation.
10. Backfill initial price records from existing course pricing.

Do not delete existing sections or lessons during migration.

If a data conversion fails, the migration must fail safely rather than silently dropping records.

## Backend tasks

Implement:
- Course catalogue service.
- Course version service.
- Course category service.
- Instructor assignment service.
- Course publication service.
- Course detail retrieval.
- Curriculum retrieval.

Keep public course catalogue endpoints backward compatible.

Existing routes should continue working while new version-aware routes are added.

## Frontend tasks

Update existing course pages only where needed.

Ensure:
- Course listing still works.
- Course details still load.
- Sections and lessons render correctly.
- Existing URLs continue working.
- Draft courses are not exposed publicly.

Do not redesign the entire frontend.

## Tests

Write tests first.

Test:
1. Course creation.
2. Course slug uniqueness.
3. Course version creation.
4. Course version publication.
5. Only one active published version.
6. Section ordering uniqueness.
7. Lesson ordering uniqueness.
8. Instructor assignment.
9. Category hierarchy.
10. Course prerequisite validation.
11. Existing course migration backfill.
12. Existing lesson preservation.
13. Public catalogue compatibility.
14. Draft course access restrictions.

## Acceptance criteria

- Existing course data is preserved.
- Every existing course has an initial version.
- Existing sections and lessons are connected to the correct version.
- Course versioning works.
- Catalogue endpoints work.
- No existing course URL breaks.
- All relevant tests pass.

## Commit

`feat(lms): implement versioned course catalogue`

Create the P1 PR.

---

# 4. P2 — COMMERCE AND RECORDED-COURSE ACCESS

**Branch:** `lms/p2-commerce-recorded-access`
**Objective:** Replace the current array-based purchase model with a relational commerce system.

## Models to implement

### Order

Retain the existing order identity and payment-provider compatibility.

Fields:
- id
- userId
- userEmail
- userName
- amount
- currency
- status
- createdAt
- updatedAt

Keep existing Razorpay references where required.

Remove `courseIds String[]` only after all application references and migration requirements are handled.

### OrderItem

Fields:
- id
- orderId
- itemType
- courseId
- batchId
- productTitleSnapshot
- unitPriceMinor
- currency
- quantity
- lineTotalMinor
- createdAt

Supported types:
- `RECORDED_COURSE`
- `LIVE_BATCH`

For a recorded-course item:
- courseId must be present.
- batchId must be null.

For a live-batch item:
- batchId must be present.
- courseId must be null unless explicitly needed as a separate immutable reference.

Enforce the correct relationship using database constraints.

Do not rely only on TypeScript validation.

### Payment

Fields:
- id
- orderId
- provider
- providerPaymentId
- providerOrderId
- amountMinor
- currency
- status
- paidAt
- failureCode
- createdAt
- updatedAt

Support multiple payment attempts for one order.

### Refund

Fields:
- id
- paymentId
- amountMinor
- currency
- status
- providerRefundId
- reason
- createdAt
- processedAt

Support partial and full refunds.

### PaymentWebhookEvent

Fields:
- id
- provider
- providerEventId
- eventType
- status
- receivedAt
- processedAt
- errorName

Constraint:
- Unique `(provider, providerEventId)`.

Webhook processing must be idempotent.

Do not store sensitive webhook payloads unless there is an explicitly reviewed need.

## CourseEnrollment

Replace the generic `Enrollment` concept with `CourseEnrollment`.

Fields:
- id
- userId
- courseId
- courseVersionId
- sourceOrderItemId
- status
- startsAt
- expiresAt
- grantedByUserId
- createdAt
- updatedAt

Statuses:
- `ACTIVE`
- `SUSPENDED`
- `EXPIRED`
- `REVOKED`

Requirements:
- A student can only have one active recorded-course entitlement for the same course unless a documented policy explicitly permits multiple concurrent entitlements.
- Enrollment must preserve the course version purchased.
- Manual grants must be auditable.
- Refunds must not delete historical enrollment records.

Use a unique nullable `sourceOrderItemId` for purchase fulfilment idempotency.

### CourseAccessPolicy

Implement only the access-policy fields required by the current product.

Support:
- Lifetime access.
- Time-limited access.

Do not add complicated subscription infrastructure.

## Data migration

1. Create `OrderItem`.
2. Read every existing order's `courseIds`.
3. Create one recorded-course `OrderItem` for each existing course ID.
4. Preserve order amount and currency.
5. Use existing course title and price only as fallback snapshots where historical purchase snapshots do not exist.
6. Mark inferred historical snapshots clearly if the schema supports provenance.
7. Preserve all existing order IDs.
8. Preserve Razorpay references.
9. Copy existing `Enrollment` records into `CourseEnrollment`.
10. Preserve original enrollment IDs if practical.
11. Preserve student IDs and course IDs.
12. Preserve creation timestamps.
13. Verify migrated row counts.
14. Keep legacy columns until all consumers have moved.

Do not invent historical batch purchases.

All existing order items must initially be classified as recorded-course purchases because the legacy schema only stored course IDs.

## Payment fulfilment

Refactor payment fulfilment to use order items.

When payment succeeds:

1. Verify the payment provider signature.
2. Validate the order amount and currency.
3. Check order status.
4. Prevent duplicate fulfilment.
5. Create or update payment records.
6. Create recorded-course enrollments for recorded-course items.
7. Do not create batch enrollments in this phase.
8. Mark fulfilment complete.
9. Perform database operations transactionally.

A webhook retry must not create duplicate enrollments.

A refunded order must never become paid again through a replayed event.

Do not trust product IDs or prices sent by the client. Fetch product prices from the database.

## Free-course handling

A free course should not require a Razorpay transaction.

However, the free-course entitlement must still be recorded through `CourseEnrollment`.

Free enrolment must use the same authorization and duplicate-protection rules.

## Backend endpoints

Implement or adapt:
- Create order.
- Verify payment.
- Payment webhook.
- Get my orders.
- Get my recorded-course enrollments.
- Get recorded-course access status.
- Admin/manual enrollment grant if an existing authorized admin mechanism exists.

Do not invent a new authentication system.

## Frontend

Update:
- Cart.
- Checkout.
- Payment success handling.
- My courses.
- Course access checks.

Ensure existing recorded-course purchases continue to work.

## Tests

1. Create order with one recorded course.
2. Create order with multiple recorded courses.
3. Reject invalid course IDs.
4. Reject client-supplied incorrect prices.
5. Successful payment creates correct entitlements.
6. Duplicate webhook does not duplicate entitlements.
7. Repeated payment verification is idempotent.
8. Failed payment does not create entitlements.
9. Full refund updates access state correctly.
10. Partial refund preserves access according to the defined refund policy.
11. Expired access is denied.
12. Manual grants are auditable.
13. Legacy order migration preserves all order data.
14. Legacy enrollment migration preserves access.
15. Existing payment routes remain compatible.

## Acceptance criteria

- No new purchase uses `courseIds String[]`.
- All new purchases use `OrderItem`.
- Recorded-course access is represented by `CourseEnrollment`.
- Payment and access records are separate.
- Existing order and enrollment history survives migration.
- Existing checkout works.
- All payment tests pass.

## Commit

`feat(lms): implement relational commerce and recorded access`

Create the P2 PR.

---

# 5. P3 — LIVE BATCH MANAGEMENT AND ACCESS

**Branch:** `lms/p3-live-batches`
**Objective:** Introduce scheduled live learning independently of recorded-course access.

## Models to implement

### CourseBatch

Fields:
- id
- courseId
- courseVersionId
- name
- code
- status
- startsAt
- endsAt
- timezone
- capacity
- enrollmentOpensAt
- enrollmentClosesAt
- createdAt
- updatedAt

Statuses:
- `DRAFT`
- `SCHEDULED`
- `ONGOING`
- `COMPLETED`
- `CANCELLED`
- `ARCHIVED`

Requirements:
- Every batch belongs to a course.
- Every batch references a curriculum version.
- Batch dates must be valid.
- Capacity must be positive when capacity is limited.
- A completed or cancelled batch must not accept new enrolments.

### BatchInstructor

Fields:
- batchId
- instructorId
- assignedAt
- role

Constraint:
- Unique `(batchId, instructorId)`.

### BatchEnrollment

Fields:
- id
- userId
- batchId
- status
- accessSource
- sourceOrderItemId
- sourceCourseEnrollmentId
- enrolledAt
- cancelledAt
- createdAt
- updatedAt

Statuses:
- `PENDING`
- `ACTIVE`
- `CANCELLED`
- `COMPLETED`
- `SUSPENDED`

Access sources:
- `PAID`
- `INCLUDED_WITH_COURSE`
- `ADMIN_GRANTED`

Constraints:
- Unique `(userId, batchId)`.
- Unique nullable source references where applicable.

### CourseBatchOffer

Fields:
- id
- courseId
- batchId
- offerType
- eligibilityStartsAt
- eligibilityEndsAt
- createdAt
- updatedAt

Offer types:
- `INCLUDED`
- `DISCOUNTED`

Only implement discount handling if it is needed by an actual supported checkout flow. Do not create a second pricing engine.

An included offer must identify the exact course and batch.

### LiveSession

Fields:
- id
- batchId
- title
- description
- startsAt
- endsAt
- timezone
- meetingProvider
- meetingReference
- status
- createdAt
- updatedAt

Do not store private meeting credentials in public responses.

### SessionAttendance

Fields:
- id
- liveSessionId
- userId
- status
- joinedAt
- leftAt
- attendanceMinutes
- recordedByUserId
- createdAt

Constraint:
- Unique `(liveSessionId, userId)`.

## Included-batch flow

Implement this exact flow:

1. Student owns an active `CourseEnrollment`.
2. System checks for a matching `CourseBatchOffer`.
3. System checks eligibility dates.
4. System checks batch status.
5. System checks enrollment window.
6. System checks available capacity.
7. Student requests registration.
8. System creates `BatchEnrollment`.
9. The new enrollment references the source `CourseEnrollment`.
10. Set access source to `INCLUDED_WITH_COURSE`.

Do not automatically register the student into all available batches.

## Paid-batch flow

1. Student selects a batch.
2. Backend verifies the batch is open for enrollment.
3. Backend checks capacity.
4. Checkout creates a `LIVE_BATCH` order item.
5. Payment is confirmed.
6. `BatchEnrollment` is created with `PAID`.
7. Duplicate webhook events cannot create duplicate registrations.

Use transactional seat allocation to prevent two concurrent purchases from exceeding capacity.

## Backend endpoints

Implement:
- List public batches.
- Get batch details.
- List batches for a course.
- Register for included batch.
- Create paid batch checkout.
- Get my batch enrollments.
- Get batch sessions.
- Record attendance through authorized instructor/admin actions.

Every private endpoint must resolve the authenticated user from the existing Clerk integration.

Never accept a user ID from the client as proof of ownership.

## Tests

1. Create batch.
2. Reject invalid dates.
3. Reject invalid capacity.
4. Assign multiple instructors.
5. Reject duplicate instructor assignment.
6. Register for an included batch.
7. Reject expired offer.
8. Reject unrelated course ownership.
9. Reject registration into a cancelled batch.
10. Reject registration after enrollment closes.
11. Enforce batch capacity.
12. Handle concurrent seat allocation.
13. Paid batch checkout.
14. Paid batch fulfilment.
15. Duplicate payment webhook.
16. Prevent duplicate student registration.
17. Attendance creation.
18. Attendance authorization.

## Acceptance criteria

- A course can have multiple batches.
- A batch has one course and one curriculum version.
- Recorded-course access does not imply automatic batch registration.
- Included and paid registrations work independently.
- Capacity is enforced transactionally.
- All existing recorded-course flows still work.

## Commit

`feat(lms): implement live batches and batch enrollment`

Create the P3 PR.

---

# 6. P4 — LEARNING PROGRESS AND CONTENT DELIVERY

**Branch:** `lms/p4-learning-progress-content`
**Objective:** Implement lesson-level progress, content assets, and attendance integration.

## Models

### LessonProgress

Fields:
- id
- userId
- lessonId
- status
- progressPercent
- lastPositionSeconds
- startedAt
- completedAt
- lastAccessedAt
- createdAt
- updatedAt

Statuses:
- `NOT_STARTED`
- `IN_PROGRESS`
- `COMPLETED`

Constraint:
- Unique `(userId, lessonId)`.

Progress must be between 0 and 100.

Last video position cannot be negative.

### LearningActivity

Fields:
- id
- userId
- courseId
- lessonId
- activityType
- metadata
- createdAt

Use this for meaningful activity history.

Do not store sensitive or unnecessary personal information in metadata.

### CourseProgress

Treat this as an optional cached aggregate.

The authoritative progress must remain `LessonProgress`.

Do not maintain two independently editable sources of progress truth.

## Lesson access rules

A student may access a lesson only if:

1. The course is published.
2. The curriculum version is available to the student.
3. The student has an active `CourseEnrollment`, or the lesson is an explicitly permitted public preview.
4. The lesson is published.
5. The lesson is not archived or retired.

A batch enrolment alone must not automatically grant recorded-course access unless the product explicitly defines that entitlement.

## Content assets

Use `LessonAsset` to store:
- Asset type.
- Object storage key.
- File name.
- MIME type.
- File size.
- Visibility.
- Created timestamp.

Actual file binaries must remain in object storage.

Do not store large files in PostgreSQL.

Validate:
- File size.
- MIME type.
- File ownership.
- Asset visibility.
- Signed download authorization.

## Video progress

Implement:
- Save video position.
- Resume playback.
- Update progress.
- Mark lesson completed.
- Avoid marking a lesson completed from an arbitrary client-supplied percentage without validation.

Use throttling or sensible write frequency to avoid excessive database writes.

## Batch learning

Batch students should have access to:
- Their own batch.
- Scheduled sessions.
- Attendance history.
- Course materials allowed for that batch.

## Tests

1. Create lesson progress.
2. Update lesson progress.
3. Enforce progress range.
4. Resume video position.
5. Complete lesson.
6. Reject progress updates for inaccessible lessons.
7. Reject progress for unpublished lessons.
8. Enforce course version access.
9. Enforce preview restrictions.
10. Prevent cross-user progress access.
11. Upload asset metadata.
12. Validate asset access.
13. Validate attendance visibility.
14. Confirm cached course progress matches lesson progress.

## Acceptance criteria

- Lesson progress is user-specific.
- Students cannot access other students' progress.
- Course version access is respected.
- Video resume works.
- Assets are authorization-protected.
- Existing course detail pages remain functional.

## Commit

`feat(lms): implement lesson progress and content delivery`

Create the P4 PR.

---

# 7. P5 — QUIZZES, QUESTIONS AND ASSIGNMENTS

**Branch:** `lms/p5-assessments`
**Objective:** Add a structured assessment system.

## Models

### Quiz

Fields:
- id
- courseVersionId
- lessonId
- title
- description
- passingScore
- timeLimitSeconds
- maxAttempts
- isPublished
- createdAt
- updatedAt

A quiz may be associated with a lesson.

### Question

Fields:
- id
- quizId
- questionText
- questionType
- points
- order
- explanation
- createdAt
- updatedAt

Support initially:
- Single-choice.
- Multiple-choice.
- True/false.

Do not implement complex question types unless the existing product requires them.

### Option

Fields:
- id
- questionId
- optionText
- order

Store answer correctness privately.

Never return correctness flags through student-facing question APIs.

### QuizAttempt

Fields:
- id
- quizId
- userId
- attemptNumber
- status
- score
- percentage
- passed
- startedAt
- submittedAt
- createdAt

### QuizAnswer

Fields:
- id
- attemptId
- questionId
- answerData
- pointsAwarded
- isCorrect
- createdAt

Ensure a student cannot submit multiple conflicting answers for the same question within one attempt.

### Assignment

Fields:
- id
- courseVersionId
- lessonId
- title
- instructions
- dueAt
- maxPoints
- isPublished
- createdAt
- updatedAt

### Submission

Fields:
- id
- assignmentId
- userId
- submissionText
- status
- submittedAt
- createdAt
- updatedAt

### SubmissionReview

Fields:
- id
- submissionId
- reviewerId
- score
- feedback
- reviewedAt

## Authorization

Students:
- Can view published assessments they are entitled to access.
- Can create their own attempts.
- Can view their own answers and results.
- Cannot view correct answers before permitted release.

Instructors:
- Can view submissions for courses/batches they are assigned to.
- Can review submissions.
- Cannot modify another instructor's records without permission.

## Grading

Implement deterministic server-side grading for objective questions.

Never trust a client-provided score.

Assignment grading must be performed by an authorized reviewer.

## Tests

1. Quiz creation.
2. Quiz publication.
3. Question creation.
4. Option creation.
5. Student quiz access.
6. Prevent unauthorized quiz access.
7. Create quiz attempt.
8. Enforce attempt limit.
9. Submit answers.
10. Calculate score server-side.
11. Enforce passing score.
12. Prevent answer-key leakage.
13. Assignment creation.
14. Submission creation.
15. Prevent cross-user submission access.
16. Instructor authorization.
17. Assignment grading.
18. Preserve historical results after course updates.

## Acceptance criteria

- Quiz attempts are stored.
- Objective grading works.
- Correct answers are protected.
- Assignment submissions are stored.
- Instructor authorization works.
- Historical results survive curriculum changes.

## Commit

`feat(lms): implement quizzes and assignments`

Create the P5 PR.

---

# 8. P6 — CERTIFICATES AND VERIFICATION

**Branch:** `lms/p6-certification`
**Objective:** Implement certificate issuance, verification, and revocation.

## Models

### CertificateTemplate

Fields:
- id
- name
- designConfiguration
- isActive
- createdAt
- updatedAt

Do not store rendered certificate binaries in the database.

### Certificate

Fields:
- id
- certificateNumber
- verificationId
- userId
- courseId
- courseVersionId
- courseEnrollmentId
- batchEnrollmentId
- templateId
- issuedAt
- revokedAt
- revocationReason
- createdAt

Constraints:
- Unique certificate number.
- Unique verification ID.
- A certificate must reference the relevant learning entitlement.
- Prevent duplicate issuance for the same completion event unless explicitly allowed.

## Eligibility rules

Do not issue certificates simply because someone purchased a course.

Define completion eligibility through server-side rules.

Examples:
- Required lessons completed.
- Required quiz passed.
- Required assignment completed.
- Minimum attendance met for batch certificates.

Use configurable rules where practical.

Do not create a complicated workflow engine.

## Certificate verification

Implement a public verification endpoint.

It should reveal only:
- Certificate number.
- Student display name where permitted.
- Course name.
- Issue date.
- Current validity status.

Do not expose email addresses, user IDs, internal enrollment IDs, or private records.

## Revocation

Authorized administrators may revoke a certificate.

Revocation must:
- Preserve the original record.
- Record the date.
- Record the reason.
- Prevent the certificate from showing as valid.

Never delete certificates to revoke them.

## Tests

1. Create certificate template.
2. Issue eligible certificate.
3. Reject ineligible student.
4. Prevent duplicate issuance.
5. Verify valid certificate.
6. Verify invalid certificate.
7. Verify revoked certificate.
8. Enforce administrator authorization.
9. Prevent private information leakage.
10. Preserve certificate after course archival.

## Acceptance criteria

- Eligible students receive certificates.
- Verification works.
- Revocation works.
- Certificate history is preserved.
- Public verification does not expose sensitive information.

## Commit

`feat(lms): implement certificate issuance and verification`

Create the P6 PR.

---

# 9. P7 — HARDENING, CLEANUP AND FINAL INTEGRATION

**Branch:** `lms/p7-hardening-cleanup`
**Objective:** Verify that all LMS domains work together and remove legacy compatibility code safely.

## Task 1: Inspect all legacy references

Search for:
- `courseIds`
- `Enrollment`
- Old payment fulfilment logic.
- Old course price handling.
- Old section relationships.
- Old lesson content fields.
- Old course seed deletion logic.

Do not delete a field simply because it appears unused in one file.

Verify the entire repository.

## Task 2: Remove legacy fields safely

Only after all application code and deployed compatibility requirements have been reviewed:

- Remove `Order.courseIds`.
- Remove old generic `Enrollment`.
- Remove obsolete direct `CourseSection.courseId` relationship.
- Remove obsolete lesson content fields only after all content has been migrated.
- Remove duplicate pricing fields when all readers and writers use the authoritative pricing model.

Use expand-and-contract migrations.

Do not combine all legacy removals into one unsafe migration.

## Task 3: Fix course seeding

Modify `server/prisma/seeds/courses.ts`.

The existing seed script performs destructive deletion and section recreation.

Replace this behaviour with safe deterministic upserts.

Requirements:
- Do not delete courses missing from the seed list.
- Do not delete sections belonging to existing courses.
- Do not delete lessons with historical progress.
- Do not recreate existing lesson IDs unnecessarily.
- Preserve manually created production content.
- Keep seeds explicitly development-oriented.

## Task 4: Verify authorization

Review every private LMS endpoint.

Verify:
- Student ownership.
- Instructor assignment.
- Administrator access.
- Batch access.
- Course entitlement.
- Curriculum version entitlement.
- Payment fulfilment.
- Certificate verification.

All private endpoints must fail closed.

## Task 5: Verify database integrity

Check:
- Foreign keys.
- Unique constraints.
- Check constraints.
- Indexes.
- Referential actions.
- Transaction boundaries.
- Idempotency.
- Migration backfills.

Do not use cascading deletion for historical commercial or educational records.

## Task 6: Run complete test suite

Run:
- All server tests.
- All client tests.
- Typecheck.
- Lint.
- Build.
- Deployment checks.
- Migration validation.
- Integration tests.

## Task 7: Review migration sequence

Confirm:
- Every migration is ordered correctly.
- Backfills preserve existing data.
- No migration depends on production-only data.
- No migration uses destructive resets.
- Generated Prisma client is up to date.
- Migration instructions are documented.

## Task 8: Update documentation

Update:
- `server/README.md`
- API documentation.
- Database architecture documentation.
- Migration policy.
- Course and batch access documentation.
- Payment fulfilment documentation.

Create:

`implmentation/LMS_DATABASE_ARCHITECTURE.md`

Document all final models and relationships.

## Acceptance criteria

- All phases are integrated.
- Legacy data is preserved.
- No obsolete code remains unintentionally.
- All tests pass.
- No known authorization bypass exists.
- All migrations validate.
- Documentation matches the implementation.

## Commit

`refactor(lms): complete LMS integration and hardening`

Create the P7 PR.

---

# 10. DATABASE MIGRATION RULES

These rules apply to every phase.

## 10.1 Expand-and-contract

Never remove an existing column in the same step in which the application stops using it.

Use this sequence:

1. Add the new table or column.
2. Deploy compatible code.
3. Backfill existing records.
4. Verify data.
5. Switch reads to the new model.
6. Switch writes to the new model.
7. Confirm old references are no longer used.
8. Remove the old structure in a later migration.

## 10.2 Migration requirements

Every migration must:
- Have a descriptive name.
- Be reviewed before use.
- Preserve existing records.
- Avoid unbounded destructive operations.
- Use safe defaults where appropriate.
- Include backfill logic when necessary.
- Be validated against a disposable local/test database.

Never run `prisma migrate reset` against a database containing user data.

Never use `prisma db push` as a substitute for a migration.

## 10.3 Data verification

For every backfill, record:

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

If a migration cannot preserve a record, do not silently discard it.

## 10.4 Production restriction

The coding agent may:
- Create migrations.
- Generate Prisma clients.
- Run migrations against local disposable databases.
- Run migration tests.
- Document deployment commands.

The coding agent must not:
- Connect to production databases.
- Run production migrations.
- Delete production data.
- Reset a production database.

Production deployment remains a separately controlled operation.

---

# 11. TESTING RULES

Tests are mandatory, not optional.

For every feature:

1. Write the test.
2. Run the test.
3. Confirm it fails for the expected reason.
4. Implement the feature.
5. Run the test again.
6. Confirm it passes.
7. Run related regression tests.
8. Run typecheck and lint.

Never weaken assertions simply to make tests pass.

Never delete an existing test because the implementation is difficult.

Use the existing Vitest and Prisma mock patterns.

Prefer integration tests against a disposable PostgreSQL database for:
- Foreign keys.
- Unique constraints.
- Check constraints.
- Transactional behaviour.
- Concurrent batch capacity.
- Migration backfills.

Mock-only tests are not sufficient to prove database integrity.

---

# 12. REQUIRED FINAL REPORT FOR EVERY PHASE

Every PR description must contain:

## Summary
What was implemented.

## Database changes
Models, fields, constraints, indexes, and migrations.

## Data preservation
What existing records were migrated and how they were verified.

## Tests
List each test command and its actual result.

## Security
Authorization, access-control, and privacy checks.

## Compatibility
Which existing routes and frontend flows were preserved.

## Migration instructions
Exact commands for local validation and future deployment.

## Rollback
How to revert application changes and what data considerations apply.

## Known limitations
Anything incomplete or intentionally deferred.

## Git details
- Branch name.
- Commit SHA.
- Pull request number.
- Pull request URL.
- Base branch.

Never report a successful command that was not actually executed.

---

# 13. FINAL COMPLETION CHECKLIST

The entire project is complete only when every item below is satisfied.

### Catalogue
- [ ] Versioned courses.
- [ ] Versioned sections and lessons.
- [ ] Multiple instructors.
- [ ] Categories and tags.
- [ ] Course prerequisites.
- [ ] Course pricing.

### Recorded learning
- [ ] Recorded-course purchases.
- [ ] Course entitlements.
- [ ] Time-limited access.
- [ ] Lifetime access.
- [ ] Lesson progress.
- [ ] Video resume.
- [ ] Content asset authorization.

### Live learning
- [ ] Multiple batches per course.
- [ ] Multiple instructors per batch.
- [ ] Batch scheduling.
- [ ] Batch capacity.
- [ ] Paid batch registration.
- [ ] Included batch eligibility.
- [ ] Live sessions.
- [ ] Attendance tracking.

### Commerce
- [ ] Relational order items.
- [ ] Payment attempts.
- [ ] Payment webhook idempotency.
- [ ] Refund records.
- [ ] Recorded-course fulfilment.
- [ ] Batch fulfilment.
- [ ] Purchase snapshots.

### Assessments
- [ ] Quizzes.
- [ ] Questions and options.
- [ ] Quiz attempts.
- [ ] Server-side grading.
- [ ] Assignments.
- [ ] Submissions.
- [ ] Instructor reviews.

### Certificates
- [ ] Certificate templates.
- [ ] Eligibility.
- [ ] Issuance.
- [ ] Verification.
- [ ] Revocation.

### Engineering
- [ ] All migrations validated.
- [ ] All backfills verified.
- [ ] All tests pass.
- [ ] Typecheck passes.
- [ ] Lint passes.
- [ ] Build passes.
- [ ] Existing functionality preserved.
- [ ] Documentation updated.
- [ ] Every phase has a commit and PR.

---

# 14. MOST IMPORTANT INSTRUCTION

Do not attempt to implement the entire LMS in one operation.

Execute P0, then P1, then P2, and continue sequentially through P7.

After each phase:
1. Verify the implementation.
2. Commit the changes.
3. Push the branch.
4. Create the pull request.
5. Record the result.
6. Move to the next phase without waiting for user input.

The architecture is already decided.

Your responsibility is to implement it carefully, preserve existing data, maintain compatibility, and provide verifiable results.

**Do not stop after writing a plan. Do not ask for phase-by-phase approval. Execute the complete sequence.**





