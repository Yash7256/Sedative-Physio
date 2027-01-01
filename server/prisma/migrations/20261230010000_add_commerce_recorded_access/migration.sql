-- LMS P2: relational commerce + recorded-course access (expand phase).
-- Additive only. Legacy Order.courseIds and Enrollment stay until P7.
-- Historical order items are inferred recorded-course purchases (the
-- legacy schema stored only course IDs); per-item historical prices were
-- not recorded, so snapshots fall back to the course's current price and
-- title and are thereby marked as inferred, never as original facts.

CREATE TYPE "OrderItemType" AS ENUM ('RECORDED_COURSE', 'LIVE_BATCH');
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'PAID', 'FAILED', 'REFUNDED');
CREATE TYPE "RefundStatus" AS ENUM ('PENDING', 'PROCESSED', 'FAILED');
CREATE TYPE "CourseEnrollmentStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'EXPIRED', 'REVOKED');

CREATE TABLE "OrderItem" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "itemType" "OrderItemType" NOT NULL,
    "courseId" TEXT,
    "batchId" TEXT,
    "productTitleSnapshot" TEXT NOT NULL,
    "unitPriceMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "lineTotalMinor" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OrderItem_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OrderItem_type_shape" CHECK (
        ("itemType" = 'RECORDED_COURSE' AND "courseId" IS NOT NULL AND "batchId" IS NULL)
        OR ("itemType" = 'LIVE_BATCH' AND "batchId" IS NOT NULL)
    )
);
CREATE INDEX "OrderItem_orderId_idx" ON "OrderItem"("orderId");
CREATE INDEX "OrderItem_courseId_idx" ON "OrderItem"("courseId");
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "Payment" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'RAZORPAY',
    "providerPaymentId" TEXT,
    "providerOrderId" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "paidAt" TIMESTAMP(3),
    "failureCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Payment_provider_providerPaymentId_key" ON "Payment"("provider", "providerPaymentId");
CREATE INDEX "Payment_orderId_idx" ON "Payment"("orderId");
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "Refund" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" "RefundStatus" NOT NULL DEFAULT 'PROCESSED',
    "providerRefundId" TEXT,
    "reason" TEXT,
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Refund_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Refund_providerRefundId_key" ON "Refund"("providerRefundId");
CREATE INDEX "Refund_paymentId_idx" ON "Refund"("paymentId");
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PaymentWebhookEvent" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'RAZORPAY',
    "providerEventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'processing',
    "errorName" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PaymentWebhookEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PaymentWebhookEvent_provider_providerEventId_key" ON "PaymentWebhookEvent"("provider", "providerEventId");
CREATE INDEX "PaymentWebhookEvent_status_receivedAt_idx" ON "PaymentWebhookEvent"("status", "receivedAt");

CREATE TABLE "CourseEnrollment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "courseVersionId" TEXT,
    "sourceOrderItemId" TEXT,
    "status" "CourseEnrollmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "grantedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CourseEnrollment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CourseEnrollment_userId_courseId_key" ON "CourseEnrollment"("userId", "courseId");
CREATE UNIQUE INDEX "CourseEnrollment_sourceOrderItemId_key" ON "CourseEnrollment"("sourceOrderItemId");
CREATE INDEX "CourseEnrollment_userId_idx" ON "CourseEnrollment"("userId");
CREATE INDEX "CourseEnrollment_courseId_idx" ON "CourseEnrollment"("courseId");
ALTER TABLE "CourseEnrollment" ADD CONSTRAINT "CourseEnrollment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CourseEnrollment" ADD CONSTRAINT "CourseEnrollment_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CourseEnrollment" ADD CONSTRAINT "CourseEnrollment_sourceOrderItemId_fkey" FOREIGN KEY ("sourceOrderItemId") REFERENCES "OrderItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---- Backfills (preserve IDs and timestamps) ----

-- One recorded-course OrderItem per legacy courseIds entry.
INSERT INTO "OrderItem" ("id", "orderId", "itemType", "courseId", "productTitleSnapshot", "unitPriceMinor", "currency", "quantity", "lineTotalMinor", "createdAt")
SELECT
    md5(o."id" || ':' || cid || ':' || (random()::text)) || md5(random()::text),
    o."id",
    'RECORDED_COURSE',
    cid,
    COALESCE(c."title", 'Course (unavailable)'),
    COALESCE(c."price", 0),
    o."currency",
    1,
    COALESCE(c."price", 0),
    o."createdAt"
FROM "Order" o
CROSS JOIN LATERAL unnest(o."courseIds") AS cid
LEFT JOIN "Course" c ON c."id" = cid
WHERE NOT EXISTS (
    SELECT 1 FROM "OrderItem" i WHERE i."orderId" = o."id" AND i."courseId" = cid
);

-- Copy legacy enrollments, preserving IDs; version = active published
-- version else version 1; sourceOrderItemId left NULL (historical item
-- linkage is not reliably reconstructable and is not fabricated).
INSERT INTO "CourseEnrollment" ("id", "userId", "courseId", "courseVersionId", "sourceOrderItemId", "status", "startsAt", "expiresAt", "grantedByUserId", "createdAt", "updatedAt")
SELECT
    e."id", e."userId", e."courseId",
    COALESCE(
        (SELECT v."id" FROM "CourseVersion" v WHERE v."courseId" = e."courseId" AND v."status" = 'PUBLISHED' ORDER BY v."versionNumber" DESC LIMIT 1),
        (SELECT v."id" FROM "CourseVersion" v WHERE v."courseId" = e."courseId" ORDER BY v."versionNumber" ASC LIMIT 1)
    ),
    NULL, 'ACTIVE', e."createdAt", NULL, NULL, e."createdAt", CURRENT_TIMESTAMP
FROM "Enrollment" e
WHERE NOT EXISTS (SELECT 1 FROM "CourseEnrollment" ce WHERE ce."id" = e."id");
