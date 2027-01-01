import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const schema = readFileSync(new URL("../../prisma/schema.prisma", import.meta.url), "utf8")

describe("course and webinar purchase schema", () => {
  it("stores course and webinar orders against the signed-in user's account", () => {
    expect(schema).toMatch(/model User\s*\{[\s\S]*?orders\s+Order\[\]/)
    expect(schema).toMatch(/model Order\s*\{[\s\S]*?userId\s+String\?[\s\S]*?items\s+OrderItem\[\]/)
    expect(schema).toMatch(/enum OrderItemType\s*\{[\s\S]*?RECORDED_COURSE[\s\S]*?WEBINAR/)
    expect(schema).toMatch(/model OrderItem\s*\{[\s\S]*?webinarId\s+String\?/)
    expect(schema).toMatch(/model CourseEnrollment\s*\{[\s\S]*?sourceOrderItemId\s+String\?\s+@unique/)
    expect(schema).toMatch(/model WebinarRegistration\s*\{[\s\S]*?userId\s+String[\s\S]*?webinarId\s+String[\s\S]*?sourceOrderItemId\s+String\?\s+@unique/)
  })
})
