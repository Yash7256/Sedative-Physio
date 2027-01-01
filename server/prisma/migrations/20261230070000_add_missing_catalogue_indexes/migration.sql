-- Corrective (remediation Phase 1): indexes declared in the Prisma schema
-- @@index([status, createdAt, id]) on Course and @@index([categoryId]) —
-- the P7 contract dropped the old isPublished index without creating its
-- replacement, and the P1 migration added categoryId without its index.
-- IF NOT EXISTS keeps this a no-op on databases provisioned via db push.
CREATE INDEX IF NOT EXISTS "Course_status_createdAt_id_idx" ON "Course"("status", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "Course_categoryId_idx" ON "Course"("categoryId");
