CREATE TYPE "WebinarStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'COMPLETED', 'CANCELLED', 'ARCHIVED');
CREATE TYPE "WebinarRegistrationStatus" AS ENUM ('PENDING', 'REGISTERED', 'CANCELLED', 'ATTENDED', 'NO_SHOW');

CREATE TABLE "Webinar" (
  "id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "description" TEXT,
  "thumbnail" TEXT,
  "status" "WebinarStatus" NOT NULL DEFAULT 'DRAFT',
  "startsAt" TIMESTAMP(3) NOT NULL,
  "durationMinutes" INTEGER NOT NULL,
  "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  "capacity" INTEGER,
  "priceMinor" INTEGER NOT NULL DEFAULT 0,
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "language" TEXT NOT NULL DEFAULT 'English',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Webinar_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Webinar_durationMinutes_check" CHECK ("durationMinutes" > 0),
  CONSTRAINT "Webinar_capacity_check" CHECK ("capacity" IS NULL OR "capacity" > 0),
  CONSTRAINT "Webinar_priceMinor_check" CHECK ("priceMinor" >= 0)
);
CREATE UNIQUE INDEX "Webinar_slug_key" ON "Webinar"("slug");
CREATE INDEX "Webinar_status_startsAt_idx" ON "Webinar"("status", "startsAt");

ALTER TABLE "OrderItem" ADD COLUMN "webinarId" TEXT;
ALTER TABLE "OrderItem" DROP CONSTRAINT "OrderItem_type_shape";
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_type_shape" CHECK (
  ("itemType" = 'RECORDED_COURSE' AND "courseId" IS NOT NULL AND "batchId" IS NULL AND "webinarId" IS NULL)
  OR ("itemType" = 'LIVE_BATCH' AND "courseId" IS NULL AND "batchId" IS NOT NULL AND "webinarId" IS NULL)
  OR ("itemType" = 'WEBINAR' AND "courseId" IS NULL AND "batchId" IS NULL AND "webinarId" IS NOT NULL)
);
CREATE INDEX "OrderItem_webinarId_idx" ON "OrderItem"("webinarId");
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_webinarId_fkey"
  FOREIGN KEY ("webinarId") REFERENCES "Webinar"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "WebinarRegistration" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "webinarId" TEXT NOT NULL,
  "status" "WebinarRegistrationStatus" NOT NULL DEFAULT 'PENDING',
  "sourceOrderItemId" TEXT,
  "registeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "cancelledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WebinarRegistration_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WebinarRegistration_sourceOrderItemId_key" ON "WebinarRegistration"("sourceOrderItemId");
CREATE UNIQUE INDEX "WebinarRegistration_userId_webinarId_key" ON "WebinarRegistration"("userId", "webinarId");
CREATE INDEX "WebinarRegistration_webinarId_status_idx" ON "WebinarRegistration"("webinarId", "status");
CREATE INDEX "WebinarRegistration_userId_idx" ON "WebinarRegistration"("userId");

ALTER TABLE "WebinarRegistration" ADD CONSTRAINT "WebinarRegistration_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WebinarRegistration" ADD CONSTRAINT "WebinarRegistration_webinarId_fkey"
  FOREIGN KEY ("webinarId") REFERENCES "Webinar"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WebinarRegistration" ADD CONSTRAINT "WebinarRegistration_sourceOrderItemId_fkey"
  FOREIGN KEY ("sourceOrderItemId") REFERENCES "OrderItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
