import { createHmac, randomUUID } from "node:crypto"
import { afterAll, beforeEach, describe, expect, it } from "vitest"

import { processRazorpayWebhook } from "../service.js"
import { prisma } from "../../lib/prisma.js"

const webhookSecret = "test-razorpay-webhook-secret"
const previousSecret = process.env.RAZORPAY_WEBHOOK_SECRET

function signedBody(payload: unknown) {
  const rawBody = JSON.stringify(payload)
  const signature = createHmac("sha256", webhookSecret).update(rawBody).digest("hex")
  return { rawBody, signature }
}

async function createPendingPurchase() {
  const suffix = randomUUID()
  const user = await prisma.user.create({ data: { email: `checkout-${suffix}@example.test` } })
  const course = await prisma.course.create({
    data: {
      slug: `checkout-${suffix}`,
      title: "Checkout test course",
      price: 199900,
      isFree: false,
      isPublished: true,
    },
  })
  const providerOrderId = `rzp_order_${suffix}`
  const order = await prisma.order.create({
    data: {
      userId: user.id,
      amount: 199900,
      currency: "INR",
      status: "PENDING",
      razorpayOrderId: providerOrderId,
      courseIds: [],
    },
  })
  const item = await prisma.orderItem.create({
    data: {
      orderId: order.id,
      itemType: "RECORDED_COURSE",
      courseId: course.id,
      productTitleSnapshot: course.title,
      unitPriceMinor: 199900,
      currency: "INR",
      quantity: 1,
      lineTotalMinor: 199900,
    },
  })
  await prisma.payment.create({
    data: {
      orderId: order.id,
      provider: "RAZORPAY",
      providerOrderId,
      amountMinor: 199900,
      currency: "INR",
      status: "PENDING",
    },
  })

  return { userId: user.id, courseId: course.id, orderId: order.id, providerOrderId, itemId: item.id }
}

async function removePurchase(data: Awaited<ReturnType<typeof createPendingPurchase>>) {
  const payments = await prisma.payment.findMany({ where: { orderId: data.orderId }, select: { id: true } })
  await prisma.refund.deleteMany({ where: { paymentId: { in: payments.map(({ id }) => id) } } })
  await prisma.courseEnrollment.deleteMany({ where: { userId: data.userId } })
  await prisma.webinarRegistration.deleteMany({ where: { userId: data.userId } })
  await prisma.payment.deleteMany({ where: { orderId: data.orderId } })
  await prisma.orderItem.deleteMany({ where: { orderId: data.orderId } })
  await prisma.order.delete({ where: { id: data.orderId } })
  await prisma.course.delete({ where: { id: data.courseId } })
  await prisma.user.delete({ where: { id: data.userId } })
}

async function sendPaymentEvent(
  event: string,
  eventId: string,
  payment: { id: string; order_id: string; amount: number; currency: string; status: string },
) {
  const signed = signedBody({ event, payload: { payment: { entity: payment } } })
  return processRazorpayWebhook(signed.rawBody, eventId, signed.signature)
}

beforeEach(() => {
  process.env.RAZORPAY_WEBHOOK_SECRET = webhookSecret
})

afterAll(() => {
  if (previousSecret === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET
  else process.env.RAZORPAY_WEBHOOK_SECRET = previousSecret
})

describe("Razorpay webhook fulfilment", () => {
  it("records a captured payment and assigns the course to the order's user", async () => {
    const purchase = await createPendingPurchase()
    try {
      await sendPaymentEvent("payment.captured", `event-${randomUUID()}`, {
        id: `pay_${randomUUID()}`,
        order_id: purchase.providerOrderId,
        amount: 199900,
        currency: "INR",
        status: "captured",
      })

      expect(await prisma.order.findUniqueOrThrow({ where: { id: purchase.orderId } })).toMatchObject({ status: "PAID" })
      expect(await prisma.courseEnrollment.findUnique({ where: { userId_courseId: { userId: purchase.userId, courseId: purchase.courseId } } })).toMatchObject({
        status: "ACTIVE",
        sourceOrderItemId: purchase.itemId,
      })
    } finally {
      await removePurchase(purchase)
    }
  })

  it("marks failed payments without granting course access", async () => {
    const purchase = await createPendingPurchase()
    try {
      await sendPaymentEvent("payment.failed", `event-${randomUUID()}`, {
        id: `pay_${randomUUID()}`,
        order_id: purchase.providerOrderId,
        amount: 199900,
        currency: "INR",
        status: "failed",
      })

      expect(await prisma.order.findUniqueOrThrow({ where: { id: purchase.orderId } })).toMatchObject({ status: "FAILED" })
      expect(await prisma.courseEnrollment.findUnique({ where: { userId_courseId: { userId: purchase.userId, courseId: purchase.courseId } } })).toBeNull()
    } finally {
      await removePurchase(purchase)
    }
  })

  it("keeps refunded orders terminal when a captured webhook is replayed", async () => {
    const purchase = await createPendingPurchase()
    const paymentId = `pay_${randomUUID()}`
    try {
      await sendPaymentEvent("payment.captured", `event-${randomUUID()}`, {
        id: paymentId,
        order_id: purchase.providerOrderId,
        amount: 199900,
        currency: "INR",
        status: "captured",
      })
      const refund = signedBody({
        event: "refund.processed",
        payload: { refund: { entity: { id: `rfnd_${randomUUID()}`, payment_id: paymentId, amount: 199900, currency: "INR" } } },
      })
      await processRazorpayWebhook(refund.rawBody, `event-${randomUUID()}`, refund.signature)
      await sendPaymentEvent("payment.captured", `event-${randomUUID()}`, {
        id: paymentId,
        order_id: purchase.providerOrderId,
        amount: 199900,
        currency: "INR",
        status: "captured",
      })

      expect(await prisma.order.findUniqueOrThrow({ where: { id: purchase.orderId } })).toMatchObject({ status: "REFUNDED" })
      expect(await prisma.courseEnrollment.findUnique({ where: { userId_courseId: { userId: purchase.userId, courseId: purchase.courseId } } })).toMatchObject({ status: "REVOKED" })
    } finally {
      await removePurchase(purchase)
    }
  })
})
