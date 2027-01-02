import { randomUUID } from "node:crypto"

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { prisma } from "../../lib/prisma.js"
import { createPurchaseOrder } from "../service.js"

/**
 * Duplicate-purchase guard: one user must never be able to buy the same
 * course twice — neither after already owning it, nor by spinning up a
 * second unpaid order and paying both checkouts. Razorpay is mocked at the
 * SDK boundary; everything downstream (DB, guards) is real.
 */

const razorpayOrderCreate = vi.hoisted(() =>
  vi.fn(async () => ({ id: `order_rzp_${razorpayOrderCreate.mock.calls.length}` })),
)

vi.mock("razorpay", () => ({
  default: class {
    orders = { create: razorpayOrderCreate }
  },
}))

const previousKeyId = process.env.RAZORPAY_KEY_ID
const previousKeySecret = process.env.RAZORPAY_KEY_SECRET

beforeAll(() => {
  process.env.RAZORPAY_KEY_ID = "rzp_test_local"
  process.env.RAZORPAY_KEY_SECRET = "local_test_secret"
})

beforeEach(async () => {
  vi.clearAllMocks()
  razorpayOrderCreate.mockImplementation(async () => ({
    id: `order_rzp_${razorpayOrderCreate.mock.calls.length}`,
  }))
  await prisma.$executeRaw`
    TRUNCATE TABLE "Payment", "Refund", "OrderItem", "Order", "CourseEnrollment", "WebinarRegistration", "Course", "User" CASCADE
  `
})

async function makeUser() {
  const suffix = randomUUID()
  return prisma.user.create({
    data: { clerkUserId: `user_dup_${suffix}`, email: `dup-${suffix}@example.test` },
  })
}

async function makeCourse(overrides: { isFree?: boolean; price?: number } = {}) {
  const suffix = randomUUID()
  return prisma.course.create({
    data: {
      slug: `dup-course-${suffix}`,
      title: "Duplicate guard course",
      price: overrides.price ?? 499,
      isFree: overrides.isFree ?? false,
      isPublished: true,
    },
  })
}

describe("duplicate purchase guard", () => {
  it("rejects buying a paid course the user already owns, without creating a Razorpay order", async () => {
    const user = await makeUser()
    const course = await makeCourse()
    await prisma.courseEnrollment.create({
      data: { userId: user.id, courseId: course.id, status: "ACTIVE" },
    })

    await expect(createPurchaseOrder(user.clerkUserId!, "course", course.id)).rejects.toThrow(
      /already assigned/i,
    )
    expect(razorpayOrderCreate).not.toHaveBeenCalled()
    expect(await prisma.order.count({ where: { userId: user.id } })).toBe(0)
  })

  it("reuses the existing unpaid order instead of creating a second chargeable order", async () => {
    const user = await makeUser()
    const course = await makeCourse()

    const first = await createPurchaseOrder(user.clerkUserId!, "course", course.id)
    const second = await createPurchaseOrder(user.clerkUserId!, "course", course.id)

    expect(first.free).toBe(false)
    expect(second.free).toBe(false)
    if (!first.free && !second.free) {
      expect(second.orderId).toBe(first.orderId)
      expect(second.razorpayOrderId).toBe(first.razorpayOrderId)
    }
    expect(razorpayOrderCreate).toHaveBeenCalledTimes(1)
    expect(await prisma.order.count({ where: { userId: user.id } })).toBe(1)
  })

  it("rejects re-claiming a free course the user already owns", async () => {
    const user = await makeUser()
    const course = await makeCourse({ isFree: true, price: 0 })
    await prisma.courseEnrollment.create({
      data: { userId: user.id, courseId: course.id, status: "ACTIVE" },
    })

    await expect(createPurchaseOrder(user.clerkUserId!, "course", course.id)).rejects.toThrow(
      /already assigned/i,
    )
    expect(await prisma.courseEnrollment.count({ where: { userId: user.id, courseId: course.id } })).toBe(1)
  })

  it("still allows buying a different course", async () => {
    const user = await makeUser()
    const firstCourse = await makeCourse()
    const secondCourse = await makeCourse()

    const first = await createPurchaseOrder(user.clerkUserId!, "course", firstCourse.id)
    const second = await createPurchaseOrder(user.clerkUserId!, "course", secondCourse.id)

    expect(first.free).toBe(false)
    expect(second.free).toBe(false)
    if (!first.free && !second.free) expect(second.orderId).not.toBe(first.orderId)
    expect(await prisma.order.count({ where: { userId: user.id } })).toBe(2)
  })
})

describe("test env restoration", () => {
  it("restores Razorpay env after the suite", () => {
    if (previousKeyId === undefined) delete process.env.RAZORPAY_KEY_ID
    else process.env.RAZORPAY_KEY_ID = previousKeyId
    if (previousKeySecret === undefined) delete process.env.RAZORPAY_KEY_SECRET
    else process.env.RAZORPAY_KEY_SECRET = previousKeySecret
    expect(true).toBe(true)
  })
})
