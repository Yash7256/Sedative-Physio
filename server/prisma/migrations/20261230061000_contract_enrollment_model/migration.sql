-- LMS P7 contract: drop the legacy generic Enrollment table
-- (CourseEnrollment has been authoritative since P2).
-- Guard: every legacy enrollment must have a CourseEnrollment counterpart.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Enrollment" e
    WHERE NOT EXISTS (
      SELECT 1 FROM "CourseEnrollment" ce
      WHERE ce."userId" = e."userId" AND ce."courseId" = e."courseId"
    )
  ) THEN
    RAISE EXCEPTION 'Legacy Enrollment rows without CourseEnrollment counterparts exist; refusing to drop Enrollment';
  END IF;
END $$;
DROP TABLE "Enrollment";
