import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

import { describe, expect, it } from "vitest"

const schemaPath = fileURLToPath(new URL("../../prisma/schema.prisma", import.meta.url))

describe("database scope", () => {
  it("keeps only the requested application tables and Clerk webhook ledger", () => {
    const schema = readFileSync(schemaPath, "utf8")
    const modelNames = [...schema.matchAll(/^model\s+(\w+)\s*\{/gm)].map((match) => match[1])

    expect(modelNames.sort()).toEqual([
      "AuthAuditLog",
      "ClerkWebhookEvent",
      "Course",
      "CourseEnrollment",
      "CourseSection",
      "Enrollment",
      "LeaderboardProfile",
      "LeaderboardScore",
      "Lesson",
      "Model3D",
      "Note",
      "Order",
      "OrderItem",
      "Payment",
      "PaymentWebhookEvent",
      "Quiz",
      "QuizAttempt",
      "QuizOption",
      "QuizQuestion",
      "Refund",
      "Tutor",
      "User",
      "Webinar",
      "WebinarRegistration",
    ])
  })
})
