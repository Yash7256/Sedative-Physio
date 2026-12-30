-- LMS P7 contract: drop CourseSection.courseId (sections belong to a
-- CourseVersion since P1; the course is reachable via the version).
-- Guard: every section must be linked to a version.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "CourseSection" WHERE "courseVersionId" IS NULL) THEN
    RAISE EXCEPTION 'CourseSection rows without courseVersionId exist; refusing to drop courseId';
  END IF;
END $$;
ALTER TABLE "CourseSection" DROP CONSTRAINT "CourseSection_courseId_fkey";
DROP INDEX "CourseSection_courseId_order_idx";
ALTER TABLE "CourseSection" DROP COLUMN "courseId";
