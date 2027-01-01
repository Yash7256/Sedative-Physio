import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { describe, expect, it } from "vitest"

const migrationDir = new URL("../../prisma/migrations/", import.meta.url)
const enumMigration = readFileSync(new URL("20270101010000_add_webinar_order_item_type/migration.sql", migrationDir), "utf8")
const webinarMigration = readFileSync(new URL("20270101020000_add_webinars_and_registrations/migration.sql", migrationDir), "utf8")

describe("webinar migrations", () => {
  it("adds user registrations and enforces one product reference per order item", async () => {
    const db = new PGlite()
    try {
      await db.exec(`
        CREATE TYPE "OrderItemType" AS ENUM ('RECORDED_COURSE', 'LIVE_BATCH');
        CREATE TABLE "User" ("id" TEXT PRIMARY KEY);
        CREATE TABLE "OrderItem" (
          "id" TEXT PRIMARY KEY,
          "orderId" TEXT NOT NULL,
          "itemType" "OrderItemType" NOT NULL,
          "courseId" TEXT,
          "batchId" TEXT,
          "snapshotIsInferred" BOOLEAN NOT NULL DEFAULT false,
          CONSTRAINT "OrderItem_type_shape" CHECK (
            ("itemType" = 'RECORDED_COURSE' AND "courseId" IS NOT NULL AND "batchId" IS NULL)
            OR ("itemType" = 'LIVE_BATCH' AND "courseId" IS NULL AND "batchId" IS NOT NULL)
          )
        );
      `)
      await db.exec(enumMigration)
      await db.exec(webinarMigration)

      await db.exec(`
        INSERT INTO "User" VALUES ('user-1');
        INSERT INTO "Webinar" ("id", "title", "slug", "startsAt", "durationMinutes", "updatedAt")
          VALUES ('webinar-1', 'Osteoporosis webinar', 'osteoporosis-webinar', NOW(), 120, NOW());
        INSERT INTO "OrderItem" ("id", "orderId", "itemType", "webinarId")
          VALUES ('item-1', 'order-1', 'WEBINAR', 'webinar-1');
        INSERT INTO "WebinarRegistration" ("id", "userId", "webinarId", "sourceOrderItemId", "updatedAt")
          VALUES ('registration-1', 'user-1', 'webinar-1', 'item-1', NOW());
      `)

      await expect(db.query(`
        INSERT INTO "OrderItem" ("id", "orderId", "itemType", "courseId", "webinarId")
        VALUES ('invalid-item', 'order-2', 'WEBINAR', 'course-1', 'webinar-1')
      `)).rejects.toThrow()

      const result = await db.query(`SELECT "userId", "webinarId" FROM "WebinarRegistration"`)
      expect(result.rows).toEqual([{ userId: "user-1", webinarId: "webinar-1" }])
    } finally {
      await db.close()
    }
  }, 30_000)
})
