-- Persistent ledger of Clerk webhook deliveries, keyed by Svix delivery id.
-- The unique constraint on "svixId" is the deduplication mechanism: the
-- webhook handler claims a delivery by inserting a "processing" row, so a
-- repeated delivery can never execute profile side effects twice.
-- No payload or PII is stored -- only the delivery id, event type, status,
-- and (on failure) the error name.
-- Safe to run against a populated database: additive only.
CREATE TABLE "ClerkWebhookEvent" (
    "id" TEXT NOT NULL,
    "svixId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'processing',
    "errorName" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ClerkWebhookEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ClerkWebhookEvent_svixId_key" ON "ClerkWebhookEvent"("svixId");
CREATE INDEX "ClerkWebhookEvent_status_receivedAt_idx" ON "ClerkWebhookEvent"("status", "receivedAt");
