-- P7 cleanup: remove LMS-only tables while restoring the pre-LMS application
-- shape. Preserve the legacy rows represented by the expanded LMS schema.

-- Restore legacy course fields from their LMS mirrors before those mirrors go.
ALTER TABLE "Course"
  ADD COLUMN "price" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "isFree" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "isPublished" BOOLEAN NOT NULL DEFAULT false;
UPDATE "Course" c
SET "price" = COALESCE((
      SELECT p."amountMinor"
      FROM "CoursePrice" p
      WHERE p."courseId" = c."id" AND p."isActive"
      ORDER BY p."effectiveFrom" DESC, p."createdAt" DESC
      LIMIT 1
    ), c."price"),
    "isFree" = COALESCE((
      SELECT p."amountMinor" = 0
      FROM "CoursePrice" p
      WHERE p."courseId" = c."id" AND p."isActive"
      ORDER BY p."effectiveFrom" DESC, p."createdAt" DESC
      LIMIT 1
    ), c."isFree"),
    "isPublished" = (c."status" = 'PUBLISHED'),
    "shortDescription" = COALESCE(c."description", c."shortDescription")
;

-- Restore the legacy course link from the version that owns each section.
ALTER TABLE "CourseSection" ADD COLUMN "courseId" TEXT;
UPDATE "CourseSection" s
SET "courseId" = v."courseId"
FROM "CourseVersion" v
WHERE v."id" = s."courseVersionId";
ALTER TABLE "CourseSection" ALTER COLUMN "courseId" SET NOT NULL;

-- Restore inline lesson content from the typed LMS content tables.
ALTER TABLE "Lesson"
  ADD COLUMN "isPublished" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "content" TEXT,
  ADD COLUMN "videoUrl" TEXT;
UPDATE "Lesson" l
SET "isPublished" = (l."status" = 'PUBLISHED'),
    "content" = (SELECT a."body" FROM "ArticleContent" a WHERE a."lessonId" = l."id"),
    "videoUrl" = (SELECT v."url" FROM "VideoContent" v WHERE v."lessonId" = l."id");

-- Restore the legacy course id list from recorded-course order items.
ALTER TABLE "Order" ADD COLUMN "courseIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
UPDATE "Order" o
SET "courseIds" = items."courseIds"
FROM (
  SELECT "orderId", array_agg("courseId" ORDER BY "createdAt", "id") AS "courseIds"
  FROM "OrderItem"
  WHERE "itemType" = 'RECORDED_COURSE' AND "courseId" IS NOT NULL
  GROUP BY "orderId"
) items
WHERE items."orderId" = o."id";

-- Recreate the legacy enrollment rows from the authoritative LMS rows.
CREATE TABLE "Enrollment" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "courseId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Enrollment_pkey" PRIMARY KEY ("id")
);
INSERT INTO "Enrollment" ("id", "userId", "courseId", "createdAt")
SELECT "id", "userId", "courseId", "startsAt" FROM "CourseEnrollment";

-- Remove the LMS-only tables. Core content and commerce tables stay in place.
DROP TABLE IF EXISTS
  "Certificate",
  "CertificateTemplate",
  "SubmissionReview",
  "Submission",
  "QuizAnswer",
  "QuizAttempt",
  "QuizOption",
  "Question",
  "Quiz",
  "Assignment",
  "SessionAttendance",
  "LearningActivity",
  "LessonProgress",
  "LiveSession",
  "CourseBatchOffer",
  "BatchEnrollment",
  "BatchInstructor",
  "CourseBatch",
  "CourseEnrollment",
  "PaymentWebhookEvent",
  "Refund",
  "Payment",
  "OrderItem",
  "LessonAsset",
  "ArticleContent",
  "VideoContent",
  "CoursePrice",
  "CoursePrerequisite",
  "CourseTagAssignment",
  "CourseTag",
  "CourseCategory",
  "CourseInstructor",
  "CourseVersion"
CASCADE;

-- Remove only the LMS columns after their legacy equivalents are restored.
ALTER TABLE "Course" DROP COLUMN "description";
ALTER TABLE "Course" DROP COLUMN "status";
ALTER TABLE "Course" DROP COLUMN "archivedAt";
ALTER TABLE "Course" DROP COLUMN "categoryId";
ALTER TABLE "CourseSection" DROP COLUMN "courseVersionId";
ALTER TABLE "Lesson" DROP COLUMN "status";
ALTER TABLE "Lesson" DROP COLUMN "archivedAt";

-- Restore baseline indexes and foreign keys removed by the P7 contracts.
CREATE INDEX "Course_isPublished_createdAt_id_idx" ON "Course"("isPublished", "createdAt", "id");
CREATE INDEX "CourseSection_courseId_order_idx" ON "CourseSection"("courseId", "order");
CREATE UNIQUE INDEX "Enrollment_userId_courseId_key" ON "Enrollment"("userId", "courseId");
CREATE INDEX "Enrollment_userId_idx" ON "Enrollment"("userId");
CREATE INDEX "Enrollment_courseId_idx" ON "Enrollment"("courseId");
ALTER TABLE "CourseSection" ADD CONSTRAINT "CourseSection_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Enrollment" ADD CONSTRAINT "Enrollment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Enrollment" ADD CONSTRAINT "Enrollment_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DROP TYPE IF EXISTS
  "CourseStatus",
  "CourseVersionStatus",
  "LessonStatus",
  "OrderItemType",
  "PaymentStatus",
  "RefundStatus",
  "CourseEnrollmentStatus",
  "BatchStatus",
  "BatchEnrollmentStatus",
  "BatchAccessSource",
  "BatchOfferType",
  "LiveSessionStatus",
  "LessonProgressStatus",
  "QuestionType",
  "QuizAttemptStatus",
  "SubmissionStatus"
CASCADE;
