import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { describe, expect, it } from "vitest"

const schema = readFileSync(new URL("../../prisma/schema.prisma", import.meta.url), "utf8")
const migration = readFileSync(
  new URL("../../prisma/migrations/20270101000000_add_relational_course_purchases/migration.sql", import.meta.url),
  "utf8",
)

describe("relational course purchase schema", () => {
  it("keeps purchases on the user's order and preserves legacy order and enrollment records", async () => {
    expect(schema).toMatch(/model OrderItem\s*\{[\s\S]*?orderId\s+String[\s\S]*?courseId\s+String\?/)
    expect(schema).toMatch(/model CourseEnrollment\s*\{[\s\S]*?userId\s+String[\s\S]*?courseId\s+String[\s\S]*?sourceOrderItemId\s+String\?\s+@unique/)

    const db = new PGlite()
    try {
      await db.exec(`
        CREATE TYPE "OrderStatus" AS ENUM ('PENDING', 'PAID', 'FAILED', 'REFUNDED');
        CREATE TABLE "User" ("id" TEXT PRIMARY KEY);
        CREATE TABLE "Course" ("id" TEXT PRIMARY KEY, "title" TEXT NOT NULL, "price" INTEGER NOT NULL DEFAULT 0);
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
        INSERT INTO "Course" VALUES ('course-1', 'Orthopedics Masterclass', 199900);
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
