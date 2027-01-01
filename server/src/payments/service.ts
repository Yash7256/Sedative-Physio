import { createHmac, randomUUID, timingSafeEqual } from "node:crypto"
import Razorpay from "razorpay"

import { Prisma, type OrderItem, type Payment } from "../../generated/prisma/client.js"
import { ConflictError, NotFoundError, ServiceUnavailableError, UnauthorizedError } from "../lib/errors.js"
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
    if (!Number.isSafeInteger(course.price) || course.price < 0) throw new ConflictError("This course cannot be purchased right now.")
    return {
      type,
      id: course.id,
      slug: course.slug,
      title: course.title,
      amount: course.isFree ? 0 : course.price,
      currency: "INR",
    } as const
  }

  const webinar = await prisma.webinar.findFirst({
    where: { status: "SCHEDULED", startsAt: { gte: new Date() }, OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
    select: { id: true, slug: true, title: true, priceMinor: true, currency: true },
  })
  if (!webinar) throw new NotFoundError("Webinar not found.")
  if (!Number.isSafeInteger(webinar.priceMinor) || webinar.priceMinor < 0) throw new ConflictError("This webinar cannot be registered for right now.")
  return {
    type,
    id: webinar.id,
    slug: webinar.slug,
    title: webinar.title,
    amount: webinar.priceMinor,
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
    return {
      itemType: "course" as const,
      itemId: course.id,
      title: course.title,
      description: course.shortDescription,
      thumbnail: course.thumbnail,
      amount: course.isFree ? 0 : course.price,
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
    amount: webinar.priceMinor,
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
      ? ("isFree" in currentItem && currentItem.isFree ? 0 : "price" in currentItem ? currentItem.price : -1)
      : "priceMinor" in currentItem ? currentItem.priceMinor : -1
    if (currentAmount !== item.amount || currentItem.title !== item.title) throw new ConflictError("The item details changed. Please reload the cart.")

    if (item.type === "course") {
      const enrollment = await tx.courseEnrollment.findUnique({ where: { userId_courseId: { userId: user.id, courseId: item.id } } })
      if (enrollment?.status === "ACTIVE") throw new ConflictError("This course is already assigned to your account.")
    } else {
      const registration = await tx.webinarRegistration.findUnique({ where: { userId_webinarId: { userId: user.id, webinarId: item.id } } })
      if (registration && ["REGISTERED", "ATTENDED"].includes(registration.status)) throw new ConflictError("You are already registered for this webinar.")
    }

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
    razorpayOrderId: razorpayOrder.id,
    amount: item.amount,
    currency: item.currency,
    keyId: config.keyId,
    itemTitle: item.title,
    itemType: item.type,
  }
}

async function fulfillPaidOrder(orderId: string, payment: RazorpayPaymentEntity, signature: string | null) {
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: true, payments: true } })
    if (!order) throw new NotFoundError("Order not found.")
    if (order.status === "REFUNDED") throw new ConflictError("This order has been refunded.")
    if (order.razorpayOrderId !== payment.order_id || order.amount !== payment.amount || order.currency !== payment.currency) {
      throw new ConflictError("Payment details do not match the order.")
    }
    if (order.status === "PAID") {
      if (order.razorpayPaymentId === payment.id) return { paid: true as const, orderId: order.id }
      throw new ConflictError("This order was already paid with a different payment.")
    }
    if (order.status !== "PENDING") throw new ConflictError("This order is no longer payable.")
    if (payment.status !== "captured") return { paid: false as const, orderId: order.id }

    const paymentRow = order.payments.find((entry: Payment) => entry.provider === "RAZORPAY" && entry.providerOrderId === payment.order_id)
    if (!paymentRow) throw new ConflictError("Payment attempt not found.")
    await tx.payment.update({
      where: { id: paymentRow.id },
      data: { providerPaymentId: payment.id, status: "PAID", paidAt: new Date() },
    })
    await tx.order.update({
      where: { id: order.id },
      data: { status: "PAID", razorpayPaymentId: payment.id, razorpaySignature: signature },
    })

    for (const item of order.items as OrderItem[]) {
      if (item.itemType === "RECORDED_COURSE" && item.courseId) {
        const where = { userId_courseId: { userId: order.userId!, courseId: item.courseId } }
        const existing = await tx.courseEnrollment.findUnique({ where })
        if (!existing) {
          await tx.courseEnrollment.create({
            data: { userId: order.userId!, courseId: item.courseId, sourceOrderItemId: item.id, status: "ACTIVE" },
          })
        } else if (existing.status !== "ACTIVE") {
          await tx.courseEnrollment.update({
            where: { id: existing.id },
            data: { status: "ACTIVE", sourceOrderItemId: item.id, startsAt: new Date(), expiresAt: null },
          })
        }
      } else if (item.itemType === "WEBINAR" && item.webinarId) {
        const where = { userId_webinarId: { userId: order.userId!, webinarId: item.webinarId } }
        const existing = await tx.webinarRegistration.findUnique({ where })
        if (!existing) {
          await tx.webinarRegistration.create({
            data: { userId: order.userId!, webinarId: item.webinarId, sourceOrderItemId: item.id, status: "REGISTERED" },
          })
        } else if (!["REGISTERED", "ATTENDED"].includes(existing.status)) {
          await tx.webinarRegistration.update({
            where: { id: existing.id },
            data: { status: "REGISTERED", sourceOrderItemId: item.id, registeredAt: new Date(), cancelledAt: null },
          })
        }
      }
    }
    return { paid: true as const, orderId: order.id }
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
  const order = await prisma.order.findFirst({ where: { id: orderId, userId: user.id } })
  if (!order) throw new NotFoundError("Order not found.")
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
  payload?: { payment?: { entity?: Partial<RazorpayPaymentEntity> } }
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

  return prisma.$transaction(async (tx) => {
    const claim = await tx.paymentWebhookEvent.createMany({
      data: [{ provider: "RAZORPAY", providerEventId: eventId, eventType, status: "processing" }],
      skipDuplicates: true,
    })
    if (claim.count === 0) return { duplicate: true as const }

    if ((eventType === "payment.captured" || eventType === "order.paid") && entity?.id && entity.order_id && Number.isSafeInteger(entity.amount) && entity.currency) {
      const order = await tx.order.findFirst({ where: { razorpayOrderId: entity.order_id } })
      if (order) {
        await fulfillPaidOrderInTransaction(tx, order.id, {
          id: entity.id,
          order_id: entity.order_id,
          amount: entity.amount!,
          currency: entity.currency,
          status: eventType === "order.paid" ? "captured" : "captured",
        })
      }
    }

    await tx.paymentWebhookEvent.update({
      where: { provider_providerEventId: { provider: "RAZORPAY", providerEventId: eventId } },
      data: { status: "processed", processedAt: new Date() },
    })
    return { duplicate: false as const }
  })
}

async function fulfillPaidOrderInTransaction(
  tx: Prisma.TransactionClient,
  orderId: string,
  payment: RazorpayPaymentEntity,
) {
  const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: true, payments: true } })
  if (!order || order.status === "REFUNDED") return
  if (order.razorpayOrderId !== payment.order_id || order.amount !== payment.amount || order.currency !== payment.currency) return
  if (order.status === "PAID") return
  if (order.status !== "PENDING" || payment.status !== "captured" || !order.userId) return

  const paymentRow = order.payments.find((entry) => entry.provider === "RAZORPAY" && entry.providerOrderId === payment.order_id)
  if (!paymentRow) return
  await tx.payment.update({
    where: { id: paymentRow.id },
    data: { providerPaymentId: payment.id, status: "PAID", paidAt: new Date() },
  })
  await tx.order.update({ where: { id: order.id }, data: { status: "PAID", razorpayPaymentId: payment.id } })

  for (const item of order.items) {
    if (item.itemType === "RECORDED_COURSE" && item.courseId) {
      const where = { userId_courseId: { userId: order.userId, courseId: item.courseId } }
      const existing = await tx.courseEnrollment.findUnique({ where })
      if (!existing) {
        await tx.courseEnrollment.create({ data: { userId: order.userId, courseId: item.courseId, sourceOrderItemId: item.id, status: "ACTIVE" } })
      } else if (existing.status !== "ACTIVE") {
        await tx.courseEnrollment.update({ where: { id: existing.id }, data: { status: "ACTIVE", sourceOrderItemId: item.id, startsAt: new Date(), expiresAt: null } })
      }
    } else if (item.itemType === "WEBINAR" && item.webinarId) {
      const where = { userId_webinarId: { userId: order.userId, webinarId: item.webinarId } }
      const existing = await tx.webinarRegistration.findUnique({ where })
      if (!existing) {
        await tx.webinarRegistration.create({ data: { userId: order.userId, webinarId: item.webinarId, sourceOrderItemId: item.id, status: "REGISTERED" } })
      } else if (!["REGISTERED", "ATTENDED"].includes(existing.status)) {
        await tx.webinarRegistration.update({ where: { id: existing.id }, data: { status: "REGISTERED", sourceOrderItemId: item.id, registeredAt: new Date(), cancelledAt: null } })
      }
    }
  }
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
