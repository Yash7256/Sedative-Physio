-- LMS P7 contract: lesson mirrors/content columns.
-- First migrate legacy inline content into the typed content tables,
-- verify the status mirror, then drop Lesson.isPublished/content/videoUrl.
INSERT INTO "VideoContent" ("id", "lessonId", "url", "durationSeconds")
SELECT md5(l."id" || ':' || (random()::text)) || md5(random()::text), l."id", l."videoUrl", l."duration"
FROM "Lesson" l
WHERE l."type" = 'VIDEO' AND l."videoUrl" IS NOT NULL
ON CONFLICT ("lessonId") DO NOTHING;

INSERT INTO "ArticleContent" ("id", "lessonId", "body")
SELECT md5(l."id" || ':' || (random()::text)) || md5(random()::text), l."id", l."content"
FROM "Lesson" l
WHERE l."type" = 'ARTICLE' AND l."content" IS NOT NULL
ON CONFLICT ("lessonId") DO NOTHING;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Lesson"
    WHERE ("isPublished" AND "status" = 'DRAFT')
       OR (NOT "isPublished" AND "status" = 'PUBLISHED')
  ) THEN
    RAISE EXCEPTION 'Lesson.isPublished and Lesson.status disagree; refusing to drop isPublished';
  END IF;
END $$;

ALTER TABLE "Lesson" DROP COLUMN "isPublished";
ALTER TABLE "Lesson" DROP COLUMN "content";
ALTER TABLE "Lesson" DROP COLUMN "videoUrl";
