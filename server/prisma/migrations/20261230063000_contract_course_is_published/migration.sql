-- LMS P7 contract: drop Course.isPublished (Course.status is authoritative since P1).
-- Guard: the P1 backfill mirror must be exact.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Course"
    WHERE ("isPublished" AND "status" <> 'PUBLISHED')
       OR (NOT "isPublished" AND "status" = 'PUBLISHED')
  ) THEN
    RAISE EXCEPTION 'Course.isPublished and Course.status disagree; refusing to drop isPublished';
  END IF;
END $$;
DROP INDEX "Course_isPublished_createdAt_id_idx";
ALTER TABLE "Course" DROP COLUMN "isPublished";
