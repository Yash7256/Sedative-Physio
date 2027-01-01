import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const schema = readFileSync(new URL("../../prisma/schema.prisma", import.meta.url), "utf8")

describe("webinar purchase schema", () => {
  it("stores webinar catalog, user registration, and the order item link", () => {
    expect(schema).toMatch(/enum OrderItemType\s*\{[\s\S]*?RECORDED_COURSE[\s\S]*?WEBINAR/)
    expect(schema).toMatch(/model Webinar\s*\{[\s\S]*?title\s+String[\s\S]*?startsAt\s+DateTime[\s\S]*?priceMinor\s+Int/)
    expect(schema).toMatch(/model OrderItem\s*\{[\s\S]*?webinarId\s+String\?/)
    expect(schema).toMatch(/model User\s*\{[\s\S]*?webinarRegistrations\s+WebinarRegistration\[\]/)
    expect(schema).toMatch(/model WebinarRegistration\s*\{[\s\S]*?userId\s+String[\s\S]*?webinarId\s+String[\s\S]*?sourceOrderItemId\s+String\?\s+@unique/)
  })
})
