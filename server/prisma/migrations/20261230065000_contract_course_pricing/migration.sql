-- LMS P7 contract: drop Course.price / Course.isFree mirrors
-- (active CoursePrice rows have been authoritative since P1/P2).
-- Guard: every course must have an active price row.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Course" c
    WHERE NOT EXISTS (SELECT 1 FROM "CoursePrice" p WHERE p."courseId" = c."id" AND p."isActive")
  ) THEN
    RAISE EXCEPTION 'Courses without an active CoursePrice row exist; refusing to drop price mirrors';
  END IF;
END $$;
ALTER TABLE "Course" DROP COLUMN "price";
ALTER TABLE "Course" DROP COLUMN "isFree";
