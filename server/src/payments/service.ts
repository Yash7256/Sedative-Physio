import { createHmac, randomUUID, timingSafeEqual } from "node:crypto"
import Razorpay from "razorpay"

import { Prisma, type OrderItem } from "../../generated/prisma/client.js"
import { ConflictError, ForbiddenError, NotFoundError, ServiceUnavailableError, UnauthorizedError } from "../lib/errors.js"
import { rupeesToPaise } from "../lib/money.js"
import { prisma } from "../lib/prisma.js"
import { resolveLocalUserId } from "../auth/services/me.js"

export type PurchaseItemType = "course" | "webinar"

type RazorpayConfig = { keyId: string; keySecret: string }
type RazorpayPaymentEntity = {
  id: string
  order_id: string
  amount: number
  currency: string
  status: "created" | "authorized" | "captured" | "refunded" | "failed"
}

let razorpayClient: Razorpay | null = null
let razorpayClientKey = ""

function classifyCourse(course: { isFree: boolean; price: number }): { isFree: boolean; amount: number } {
  if (!Number.isSafeInteger(course.price) || course.price < 0) throw new ConflictError("Course pricing is misconfigured.")
  if (course.isFree && course.price === 0) return { isFree: true, amount: 0 }
  if (!course.isFree && course.price > 0) {
    try {
      return { isFree: false, amount: rupeesToPaise(course.price) }
    } catch {
      throw new ConflictError("Course pricing is misconfigured.")
    }
  }
  throw new ConflictError("Course pricing is misconfigured.")
}

function getRazorpayConfig(env: NodeJS.ProcessEnv = process.env): RazorpayConfig {
  const keyId = env.RAZORPAY_KEY_ID?.trim()
  const keySecret = env.RAZORPAY_KEY_SECRET?.trim()
  if (!keyId || !keySecret) throw new ServiceUnavailableError("Payments are temporarily unavailable.")
  return { keyId, keySecret }
}

function getRazorpayClient(): Razorpay {
  const { keyId, keySecret } = getRazorpayConfig()
  if (!razorpayClient || razorpayClientKey !== keyId) {
    razorpayClient = new Razorpay({ key_id: keyId, key_secret: keySecret })
    razorpayClientKey = keyId
  }
  return razorpayClient
}

function equalHexDigest(actual: string, expected: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(actual) || !/^[a-f0-9]{64}$/i.test(expected)) return false
  const actualBytes = Buffer.from(actual, "hex")
  const expectedBytes = Buffer.from(expected, "hex")
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes)
}

export function verifyCheckoutSignature(orderId: string, paymentId: string, signature: string, secret: string): boolean {
  const expected = createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex")
  return equalHexDigest(signature, expected)
}

function verifyWebhookSignature(rawBody: string, signature: string, secret: string): boolean {
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex")
  return equalHexDigest(signature, expected)
}

async function getLocalUser(clerkUserId: string) {
  const userId = await resolveLocalUserId(clerkUserId)
  if (!userId) throw new UnauthorizedError()
  const user = await prisma.user.findFirst({
    where: { id: userId, deletedAt: null },
    select: { id: true, email: true, fullName: true },
  })
  if (!user) throw new UnauthorizedError()
  return user
}

async function getPurchaseableItem(type: PurchaseItemType, idOrSlug: string) {
  if (type === "course") {
    const course = await prisma.course.findFirst({
      where: { isPublished: true, OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
      select: { id: true, slug: true, title: true, price: true, isFree: true },
    })
    if (!course) throw new NotFoundError("Course not found.")
    const pricing = classifyCourse(course)
    return {
      type,
      id: course.id,
      slug: course.slug,
      title: course.title,
      amount: pricing.amount,
      currency: "INR",
    } as const
  }

  const webinar = await prisma.webinar.findFirst({
    where: { status: "SCHEDULED", startsAt: { gte: new Date() }, OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
    select: { id: true, slug: true, title: true, priceMinor: true, currency: true },
  })
  if (!webinar) throw new NotFoundError("Webinar not found.")
  let amount: number
  try {
    amount = rupeesToPaise(webinar.priceMinor)
  } catch {
    throw new ConflictError("This webinar cannot be registered for right now.")
  }
  return {
    type,
    id: webinar.id,
    slug: webinar.slug,
    title: webinar.title,
    amount,
    currency: webinar.currency,
  } as const
}

export async function getPurchaseableItemDetails(idOrSlug: string) {
  const course = await prisma.course.findFirst({
    where: { isPublished: true, OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
    select: {
      id: true,
      slug: true,
      title: true,
      shortDescription: true,
      thumbnail: true,
      price: true,
      isFree: true,
      highlights: true,
      sections: {
        orderBy: { order: "asc" },
        select: {
          id: true,
          title: true,
          description: true,
          lessons: {
            where: { isPublished: true },
            orderBy: { order: "asc" },
            select: { id: true, title: true, type: true, duration: true },
          },
        },
      },
    },
  })
  if (course) {
    const pricing = classifyCourse(course)
    return {
      itemType: "course" as const,
      itemId: course.id,
      title: course.title,
      description: course.shortDescription,
      thumbnail: course.thumbnail,
      amount: pricing.amount,
      currency: "INR",
      highlights: course.highlights,
      sections: course.sections,
    }
  }

  const webinar = await prisma.webinar.findFirst({
    where: { status: "SCHEDULED", startsAt: { gte: new Date() }, OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
    select: {
      id: true,
      title: true,
      description: true,
      thumbnail: true,
      priceMinor: true,
      currency: true,
      startsAt: true,
      durationMinutes: true,
      timezone: true,
      language: true,
    },
  })
  if (!webinar) throw new NotFoundError("Course or webinar not found.")
  return {
    itemType: "webinar" as const,
    itemId: webinar.id,
    title: webinar.title,
    description: webinar.description,
    thumbnail: webinar.thumbnail,
    amount: rupeesToPaise(webinar.priceMinor),
    currency: webinar.currency,
    startsAt: webinar.startsAt,
    durationMinutes: webinar.durationMinutes,
    timezone: webinar.timezone,
    language: webinar.language,
  }
}

async function assertNoExistingAccess(userId: string, item: Awaited<ReturnType<typeof getPurchaseableItem>>) {
  if (item.type === "course") {
    const enrollment = await prisma.courseEnrollment.findUnique({ where: { userId_courseId: { userId, courseId: item.id } } })
    if (enrollment?.status === "ACTIVE") throw new ConflictError("This course is already assigned to your account.")
    return
  }
  const registration = await prisma.webinarRegistration.findUnique({ where: { userId_webinarId: { userId, webinarId: item.id } } })
  if (registration && ["REGISTERED", "ATTENDED"].includes(registration.status)) {
    throw new ConflictError("You are already registered for this webinar.")
  }
}

async function grantFreeAccess(userId: string, item: Awaited<ReturnType<typeof getPurchaseableItem>>) {
  return prisma.$transaction(async (tx) => {
    if (item.type === "course") {
      const where = { userId_courseId: { userId, courseId: item.id } }
      const existing = await tx.courseEnrollment.findUnique({ where })
      if (existing?.status === "ACTIVE") throw new ConflictError("This course is already assigned to your account.")
      const enrollment = existing
        ? await tx.courseEnrollment.update({
            where: { id: existing.id },
            data: { status: "ACTIVE", sourceOrderItemId: null, startsAt: new Date(), expiresAt: null },
          })
        : await tx.courseEnrollment.create({ data: { userId, courseId: item.id, status: "ACTIVE" } })
      return { free: true as const, itemType: item.type, itemId: item.id, enrollmentId: enrollment.id }
    }

    const where = { userId_webinarId: { userId, webinarId: item.id } }
    const existing = await tx.webinarRegistration.findUnique({ where })
    if (existing && ["REGISTERED", "ATTENDED"].includes(existing.status)) {
      throw new ConflictError("You are already registered for this webinar.")
    }
    const registration = existing
      ? await tx.webinarRegistration.update({
          where: { id: existing.id },
          data: { status: "REGISTERED", sourceOrderItemId: null, registeredAt: new Date(), cancelledAt: null },
        })
      : await tx.webinarRegistration.create({ data: { userId, webinarId: item.id, status: "REGISTERED" } })
    return { free: true as const, itemType: item.type, itemId: item.id, enrollmentId: registration.id }
  })
}

export async function createPurchaseOrder(clerkUserId: string, type: PurchaseItemType, idOrSlug: string) {
  const user = await getLocalUser(clerkUserId)
  const item = await getPurchaseableItem(type, idOrSlug)
  await assertNoExistingAccess(user.id, item)
  if (item.amount === 0) return grantFreeAccess(user.id, item)

  // One unpaid order per user + item at a time: if a PENDING order for this
  // exact item and amount already exists, hand it back instead of creating
  // a second chargeable Razorpay order the user could also pay — paying
  // both would take the money twice while the second grant silently no-ops.
  // The amount must match, so a price change falls through to a fresh order
  // at the current price rather than reusing a stale-priced one.
  const itemWhere =
    item.type === "course"
      ? { itemType: "RECORDED_COURSE" as const, courseId: item.id }
      : { itemType: "WEBINAR" as const, webinarId: item.id }
  const reusableOrder = async (client: typeof prisma) =>
    client.order.findFirst({
      where: {
        userId: user.id,
        status: "PENDING",
        amount: item.amount,
        currency: item.currency,
        items: { some: itemWhere },
      },
      include: { items: { where: itemWhere } },
      orderBy: { createdAt: "desc" },
    })
  const existingPending = await reusableOrder(prisma)
  if (existingPending?.items[0]) {
    const config = getRazorpayConfig()
    return {
      free: false as const,
      orderId: existingPending.id,
      orderItemId: existingPending.items[0].id,
      razorpayOrderId: existingPending.razorpayOrderId,
      amount: existingPending.amount,
      currency: existingPending.currency,
      keyId: config.keyId,
      itemTitle: item.title,
      itemType: item.type,
    }
  }

  const config = getRazorpayConfig()
  const razorpayOrder = await getRazorpayClient().orders.create({
    amount: item.amount,
    currency: item.currency,
    receipt: randomUUID(),
    notes: { itemType: item.type, itemId: item.id },
  })

  const orderId = randomUUID()
  const saved = await prisma.$transaction(async (tx) => {
    const currentItem = item.type === "course"
      ? await tx.course.findFirst({ where: { id: item.id, isPublished: true }, select: { id: true, title: true, price: true, isFree: true } })
      : await tx.webinar.findFirst({ where: { id: item.id, status: "SCHEDULED", startsAt: { gte: new Date() } }, select: { id: true, title: true, priceMinor: true, currency: true } })

    if (!currentItem) throw new ConflictError("This item is no longer available.")
    const currentAmount = item.type === "course"
      ? ("isFree" in currentItem ? classifyCourse(currentItem).amount : -1)
      : "priceMinor" in currentItem ? rupeesToPaise(currentItem.priceMinor) : -1
    if (currentAmount !== item.amount || currentItem.title !== item.title) throw new ConflictError("The item details changed. Please reload the cart.")

    if (item.type === "course") {
      const enrollment = await tx.courseEnrollment.findUnique({ where: { userId_courseId: { userId: user.id, courseId: item.id } } })
      if (enrollment?.status === "ACTIVE") throw new ConflictError("This course is already assigned to your account.")
    } else {
      const registration = await tx.webinarRegistration.findUnique({ where: { userId_webinarId: { userId: user.id, webinarId: item.id } } })
      if (registration && ["REGISTERED", "ATTENDED"].includes(registration.status)) throw new ConflictError("You are already registered for this webinar.")
    }

    // Re-check inside the transaction: a concurrent request may have saved
    // its pending order while this one's Razorpay order was being created.
    // Reuse that order; the just-created Razorpay order stays unpaid and
    // expires unused, which is harmless — a second *paid* order is not.
    const racedPending = await tx.order.findFirst({
      where: {
        userId: user.id,
        status: "PENDING",
        amount: item.amount,
        currency: item.currency,
        items: { some: itemWhere },
      },
      include: { items: { where: itemWhere } },
      orderBy: { createdAt: "desc" },
    })
    if (racedPending?.items[0]) return { order: racedPending, orderItem: racedPending.items[0] }

    const order = await tx.order.create({
      data: {
        id: orderId,
        userId: user.id,
        userEmail: user.email,
        userName: user.fullName,
        amount: item.amount,
        currency: item.currency,
        status: "PENDING",
        razorpayOrderId: razorpayOrder.id,
        // New purchases are represented by OrderItem. Keep the legacy array
        // empty so new writes do not depend on the pre-relational format.
        courseIds: [],
      },
    })
    const orderItem = await tx.orderItem.create({
      data: {
        orderId: order.id,
        itemType: item.type === "course" ? "RECORDED_COURSE" : "WEBINAR",
        courseId: item.type === "course" ? item.id : null,
        webinarId: item.type === "webinar" ? item.id : null,
        productTitleSnapshot: item.title,
        unitPriceMinor: item.amount,
        currency: item.currency,
        quantity: 1,
        lineTotalMinor: item.amount,
      },
    })
    await tx.payment.create({
      data: {
        orderId: order.id,
        provider: "RAZORPAY",
        providerOrderId: razorpayOrder.id,
        amountMinor: item.amount,
        currency: item.currency,
        status: "PENDING",
      },
    })
    return { order, orderItem }
  })

  return {
    free: false as const,
    orderId: saved.order.id,
    orderItemId: saved.orderItem.id,
    razorpayOrderId: saved.order.razorpayOrderId,
    amount: saved.order.amount,
    currency: saved.order.currency,
    keyId: config.keyId,
    itemTitle: item.title,
    itemType: item.type,
  }
}

async function recordPaymentAttempt(
  tx: Prisma.TransactionClient,
  orderId: string,
  payment: RazorpayPaymentEntity,
  status: "PAID" | "FAILED",
) {
  const existing = await tx.payment.findFirst({
    where: { provider: "RAZORPAY", providerPaymentId: payment.id },
  })
  const data = {
    providerPaymentId: payment.id,
    providerOrderId: payment.order_id,
    amountMinor: payment.amount,
    currency: payment.currency,
    status,
    paidAt: status === "PAID" ? new Date() : null,
  } as const
  if (existing) {
    if (existing.orderId !== orderId) throw new ConflictError("Payment is linked to another order.")
    return tx.payment.update({ where: { id: existing.id }, data })
  }

  const unclaimedAttempt = await tx.payment.findFirst({
    where: { orderId, provider: "RAZORPAY", providerPaymentId: null, status: "PENDING" },
    orderBy: { createdAt: "asc" },
  })
  if (unclaimedAttempt) return tx.payment.update({ where: { id: unclaimedAttempt.id }, data })
  return tx.payment.create({ data: { orderId, provider: "RAZORPAY", ...data } })
}

async function grantOrderItems(tx: Prisma.TransactionClient, order: { id: string; userId: string | null }, items: OrderItem[]) {
  if (!order.userId) throw new ForbiddenError("This order is not assigned to a user account.")
  for (const item of items) {
    if (item.itemType === "RECORDED_COURSE" && item.courseId) {
      const where = { userId_courseId: { userId: order.userId, courseId: item.courseId } }
      const existing = await tx.courseEnrollment.findUnique({ where })
      if (!existing) {
        await tx.courseEnrollment.create({ data: { userId: order.userId, courseId: item.courseId, sourceOrderItemId: item.id, status: "ACTIVE" } })
      } else if (existing.status !== "ACTIVE") {
        await tx.courseEnrollment.update({
          where: { id: existing.id },
          data: { status: "ACTIVE", sourceOrderItemId: item.id, startsAt: new Date(), expiresAt: null },
        })
      }
    } else if (item.itemType === "WEBINAR" && item.webinarId) {
      const where = { userId_webinarId: { userId: order.userId, webinarId: item.webinarId } }
      const existing = await tx.webinarRegistration.findUnique({ where })
      if (!existing) {
        await tx.webinarRegistration.create({ data: { userId: order.userId, webinarId: item.webinarId, sourceOrderItemId: item.id, status: "REGISTERED" } })
      } else if (!["REGISTERED", "ATTENDED"].includes(existing.status)) {
        await tx.webinarRegistration.update({
          where: { id: existing.id },
          data: { status: "REGISTERED", sourceOrderItemId: item.id, registeredAt: new Date(), cancelledAt: null },
        })
      }
    }
  }
}

async function markOrderPaid(
  tx: Prisma.TransactionClient,
  order: { id: string; userId: string | null; status: string; razorpayOrderId: string; amount: number; currency: string; razorpayPaymentId: string | null; items: OrderItem[] },
  payment: RazorpayPaymentEntity,
  signature: string | null,
) {
  if (order.status === "REFUNDED") throw new ConflictError("This order has been refunded.")
  if (order.razorpayOrderId !== payment.order_id || order.amount !== payment.amount || order.currency !== payment.currency) {
    throw new ConflictError("Payment details do not match the order.")
  }
  if (payment.status !== "captured") return { paid: false as const, orderId: order.id }
  if (!order.userId) throw new ForbiddenError("This order is not assigned to a user account.")
  if (order.status !== "PENDING" && order.status !== "FAILED" && order.status !== "PAID") {
    throw new ConflictError("This order is no longer payable.")
  }
  if (order.status === "PAID" && order.razorpayPaymentId && order.razorpayPaymentId !== payment.id) {
    throw new ConflictError("This order was already paid with a different payment.")
  }

  if (order.status !== "PAID") {
    const updated = await tx.order.updateMany({
      where: { id: order.id, status: { in: ["PENDING", "FAILED"] } },
      data: { status: "PAID", razorpayPaymentId: payment.id, razorpaySignature: signature },
    })
    if (updated.count === 0) {
      const current = await tx.order.findUnique({ where: { id: order.id }, select: { status: true, razorpayPaymentId: true } })
      if (current?.status === "REFUNDED") throw new ConflictError("This order has been refunded.")
      if (current?.status !== "PAID" || (current.razorpayPaymentId && current.razorpayPaymentId !== payment.id)) {
        throw new ConflictError("This order is no longer payable.")
      }
    }
  }

  await recordPaymentAttempt(tx, order.id, payment, "PAID")
  await grantOrderItems(tx, order, order.items)
  return { paid: true as const, orderId: order.id }
}

async function fulfillPaidOrder(orderId: string, payment: RazorpayPaymentEntity, signature: string | null) {
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: true } })
    if (!order) throw new NotFoundError("Order not found.")
    return markOrderPaid(tx, order, payment, signature)
  })
}

export async function verifyPurchasePayment(
  clerkUserId: string,
  orderId: string,
  paymentId: string,
  razorpayOrderId: string,
  signature: string,
) {
  const user = await getLocalUser(clerkUserId)
  const order = await prisma.order.findUnique({ where: { id: orderId } })
  if (!order) throw new NotFoundError("Order not found.")
  if (!order.userId) throw new ForbiddenError("This order is not assigned to a user account.")
  if (order.userId !== user.id) throw new NotFoundError("Order not found.")
  if (order.status === "REFUNDED") throw new ConflictError("This order has been refunded.")
  if (order.razorpayOrderId !== razorpayOrderId) throw new ConflictError("Payment order does not match.")

  const { keySecret } = getRazorpayConfig()
  if (!verifyCheckoutSignature(order.razorpayOrderId, paymentId, signature, keySecret)) {
    throw new UnauthorizedError("Payment verification failed.")
  }

  const payment = await getRazorpayClient().payments.fetch(paymentId)
  const amount = typeof payment.amount === "number" ? payment.amount : Number(payment.amount)
  if (!Number.isSafeInteger(amount)) throw new ConflictError("Payment details do not match the order.")
  return fulfillPaidOrder(order.id, {
    id: payment.id,
    order_id: payment.order_id,
    amount,
    currency: payment.currency,
    status: payment.status,
  }, signature)
}

type RazorpayWebhookBody = {
  event?: unknown
  payload?: {
    payment?: { entity?: Partial<RazorpayPaymentEntity> & { error_code?: string | null } }
    refund?: { entity?: { id?: string; payment_id?: string; amount?: number; currency?: string; status?: string } }
  }
}

export async function processRazorpayWebhook(rawBody: string, eventId: string, signature: string) {
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim()
  if (!webhookSecret) throw new ServiceUnavailableError("Payment notifications are temporarily unavailable.")
  if (!verifyWebhookSignature(rawBody, signature, webhookSecret)) throw new UnauthorizedError("Invalid payment notification.")

  let payload: RazorpayWebhookBody
  try {
    payload = JSON.parse(rawBody) as RazorpayWebhookBody
  } catch {
    throw new ConflictError("Invalid payment notification.")
  }
  const eventType = typeof payload.event === "string" ? payload.event : "unknown"
  const entity = payload.payload?.payment?.entity
  const refundEntity = payload.payload?.refund?.entity

  return prisma.$transaction(async (tx) => {
    const claim = await tx.paymentWebhookEvent.createMany({
      data: [{ provider: "RAZORPAY", providerEventId: eventId, eventType, status: "processing" }],
      skipDuplicates: true,
    })
    if (claim.count === 0) return { duplicate: true as const }

    if ((eventType === "payment.captured" || eventType === "order.paid") && entity?.id && entity.order_id && Number.isSafeInteger(entity.amount) && entity.currency) {
      const order = await tx.order.findFirst({ where: { razorpayOrderId: entity.order_id } })
      if (order) {
        const fullOrder = await tx.order.findUnique({ where: { id: order.id }, include: { items: true } })
        if (fullOrder?.userId && fullOrder.status !== "REFUNDED") await markOrderPaid(tx, fullOrder, {
          id: entity.id,
          order_id: entity.order_id,
          amount: entity.amount!,
          currency: entity.currency,
          status: "captured",
        }, null)
      }
    } else if (eventType === "payment.failed" && entity?.id && entity.order_id && Number.isSafeInteger(entity.amount) && entity.amount! >= 0 && entity.currency) {
      await markPaymentFailed(tx, {
        id: entity.id,
        order_id: entity.order_id,
        amount: entity.amount!,
        currency: entity.currency,
        status: "failed",
      }, entity.error_code ?? null)
    } else if (eventType === "refund.processed" && refundEntity?.id && refundEntity.payment_id && Number.isSafeInteger(refundEntity.amount) && refundEntity.amount! > 0 && refundEntity.currency) {
      await processRefund(tx, {
        id: refundEntity.id,
        paymentId: refundEntity.payment_id,
        amount: refundEntity.amount!,
        currency: refundEntity.currency,
      })
    }

    await tx.paymentWebhookEvent.update({
      where: { provider_providerEventId: { provider: "RAZORPAY", providerEventId: eventId } },
      data: { status: "processed", processedAt: new Date() },
    })
    return { duplicate: false as const }
  })
}

async function markPaymentFailed(tx: Prisma.TransactionClient, payment: RazorpayPaymentEntity, failureCode: string | null) {
  const order = await tx.order.findFirst({ where: { razorpayOrderId: payment.order_id }, include: { items: true } })
  if (!order || order.status === "PAID" || order.status === "REFUNDED") return
  if (order.amount !== payment.amount || order.currency !== payment.currency) return
  await recordPaymentAttempt(tx, order.id, payment, "FAILED")
  await tx.order.updateMany({
    where: { id: order.id, status: { in: ["PENDING", "FAILED"] } },
    data: { status: "FAILED" },
  })
  if (failureCode) {
    await tx.payment.updateMany({
      where: { orderId: order.id, provider: "RAZORPAY", providerPaymentId: payment.id },
      data: { failureCode: failureCode.slice(0, 128) },
    })
  }
}

async function processRefund(
  tx: Prisma.TransactionClient,
  refund: { id: string; paymentId: string; amount: number; currency: string },
) {
  const payment = await tx.payment.findFirst({
    where: { provider: "RAZORPAY", providerPaymentId: refund.paymentId },
    include: { order: { include: { items: true } } },
  })
  if (!payment || payment.currency !== refund.currency || refund.amount <= 0) return

  await tx.refund.upsert({
    where: { providerRefundId: refund.id },
    create: {
      paymentId: payment.id,
      providerRefundId: refund.id,
      amountMinor: refund.amount,
      currency: refund.currency,
      status: "PROCESSED",
      processedAt: new Date(),
    },
    update: {},
  })
  const refundedTotal = await tx.refund.aggregate({ where: { paymentId: payment.id }, _sum: { amountMinor: true } })
  if ((refundedTotal._sum.amountMinor ?? 0) < payment.order.amount) return

  await tx.order.updateMany({
    where: { id: payment.orderId, status: { in: ["PENDING", "FAILED", "PAID"] } },
    data: { status: "REFUNDED" },
  })
  await tx.payment.update({ where: { id: payment.id }, data: { status: "REFUNDED" } })
  const itemIds = payment.order.items.map(({ id }) => id)
  if (itemIds.length === 0) return
  await tx.courseEnrollment.updateMany({
    where: { sourceOrderItemId: { in: itemIds }, status: { not: "REVOKED" } },
    data: { status: "REVOKED" },
  })
  await tx.webinarRegistration.updateMany({
    where: { sourceOrderItemId: { in: itemIds }, status: { in: ["PENDING", "REGISTERED", "NO_SHOW"] } },
    data: { status: "CANCELLED", cancelledAt: new Date() },
  })
}

export async function getMyCourses(clerkUserId: string) {
  const user = await getLocalUser(clerkUserId)
  const enrollments = await prisma.courseEnrollment.findMany({
    where: { userId: user.id, status: "ACTIVE", OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    include: { course: { select: { id: true, slug: true, title: true, thumbnail: true, shortDescription: true } } },
    orderBy: { createdAt: "desc" },
  })
  return enrollments.map(({ id, startsAt, expiresAt, course }) => ({ id, startsAt, expiresAt, course }))
}
