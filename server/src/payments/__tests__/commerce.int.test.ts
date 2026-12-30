import { beforeEach, describe, expect, it } from "vitest"

/**
 * LMS P2 commerce integration tests against real PostgreSQL (embedded
 * PGlite harness). Payment fulfilment is driven through the real service
 * functions with locally computed Razorpay signatures — no network, no
 * mocked Prisma.
 */
process.env.RAZORPAY_KEY_SECRET = "test_key_secret"
process.env.RAZORPAY_WEBHOOK_SECRET = "test_webhook_secret"
process.env.RAZORPAY_KEY_ID = "rzp_test_key"

const { prisma } = await import("../../lib/prisma.js")
const svc = await import("../service.js")
const catalogue = await import("../../courses/catalogue.js")

async function truncate() {
  await prisma.$executeRaw`TRUNCATE TABLE "Enrollment", "CourseEnrollment", "Refund", "Payment", "PaymentWebhookEvent", "OrderItem", "Order", "Lesson", "CourseSection", "CourseVersion", "CoursePrice", "Course", "User" CASCADE`
}

beforeEach(async () => {
  await truncate()
})

async function makeUser(email = "student@example.com") {
  return prisma.user.create({ data: { email, clerkUserId: `clerk_${email}`, emailVerifiedAt: new Date() } })
}

async function makePublishedCourse(slug = "cardio-basics", price = 49900) {
  const course = await prisma.course.create({
    data: { title: "Cardio Basics", slug, price, isFree: price === 0, isPublished: true, status: "PUBLISHED" },
  })
  const version = await catalogue.createCourseVersion(course.id, {})
  await catalogue.publishCourseVersion(version.id)
  await catalogue.setCoursePrice(course.id, price)
  return { course, version }
}

async function makeOrderWithItems(userId: string, courseId: string, razorpayOrderId: string, unitPriceMinor = 49900) {
  const order = await prisma.order.create({
    data: {
      userId,
      amount: unitPriceMinor,
      currency: "INR",
      status: "PENDING",
      razorpayOrderId,
      courseIds: [],
      items: {
        create: {
          itemType: "RECORDED_COURSE",
          courseId,
          productTitleSnapshot: "Cardio Basics",
          unitPriceMinor,
          currency: "INR",
          quantity: 1,
          lineTotalMinor: unitPriceMinor,
        },
      },
    },
    include: { items: true },
  })
  return order
}

function sign(orderId: string, paymentId: string) {
  return svc.computePaymentSignature("test_key_secret", orderId, paymentId)
}

function webhookBody(event: string, orderId: string, paymentId: string, amount = 49900) {
  return JSON.stringify({
    event,
    payload: {
      order: { entity: { id: orderId, amount, currency: "INR" } },
      payment: { entity: { id: paymentId, order_id: orderId, amount, currency: "INR" } },
    },
  })
}

function webhookSignature(rawBody: string) {
  return svc.computeWebhookSignature("test_webhook_secret", rawBody)
}

describe("payment fulfilment via order items", () => {
  it("1+5: verify creates CourseEnrollment (version-pinned, item-sourced), legacy mirror and Payment row", async () => {
    const user = await makeUser()
    const { course, version } = await makePublishedCourse()
    const order = await makeOrderWithItems(user.id, course.id, "order_rzp_1")
    const item = order.items[0]!

    const result = await svc.verifyRazorpayPayment({
      razorpay_order_id: "order_rzp_1",
      razorpay_payment_id: "pay_1",
      razorpay_signature: sign("order_rzp_1", "pay_1"),
      localUserId: user.id,
    })

    expect(result.success).toBe(true)
    const enrollment = await prisma.courseEnrollment.findFirstOrThrow({ where: { userId: user.id } })
    expect(enrollment).toMatchObject({
      courseId: course.id,
      courseVersionId: version.id,
      sourceOrderItemId: item.id,
      status: "ACTIVE",
    })
    expect(await prisma.enrollment.findFirst({ where: { userId: user.id, courseId: course.id } })).not.toBeNull()
    const payment = await prisma.payment.findFirstOrThrow({ where: { providerPaymentId: "pay_1" } })
    expect(payment).toMatchObject({ status: "PAID", amountMinor: 49900, providerOrderId: "order_rzp_1" })
  })

  it("7: repeated verification is idempotent", async () => {
    const user = await makeUser()
    const { course } = await makePublishedCourse()
    await makeOrderWithItems(user.id, course.id, "order_rzp_2")
    const params = {
      razorpay_order_id: "order_rzp_2",
      razorpay_payment_id: "pay_2",
      razorpay_signature: sign("order_rzp_2", "pay_2"),
      localUserId: user.id,
    }

    await svc.verifyRazorpayPayment(params)
    await svc.verifyRazorpayPayment(params)

    expect(await prisma.courseEnrollment.count({ where: { userId: user.id } })).toBe(1)
    expect(await prisma.payment.count({ where: { providerPaymentId: "pay_2" } })).toBe(1)
  })

  it("legacy orders without items still enrol via courseIds (compat fallback)", async () => {
    const user = await makeUser()
    const { course } = await makePublishedCourse()
    await prisma.order.create({
      data: {
        userId: user.id, amount: 49900, currency: "INR", status: "PENDING",
        razorpayOrderId: "order_legacy", courseIds: [course.id],
      },
    })

    await svc.verifyRazorpayPayment({
      razorpay_order_id: "order_legacy",
      razorpay_payment_id: "pay_legacy",
      razorpay_signature: sign("order_legacy", "pay_legacy"),
      localUserId: user.id,
    })

    expect(await prisma.enrollment.findFirst({ where: { userId: user.id, courseId: course.id } })).not.toBeNull()
  })
})

describe("webhook-driven fulfilment", () => {
  it("6: duplicate payment.captured webhook does not duplicate entitlements", async () => {
    const user = await makeUser()
    const { course } = await makePublishedCourse()
    await makeOrderWithItems(user.id, course.id, "order_rzp_3")
    const body = webhookBody("payment.captured", "order_rzp_3", "pay_3")

    const first = await svc.processRazorpayWebhook({ rawBody: body, signature: webhookSignature(body), eventId: "evt_1" })
    const second = await svc.processRazorpayWebhook({ rawBody: body, signature: webhookSignature(body), eventId: "evt_1" })

    expect(first.processed).toBe(true)
    expect(second.processed).toBe(false)
    expect(await prisma.courseEnrollment.count({ where: { userId: user.id } })).toBe(1)
    expect(await prisma.paymentWebhookEvent.count({ where: { providerEventId: "evt_1" } })).toBe(1)
  })

  it("8: payment.failed creates no enrollment and marks the order FAILED", async () => {
    const user = await makeUser()
    const { course } = await makePublishedCourse()
    await makeOrderWithItems(user.id, course.id, "order_rzp_4")
    const body = webhookBody("payment.failed", "order_rzp_4", "pay_4")

    const result = await svc.processRazorpayWebhook({ rawBody: body, signature: webhookSignature(body), eventId: "evt_2" })

    expect(result.processed).toBe(true)
    expect(await prisma.courseEnrollment.count()).toBe(0)
    expect(await prisma.order.findFirstOrThrow({ where: { razorpayOrderId: "order_rzp_4" } })).toMatchObject({ status: "FAILED" })
  })
})

describe("refunds", () => {
  async function paidOrder() {
    const user = await makeUser()
    const { course } = await makePublishedCourse()
    await makeOrderWithItems(user.id, course.id, "order_rzp_5")
    await svc.verifyRazorpayPayment({
      razorpay_order_id: "order_rzp_5",
      razorpay_payment_id: "pay_5",
      razorpay_signature: sign("order_rzp_5", "pay_5"),
      localUserId: user.id,
    })
    return { user, course }
  }

  function refundBody(paymentId: string, amount: number, refundId = "rfnd_1") {
    return JSON.stringify({
      event: "refund.processed",
      payload: {
        payment: { entity: { id: paymentId, order_id: "order_rzp_5", amount: 49900, currency: "INR" } },
        refund: { entity: { id: refundId, payment_id: paymentId, amount } },
      },
    })
  }

  it("9: full refund revokes (not deletes) the enrollment and records the Refund", async () => {
    const { user } = await paidOrder()
    const body = refundBody("pay_5", 49900)

    const result = await svc.processRazorpayWebhook({ rawBody: body, signature: webhookSignature(body), eventId: "evt_3" })

    expect(result.processed).toBe(true)
    const enrollment = await prisma.courseEnrollment.findFirstOrThrow({ where: { userId: user.id } })
    expect(enrollment.status).toBe("REVOKED")
    expect(await prisma.enrollment.count({ where: { userId: user.id } })).toBe(0)
    expect(await prisma.refund.count({ where: { providerRefundId: "rfnd_1" } })).toBe(1)
    expect(await prisma.order.findFirstOrThrow({ where: { razorpayOrderId: "order_rzp_5" } })).toMatchObject({ status: "REFUNDED" })

    // A replayed verification can never resurrect a refunded order.
    await expect(
      svc.verifyRazorpayPayment({
        razorpay_order_id: "order_rzp_5",
        razorpay_payment_id: "pay_5",
        razorpay_signature: sign("order_rzp_5", "pay_5"),
        localUserId: user.id,
      }),
    ).rejects.toMatchObject({ statusCode: 409 })
  })

  it("10: partial refund preserves access and still records the Refund", async () => {
    const { user } = await paidOrder()
    const body = refundBody("pay_5", 10000, "rfnd_partial")

    const result = await svc.processRazorpayWebhook({ rawBody: body, signature: webhookSignature(body), eventId: "evt_4" })

    expect(result.processed).toBe(true)
    const enrollment = await prisma.courseEnrollment.findFirstOrThrow({ where: { userId: user.id } })
    expect(enrollment.status).toBe("ACTIVE")
    expect(await prisma.refund.count({ where: { providerRefundId: "rfnd_partial" } })).toBe(1)
  })
})

describe("access reads and manual grants", () => {
  it("11: expired CourseEnrollment is not returned as access", async () => {
    const user = await makeUser()
    const { course } = await makePublishedCourse()
    await prisma.courseEnrollment.create({
      data: { userId: user.id, courseId: course.id, status: "ACTIVE", expiresAt: new Date(Date.now() - 1000) },
    })

    expect(await svc.getUserEnrollments(user.id)).toEqual([])
  })

  it("12: manual grant records the granting user (auditable)", async () => {
    const user = await makeUser()
    const admin = await makeUser("admin@example.com")
    const { course, version } = await makePublishedCourse()

    const granted = await svc.grantCourseAccess(user.id, course.id, { grantedByUserId: admin.id })

    expect(granted).toMatchObject({ status: "ACTIVE", grantedByUserId: admin.id, courseVersionId: version.id })
    expect(await svc.getUserEnrollments(user.id)).toEqual([course.id])
  })

  it("free enrolment records a CourseEnrollment without payment", async () => {
    const user = await makeUser()
    const { course } = await makePublishedCourse("free-course", 0)

    await svc.enrollFreeCourses({ courseIds: [course.id], localUserId: user.id })

    const enrollment = await prisma.courseEnrollment.findFirstOrThrow({ where: { userId: user.id } })
    expect(enrollment.status).toBe("ACTIVE")
    expect(enrollment.sourceOrderItemId).toBeNull()
  })

  it("getUserOrders includes relational items additively", async () => {
    const user = await makeUser()
    const { course } = await makePublishedCourse()
    await makeOrderWithItems(user.id, course.id, "order_rzp_6")

    const orders = await svc.getUserOrders(user.id)
    expect(orders[0]?.items).toEqual([
      expect.objectContaining({ itemType: "RECORDED_COURSE", courseId: course.id, lineTotalMinor: 49900 }),
    ])
  })
})
