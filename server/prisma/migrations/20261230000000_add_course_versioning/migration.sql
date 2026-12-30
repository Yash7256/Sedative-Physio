-- LMS P1: versioned course catalogue (expand phase).
-- Additive only: new tables/columns plus backfills. Existing course,
-- section and lesson identities, slugs and ordering are preserved.
-- Legacy mirrors (Course.isPublished, Course.price, Lesson.isPublished,
-- CourseSection.courseId) stay until the P7 contract phase.

-- Enums
CREATE TYPE "CourseStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');
CREATE TYPE "CourseVersionStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');
CREATE TYPE "LessonStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- Course: descriptive + lifecycle columns
ALTER TABLE "Course" ADD COLUMN "description" TEXT;
ALTER TABLE "Course" ADD COLUMN "status" "CourseStatus" NOT NULL DEFAULT 'DRAFT';
ALTER TABLE "Course" ADD COLUMN "archivedAt" TIMESTAMP(3);
ALTER TABLE "Course" ADD COLUMN "categoryId" TEXT;

-- CourseVersion
CREATE TABLE "CourseVersion" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "titleSnapshot" TEXT NOT NULL,
    "descriptionSnapshot" TEXT,
    "status" "CourseVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CourseVersion_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CourseVersion_courseId_versionNumber_key" ON "CourseVersion"("courseId", "versionNumber");
CREATE INDEX "CourseVersion_courseId_status_idx" ON "CourseVersion"("courseId", "status");
-- At most one published version per course (enforced at the database too;
-- the catalogue service also serializes publication transactionally).
CREATE UNIQUE INDEX "CourseVersion_one_published_per_course" ON "CourseVersion"("courseId") WHERE "status" = 'PUBLISHED';
ALTER TABLE "CourseVersion" ADD CONSTRAINT "CourseVersion_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CourseSection: optional version link (backfilled below; P7 makes it required)
ALTER TABLE "CourseSection" ADD COLUMN "courseVersionId" TEXT;
ALTER TABLE "CourseSection" ADD CONSTRAINT "CourseSection_courseVersionId_fkey" FOREIGN KEY ("courseVersionId") REFERENCES "CourseVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Lesson: lifecycle status mirrored from isPublished
ALTER TABLE "Lesson" ADD COLUMN "status" "LessonStatus" NOT NULL DEFAULT 'DRAFT';
ALTER TABLE "Lesson" ADD COLUMN "archivedAt" TIMESTAMP(3);

-- Catalogue support tables
CREATE TABLE "CourseCategory" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "parentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CourseCategory_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CourseCategory_slug_key" ON "CourseCategory"("slug");
ALTER TABLE "CourseCategory" ADD CONSTRAINT "CourseCategory_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "CourseCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Course" ADD CONSTRAINT "Course_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "CourseCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "CourseInstructor" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "instructorId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'INSTRUCTOR',
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CourseInstructor_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CourseInstructor_courseId_instructorId_key" ON "CourseInstructor"("courseId", "instructorId");
ALTER TABLE "CourseInstructor" ADD CONSTRAINT "CourseInstructor_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CourseInstructor" ADD CONSTRAINT "CourseInstructor_instructorId_fkey" FOREIGN KEY ("instructorId") REFERENCES "Tutor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "CourseTag" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    CONSTRAINT "CourseTag_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CourseTag_slug_key" ON "CourseTag"("slug");

CREATE TABLE "CourseTagAssignment" (
    "courseId" TEXT NOT NULL,
    "tagId" TEXT NOT NULL,
    CONSTRAINT "CourseTagAssignment_pkey" PRIMARY KEY ("courseId", "tagId")
);
ALTER TABLE "CourseTagAssignment" ADD CONSTRAINT "CourseTagAssignment_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CourseTagAssignment" ADD CONSTRAINT "CourseTagAssignment_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "CourseTag"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "CoursePrerequisite" (
    "courseId" TEXT NOT NULL,
    "prerequisiteCourseId" TEXT NOT NULL,
    CONSTRAINT "CoursePrerequisite_pkey" PRIMARY KEY ("courseId", "prerequisiteCourseId"),
    CONSTRAINT "CoursePrerequisite_no_self" CHECK ("courseId" <> "prerequisiteCourseId")
);
ALTER TABLE "CoursePrerequisite" ADD CONSTRAINT "CoursePrerequisite_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CoursePrerequisite" ADD CONSTRAINT "CoursePrerequisite_prerequisiteCourseId_fkey" FOREIGN KEY ("prerequisiteCourseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "CoursePrice" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CoursePrice_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CoursePrice_courseId_isActive_idx" ON "CoursePrice"("courseId", "isActive");
ALTER TABLE "CoursePrice" ADD CONSTRAINT "CoursePrice_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "VideoContent" (
    "id" TEXT NOT NULL,
    "lessonId" TEXT NOT NULL,
    "url" TEXT,
    "durationSeconds" INTEGER,
    CONSTRAINT "VideoContent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "VideoContent_lessonId_key" ON "VideoContent"("lessonId");
ALTER TABLE "VideoContent" ADD CONSTRAINT "VideoContent_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "Lesson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ArticleContent" (
    "id" TEXT NOT NULL,
    "lessonId" TEXT NOT NULL,
    "body" TEXT,
    CONSTRAINT "ArticleContent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ArticleContent_lessonId_key" ON "ArticleContent"("lessonId");
ALTER TABLE "ArticleContent" ADD CONSTRAINT "ArticleContent_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "Lesson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "LessonAsset" (
    "id" TEXT NOT NULL,
    "lessonId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "fileName" TEXT,
    "mimeType" TEXT,
    "sizeBytes" INTEGER,
    "visibility" TEXT NOT NULL DEFAULT 'PRIVATE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LessonAsset_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LessonAsset_lessonId_idx" ON "LessonAsset"("lessonId");
ALTER TABLE "LessonAsset" ADD CONSTRAINT "LessonAsset_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "Lesson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Ordering uniqueness (fails safely if legacy data already violates it;
-- migrate deploy aborts rather than silently dropping records).
CREATE UNIQUE INDEX "CourseSection_courseVersionId_order_key" ON "CourseSection"("courseVersionId", "order");
CREATE UNIQUE INDEX "Lesson_sectionId_order_key" ON "Lesson"("sectionId", "order");

-- ---- Backfills (idempotent; preserve all existing IDs) ----

-- Version 1 for every existing course; published iff the course is.
INSERT INTO "CourseVersion" ("id", "courseId", "versionNumber", "titleSnapshot", "descriptionSnapshot", "status", "publishedAt", "createdAt", "updatedAt")
SELECT
    md5("id" || ':' || (random()::text)) || md5(random()::text),
    "id", 1, "title", "shortDescription",
    CASE WHEN "isPublished" THEN 'PUBLISHED'::"CourseVersionStatus" ELSE 'DRAFT'::"CourseVersionStatus" END,
    CASE WHEN "isPublished" THEN "createdAt" ELSE NULL END,
    "createdAt", CURRENT_TIMESTAMP
FROM "Course" c
WHERE NOT EXISTS (SELECT 1 FROM "CourseVersion" v WHERE v."courseId" = c."id" AND v."versionNumber" = 1);

-- Link legacy sections to their course's version 1.
UPDATE "CourseSection" s
SET "courseVersionId" = v."id"
FROM "CourseVersion" v
WHERE v."courseId" = s."courseId" AND v."versionNumber" = 1 AND s."courseVersionId" IS NULL;

-- Mirror lifecycle status onto Course and Lesson.
UPDATE "Course" SET "status" = CASE WHEN "isPublished" THEN 'PUBLISHED'::"CourseStatus" ELSE 'DRAFT'::"CourseStatus" END;
UPDATE "Lesson" SET "status" = CASE WHEN "isPublished" THEN 'PUBLISHED'::"LessonStatus" ELSE 'DRAFT'::"LessonStatus" END;

-- Instructor links from the legacy single-tutor relation.
INSERT INTO "CourseInstructor" ("id", "courseId", "instructorId", "role", "assignedAt")
SELECT md5("id" || ':' || (random()::text)) || md5(random()::text), "id", "tutorId", 'INSTRUCTOR', CURRENT_TIMESTAMP
FROM "Course"
WHERE "tutorId" IS NOT NULL
ON CONFLICT ("courseId", "instructorId") DO NOTHING;

-- Initial prices from legacy integer-paise pricing.
INSERT INTO "CoursePrice" ("id", "courseId", "amountMinor", "currency", "isActive", "effectiveFrom", "createdAt")
SELECT md5("id" || ':' || (random()::text)) || md5(random()::text), "id", "price", 'INR', true, "createdAt", "createdAt"
FROM "Course" c
WHERE NOT EXISTS (SELECT 1 FROM "CoursePrice" p WHERE p."courseId" = c."id" AND p."isActive");
