import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { describe, expect, it } from "vitest"

const schema = readFileSync(new URL("../../prisma/schema.prisma", import.meta.url), "utf8")
const migration = readFileSync(
  new URL("../../prisma/migrations/20270101000000_add_relational_course_purchases/migration.sql", import.meta.url),
  "utf8",
)

describe("relational course purchase schema", () => {
  it("bootstraps the empty baseline tables before applying course commerce", async () => {
    const db = new PGlite()
    try {
      await db.exec(`
        CREATE TABLE "User" ("id" TEXT PRIMARY KEY);
        CREATE TABLE "Tutor" ("id" TEXT PRIMARY KEY);
      `)
      await db.exec(migration)

      const tables = await db.query<{ table_name: string }>(`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public'
      `)
      const tableNames = new Set(tables.rows.map(({ table_name }) => table_name))
      for (const tableName of [
        "Note",
        "Model3D",
        "Course",
        "CourseSection",
        "Lesson",
        "Order",
        "Enrollment",
        "OrderItem",
        "Payment",
        "Refund",
        "PaymentWebhookEvent",
        "CourseEnrollment",
      ]) {
        expect(tableNames.has(tableName), `${tableName} should exist`).toBe(true)
      }
    } finally {
      await db.close()
    }
  }, 30_000)

  it("recovers when a failed first attempt left the initial order-item DDL behind", async () => {
    const db = new PGlite()
    try {
      await db.exec(`
        CREATE TABLE "User" ("id" TEXT PRIMARY KEY);
        CREATE TABLE "Tutor" ("id" TEXT PRIMARY KEY);
        CREATE TYPE "OrderItemType" AS ENUM ('RECORDED_COURSE', 'LIVE_BATCH');
        CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'PAID', 'FAILED', 'REFUNDED');
        CREATE TYPE "RefundStatus" AS ENUM ('PENDING', 'PROCESSED', 'FAILED');
        CREATE TYPE "CourseEnrollmentStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'EXPIRED', 'REVOKED');
        CREATE TABLE "OrderItem" (
          "id" TEXT NOT NULL PRIMARY KEY,
          "orderId" TEXT NOT NULL,
          "itemType" "OrderItemType" NOT NULL,
          "courseId" TEXT,
          "batchId" TEXT,
          "productTitleSnapshot" TEXT NOT NULL,
          "unitPriceMinor" INTEGER NOT NULL,
          "currency" TEXT NOT NULL DEFAULT 'INR',
          "quantity" INTEGER NOT NULL DEFAULT 1,
          "lineTotalMinor" INTEGER NOT NULL,
          "snapshotIsInferred" BOOLEAN NOT NULL DEFAULT false,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX "OrderItem_orderId_idx" ON "OrderItem"("orderId");
        CREATE INDEX "OrderItem_courseId_idx" ON "OrderItem"("courseId");
      `)
      await db.exec(migration)

      const foreignKeys = await db.query<{ count: number }>(`
        SELECT COUNT(*)::int AS count
        FROM pg_constraint
        WHERE conrelid = '"OrderItem"'::regclass AND contype = 'f'
      `)
      expect(foreignKeys.rows[0]?.count ?? 0).toBe(2)
    } finally {
      await db.close()
    }
  })

  it("keeps purchases on the user's order and preserves legacy order and enrollment records", async () => {
    expect(schema).toMatch(/model OrderItem\s*\{[\s\S]*?orderId\s+String[\s\S]*?courseId\s+String\?/)
    expect(schema).toMatch(/model CourseEnrollment\s*\{[\s\S]*?userId\s+String[\s\S]*?courseId\s+String[\s\S]*?sourceOrderItemId\s+String\?\s+@unique/)

    const db = new PGlite()
    try {
      await db.exec(`
        CREATE TYPE "OrderStatus" AS ENUM ('PENDING', 'PAID', 'FAILED', 'REFUNDED');
        CREATE TABLE "User" ("id" TEXT PRIMARY KEY);
        CREATE TABLE "Course" (
          "id" TEXT PRIMARY KEY, "title" TEXT NOT NULL, "slug" TEXT NOT NULL,
          "price" INTEGER NOT NULL DEFAULT 0, "isPublished" BOOLEAN NOT NULL DEFAULT false,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE "Order" (
          "id" TEXT PRIMARY KEY, "userId" TEXT, "userEmail" TEXT, "userName" TEXT,
          "amount" INTEGER NOT NULL, "currency" TEXT NOT NULL, "status" "OrderStatus" NOT NULL,
          "razorpayOrderId" TEXT NOT NULL, "razorpayPaymentId" TEXT, "razorpaySignature" TEXT,
          "courseIds" TEXT[] NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL, "updatedAt" TIMESTAMP(3) NOT NULL
        );
        CREATE TABLE "Enrollment" (
          "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "courseId" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL
        );
        INSERT INTO "User" VALUES ('user-1');
        INSERT INTO "Course" ("id", "title", "slug", "price")
        VALUES ('course-1', 'Orthopedics Masterclass', 'orthopedics-masterclass', 199900);
        INSERT INTO "Order" VALUES ('order-1', 'user-1', NULL, NULL, 199900, 'INR', 'PAID', 'razorpay-order-1', NULL, NULL, ARRAY['course-1'], NOW(), NOW());
        INSERT INTO "Enrollment" VALUES ('enrollment-1', 'user-1', 'course-1', NOW());
      `)
      await db.exec(migration)

      const items = await db.query(`SELECT "orderId", "courseId", "productTitleSnapshot", "snapshotIsInferred" FROM "OrderItem"`)
      expect(items.rows).toEqual([{
        orderId: "order-1",
        courseId: "course-1",
        productTitleSnapshot: "Orthopedics Masterclass",
        snapshotIsInferred: true,
      }])
      const enrollments = await db.query(`SELECT "id", "userId", "courseId" FROM "CourseEnrollment"`)
      expect(enrollments.rows).toEqual([{ id: "enrollment-1", userId: "user-1", courseId: "course-1" }])
    } finally {
      await db.close()
    }
  })
})
