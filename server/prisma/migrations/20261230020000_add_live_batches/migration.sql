-- LMS P3: live batches (expand phase). Additive only.
-- priceMinor on CourseBatch is the paid-batch checkout price in integer
-- minor units (the plan's field list does not name a price, but the paid
-- flow requires one; 0 means not sold directly).

CREATE TYPE "BatchStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'ONGOING', 'COMPLETED', 'CANCELLED', 'ARCHIVED');
CREATE TYPE "BatchEnrollmentStatus" AS ENUM ('PENDING', 'ACTIVE', 'CANCELLED', 'COMPLETED', 'SUSPENDED');
CREATE TYPE "BatchAccessSource" AS ENUM ('PAID', 'INCLUDED_WITH_COURSE', 'ADMIN_GRANTED');
CREATE TYPE "BatchOfferType" AS ENUM ('INCLUDED', 'DISCOUNTED');
CREATE TYPE "LiveSessionStatus" AS ENUM ('SCHEDULED', 'LIVE', 'COMPLETED', 'CANCELLED');

CREATE TABLE "CourseBatch" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "courseVersionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "status" "BatchStatus" NOT NULL DEFAULT 'DRAFT',
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "capacity" INTEGER,
    "priceMinor" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "enrollmentOpensAt" TIMESTAMP(3) NOT NULL,
    "enrollmentClosesAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CourseBatch_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CourseBatch_dates_valid" CHECK ("endsAt" > "startsAt"),
    CONSTRAINT "CourseBatch_window_valid" CHECK ("enrollmentClosesAt" >= "enrollmentOpensAt"),
    CONSTRAINT "CourseBatch_capacity_positive" CHECK ("capacity" IS NULL OR "capacity" > 0)
);
CREATE UNIQUE INDEX "CourseBatch_code_key" ON "CourseBatch"("code");
CREATE INDEX "CourseBatch_courseId_status_idx" ON "CourseBatch"("courseId", "status");
ALTER TABLE "CourseBatch" ADD CONSTRAINT "CourseBatch_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CourseBatch" ADD CONSTRAINT "CourseBatch_courseVersionId_fkey" FOREIGN KEY ("courseVersionId") REFERENCES "CourseVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "BatchInstructor" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "instructorId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'INSTRUCTOR',
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BatchInstructor_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BatchInstructor_batchId_instructorId_key" ON "BatchInstructor"("batchId", "instructorId");
ALTER TABLE "BatchInstructor" ADD CONSTRAINT "BatchInstructor_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "CourseBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BatchInstructor" ADD CONSTRAINT "BatchInstructor_instructorId_fkey" FOREIGN KEY ("instructorId") REFERENCES "Tutor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "CourseBatchOffer" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "offerType" "BatchOfferType" NOT NULL,
    "eligibilityStartsAt" TIMESTAMP(3),
    "eligibilityEndsAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CourseBatchOffer_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CourseBatchOffer_courseId_batchId_offerType_key" ON "CourseBatchOffer"("courseId", "batchId", "offerType");
CREATE INDEX "CourseBatchOffer_batchId_idx" ON "CourseBatchOffer"("batchId");
ALTER TABLE "CourseBatchOffer" ADD CONSTRAINT "CourseBatchOffer_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CourseBatchOffer" ADD CONSTRAINT "CourseBatchOffer_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "CourseBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "BatchEnrollment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "status" "BatchEnrollmentStatus" NOT NULL DEFAULT 'PENDING',
    "accessSource" "BatchAccessSource" NOT NULL,
    "sourceOrderItemId" TEXT,
    "sourceCourseEnrollmentId" TEXT,
    "enrolledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "BatchEnrollment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BatchEnrollment_userId_batchId_key" ON "BatchEnrollment"("userId", "batchId");
CREATE UNIQUE INDEX "BatchEnrollment_sourceOrderItemId_key" ON "BatchEnrollment"("sourceOrderItemId");
CREATE INDEX "BatchEnrollment_batchId_status_idx" ON "BatchEnrollment"("batchId", "status");
ALTER TABLE "BatchEnrollment" ADD CONSTRAINT "BatchEnrollment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BatchEnrollment" ADD CONSTRAINT "BatchEnrollment_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "CourseBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BatchEnrollment" ADD CONSTRAINT "BatchEnrollment_sourceOrderItemId_fkey" FOREIGN KEY ("sourceOrderItemId") REFERENCES "OrderItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BatchEnrollment" ADD CONSTRAINT "BatchEnrollment_sourceCourseEnrollmentId_fkey" FOREIGN KEY ("sourceCourseEnrollmentId") REFERENCES "CourseEnrollment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "LiveSession" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "meetingProvider" TEXT,
    "meetingReference" TEXT,
    "status" "LiveSessionStatus" NOT NULL DEFAULT 'SCHEDULED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LiveSession_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "LiveSession_dates_valid" CHECK ("endsAt" > "startsAt")
);
CREATE INDEX "LiveSession_batchId_startsAt_idx" ON "LiveSession"("batchId", "startsAt");
ALTER TABLE "LiveSession" ADD CONSTRAINT "LiveSession_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "CourseBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "SessionAttendance" (
    "id" TEXT NOT NULL,
    "liveSessionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PRESENT',
    "joinedAt" TIMESTAMP(3),
    "leftAt" TIMESTAMP(3),
    "attendanceMinutes" INTEGER,
    "recordedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SessionAttendance_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SessionAttendance_liveSessionId_userId_key" ON "SessionAttendance"("liveSessionId", "userId");
ALTER TABLE "SessionAttendance" ADD CONSTRAINT "SessionAttendance_liveSessionId_fkey" FOREIGN KEY ("liveSessionId") REFERENCES "LiveSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SessionAttendance" ADD CONSTRAINT "SessionAttendance_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- OrderItem.batchId becomes a real FK now that CourseBatch exists.
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "CourseBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
