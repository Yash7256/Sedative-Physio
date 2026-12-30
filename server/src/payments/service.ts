import crypto from "node:crypto"
import Razorpay from "razorpay"
import { classifyCoursePricing } from "../lib/course-pricing.js"
import { prisma } from "../lib/prisma.js"
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  GatewayError,
  NotFoundError,
  UnauthorizedError,
} from "../lib/errors.js"

/**
 * Timing-safe hex string comparison. Returns false if lengths differ.
 */
function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  try {
    return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"))
  } catch {
    return false
  }
}

/**
 * Compute HMAC-SHA256 signature for Razorpay payment verification.
 */
export function computePaymentSignature(secret: string, orderId: string, paymentId: string): string {
  return crypto.createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex")
}

/**
 * Compute HMAC-SHA256 signature for Razorpay webhook verification.
 */
export function computeWebhookSignature(secret: string, rawBody: string): string {
  return crypto.createHmac("sha256", secret).update(rawBody).digest("hex")
}

function getRazorpayClient(): Razorpay {
  const key_id = process.env.RAZORPAY_KEY_ID
  const key_secret = process.env.RAZORPAY_KEY_SECRET

  if (!key_id || !key_secret || key_id.startsWith("rzp_test_...")) {
    console.error("[payments] Gateway credentials are missing or placeholders")
    throw new GatewayError("Payments are temporarily unavailable.")
  }

  return new Razorpay({ key_id, key_secret })
}

export function getPaymentConfig(): { keyId: string } {
  const keyId = process.env.RAZORPAY_KEY_ID
  if (!keyId || keyId.startsWith("rzp_test_...")) {
    console.error("[payments] Gateway key id is missing or a placeholder")
    throw new GatewayError("Payments are temporarily unavailable.")
  }
  return { keyId }
}

/** Readiness probe: a cheap authenticated read, with no order side effects. */
export async function paymentsReachable(env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  const keyId = env.RAZORPAY_KEY_ID
  const keySecret = env.RAZORPAY_KEY_SECRET
  if (!keyId || !keySecret || keyId.startsWith("rzp_test_...")) return false
  try {
    await new Razorpay({ key_id: keyId, key_secret: keySecret }).orders.all({ count: 1 })
    return true
  } catch {
    return false
  }
}

export interface CreateOrderParams {
  courseIds: string[]
  /** This app's `User.id` cuid — required for order creation */
  localUserId: string
  userEmail?: string | null
  userName?: string | null
}

export interface CreateOrderResult {
  orderId: string
  amount: number
  currency: string
  keyId: string
  courseIds: string[]
}

/**
 * Fetch course IDs the given local user is currently enrolled in.
 *
 * Takes `User.id`, not Clerk's id — see `CreateOrderParams`.
 */
export async function getUserEnrollments(localUserId: string): Promise<string[]> {
  if (!localUserId) return []
  // LMS P2+: authoritative access is CourseEnrollment (active, unexpired).
  // The legacy Enrollment table was removed in P7.
  const relational = await prisma.courseEnrollment?.findMany({
    where: {
      userId: localUserId,
      status: "ACTIVE",
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    select: { courseId: true },
  })
  return (relational ?? []).map((e) => e.courseId)
}

export interface GrantedCourseAccess {
  courseEnrollmentId: string
  courseId: string
  courseVersionId: string | null
  status: string
  grantedByUserId: string | null
}

/**
 * Auditable manual grant (LMS P2): records who granted access
 * (`grantedByUserId`) alongside the entitlement itself. Re-granting an
 * existing (user, course) pair reactivates it in place.
 */
export async function grantCourseAccess(
  localUserId: string,
  courseId: string,
  options: { grantedByUserId: string | null; expiresAt?: Date | null },
): Promise<GrantedCourseAccess> {
  const [user, course] = await Promise.all([
    prisma.user.findUnique({ where: { id: localUserId }, select: { id: true } }),
    prisma.course.findUnique({ where: { id: courseId }, select: { id: true } }),
  ])
  if (!user) throw new NotFoundError("User not found.")
  if (!course) throw new NotFoundError("Course not found.")

  const version = await prisma.courseVersion?.findFirst({
    where: { courseId, status: "PUBLISHED" },
    orderBy: { versionNumber: "desc" },
    select: { id: true },
  })

  const row = await prisma.$transaction(async (tx) => {
    const enrollment = await tx.courseEnrollment.upsert({
      where: { userId_courseId: { userId: localUserId, courseId } },
      create: {
        userId: localUserId,
        courseId,
        courseVersionId: version?.id ?? null,
        status: "ACTIVE",
        grantedByUserId: options.grantedByUserId,
        expiresAt: options.expiresAt ?? null,
      },
      update: {
        status: "ACTIVE",
        grantedByUserId: options.grantedByUserId,
        expiresAt: options.expiresAt ?? null,
      },
    })
    return enrollment
  })

  return {
    courseEnrollmentId: row.id,
    courseId: row.courseId,
    courseVersionId: row.courseVersionId,
    status: row.status,
    grantedByUserId: row.grantedByUserId,
  }
}

export interface UserOrderItemSummary {
  id: string
  itemType: string
  courseId: string | null
  batchId: string | null
  productTitleSnapshot: string
  unitPriceMinor: number
  lineTotalMinor: number
}

export interface UserOrder {
  id: string
  amount: number
  currency: string
  status: "PENDING" | "PAID" | "FAILED" | "REFUNDED"
  courseIds: string[]
  items: UserOrderItemSummary[]
  createdAt: string
}

/**
 * The given local user's own orders, newest first.
 *
 * Scoped by primary key rather than by email: `userEmail` is a denormalised
 * mirror kept for order records, and matching on it would let anyone who knows
 * an address read another person's purchase history. Orders placed before the
 * Clerk migration have a null `userId` and belong to nobody, so they are simply
 * absent here.
 */
export async function getUserOrders(localUserId: string): Promise<UserOrder[]> {
  if (!localUserId) return []

  const orders = await prisma.order.findMany({
    where: { userId: localUserId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      amount: true,
      currency: true,
      status: true,
      createdAt: true,
      items: {
        select: {
          id: true,
          itemType: true,
          courseId: true,
          batchId: true,
          productTitleSnapshot: true,
          unitPriceMinor: true,
          lineTotalMinor: true,
        },
      },
    },
  })

  return orders.map((o) => ({
    id: o.id,
    amount: o.amount,
    currency: o.currency,
    status: o.status,
    courseIds: (o.items ?? [])
      .filter((i) => i.itemType === "RECORDED_COURSE" && i.courseId)
      .map((i) => i.courseId as string),
    items: (o.items ?? []).map((item) => ({ ...item })),
    // JSON has no Date; the client formats this for display.
    createdAt: o.createdAt.toISOString(),
  }))
}

/**
 * Create a new Razorpay order or reuse a recently created pending order (within 15 mins).
 */
export async function createRazorpayOrder({
  courseIds,
  localUserId,
  userEmail,
  userName,
}: CreateOrderParams): Promise<CreateOrderResult> {
  if (!Array.isArray(courseIds) || courseIds.length === 0) {
    throw new BadRequestError("At least one courseId is required")
  }

  // Deduplicate incoming IDs
  const dedupedIds = Array.from(new Set(courseIds))

  // Fetch published course records with their active price rows
  const courses = await prisma.course.findMany({
    where: {
      id: { in: dedupedIds },
      status: "PUBLISHED",
    },
    include: {
      prices: { where: { isActive: true }, take: 1, select: { amountMinor: true, currency: true } },
    },
  })

  if (courses.length === 0) {
    throw new NotFoundError("Selected courses were not found or are not published")
  }

  // If count differs, some IDs were unavailable/unpublished
  if (courses.length !== dedupedIds.length) {
    throw new BadRequestError("Some selected courses are unavailable or not published")
  }

  // Use DB-verified IDs from here on
  const verifiedIds = courses.map((c) => c.id)
  const unitPriceOf = (c: (typeof courses)[number]) => c.prices?.[0]?.amountMinor ?? 0
  const kinds = courses.map((c) => classifyCoursePricing({ id: c.id, amountMinor: unitPriceOf(c) }))
  if (kinds.includes("free")) {
    throw new BadRequestError("Free courses must be enrolled through free enrollment.")
  }

  // Guard against duplicate purchase if user is already enrolled
  if (localUserId) {
    const existingEnrollments = await prisma.courseEnrollment?.findMany({
      where: {
        userId: localUserId,
        courseId: { in: verifiedIds },
        status: "ACTIVE",
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      include: { course: { select: { title: true } } },
    })

    if (existingEnrollments && existingEnrollments.length > 0) {
      const titles = existingEnrollments.map((e) => `"${e.course.title}"`).join(", ")
      throw new BadRequestError(
        `You are already enrolled in ${titles}. Please remove from your cart to proceed.`,
      )
    }
  }

  // Server-side price calculation: active CoursePrice rows are the only
  // price source (legacy mirrors were contracted away in P7).
  const totalPaise = courses.reduce((sum, c) => sum + unitPriceOf(c), 0)

  if (totalPaise <= 0) {
    throw new BadRequestError("All selected courses are free. Please use free enrollment.")
  }

  // Pending order deduplication: check if an identical order was created within the last 15 mins
  if (localUserId) {
    const fifteenMinutesAgo = new Date(Date.now() - 15 * 60 * 1000)
    const existingPendingOrder = await prisma.order.findFirst({
      where: {
        userId: localUserId,
        status: "PENDING",
        amount: totalPaise,
        createdAt: { gte: fifteenMinutesAgo },
      },
      include: { items: { select: { courseId: true } } },
    })

    const pendingCourseIds =
      existingPendingOrder?.items
        ?.map((i) => i.courseId)
        .filter((c): c is string => Boolean(c)) ??
      (existingPendingOrder as unknown as { courseIds?: string[] } | null)?.courseIds ??
      []

    if (
      existingPendingOrder &&
      pendingCourseIds.length === verifiedIds.length &&
      pendingCourseIds.every((id) => verifiedIds.includes(id))
    ) {
      return {
        orderId: existingPendingOrder.razorpayOrderId,
        amount: existingPendingOrder.amount,
        currency: existingPendingOrder.currency,
        keyId: process.env.RAZORPAY_KEY_ID ?? "",
        courseIds: pendingCourseIds,
      }
    }
  }

  const razorpay = getRazorpayClient()
  const keyId = process.env.RAZORPAY_KEY_ID ?? ""
  const receipt = `rcpt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`.slice(0, 40)

  const razorpayOrder = await razorpay.orders.create({
    amount: totalPaise,
    currency: "INR",
    receipt,
    notes: {
      courseIds: verifiedIds.join(","),
      userId: localUserId ?? "",
      userEmail: userEmail ?? "",
    },
  })

  await prisma.$transaction(async (tx) => {
    const created = await tx.order.create({
      data: {
        userId: localUserId ?? null,
        userEmail: userEmail ?? null,
        userName: userName ?? null,
        amount: totalPaise,
        currency: "INR",
        status: "PENDING",
        razorpayOrderId: razorpayOrder.id,
      },
    })
    // Relational items are the fulfilment source of truth (P2 on).
    if (tx.orderItem?.createMany) {
      await tx.orderItem.createMany({
        data: courses.map((c) => ({
          orderId: created.id,
          itemType: "RECORDED_COURSE" as const,
          courseId: c.id,
          batchId: null,
          productTitleSnapshot: c.title,
          unitPriceMinor: unitPriceOf(c),
          currency: c.prices?.[0]?.currency ?? "INR",
          quantity: 1,
          lineTotalMinor: unitPriceOf(c),
        })),
      })
    }
  })

  return {
    orderId: razorpayOrder.id,
    amount: Number(razorpayOrder.amount),
    currency: razorpayOrder.currency,
    keyId,
    courseIds: verifiedIds,
  }
}

export interface VerifyPaymentParams {
  razorpay_order_id: string
  razorpay_payment_id: string
  razorpay_signature: string
  /** This app's `User.id` cuid, resolved by the route. See `CreateOrderParams`. */
  localUserId?: string | null
}

export interface VerifyPaymentResult {
  success: boolean
  orderId: string
  razorpayOrderId: string
  razorpayPaymentId: string
  enrolledCount: number
}

/** Minimal transactional surface used by the payment state machine. */
interface PaymentTx {
  order: {
    updateMany(args: {
      where: { id: string; status: { in: string[] } }
      data: Record<string, unknown>
    }): Promise<{ count: number }>
    findFirst(args: {
      where: { id: string }
      select: { status: true }
    }): Promise<{ status: string } | null>
  }
  enrollment: {
    upsert(args: unknown): Promise<unknown>
  }
  // LMS P2 relational fulfilment surface. Optional in the interface so
  // pre-P2 mocked transactions (which only script order/enrollment) keep
  // working through the legacy courseIds fallback in `fulfilPaidOrder`.
  orderItem?: {
    findMany(args: unknown): Promise<Array<{ id: string; itemType: string; courseId: string | null; batchId?: string | null }>>
  }
  courseVersion?: {
    findFirst(args: unknown): Promise<{ id: string } | null>
  }
  courseEnrollment?: {
    upsert(args: unknown): Promise<unknown>
  }
  payment?: {
    upsert(args: unknown): Promise<unknown>
  }
}

interface PayableOrder {
  id: string
  userId: string | null
  amount?: number
  razorpayOrderId?: string
}

async function enrolledCountFor(order: PayableOrder): Promise<number> {
  const items = await prisma.orderItem?.findMany({
    where: { orderId: order.id },
    select: { id: true },
  })
  if (items && items.length > 0) return items.length
  return (order as unknown as { courseIds?: string[] }).courseIds?.length ?? 0
}

async function upsertEnrollments(tx: PaymentTx, order: PayableOrder, userId: string | null): Promise<void> {
  if (!userId) return
  // Pre-contract compat shim: orders created before the P2 backfill have
  // OrderItem rows, so this path only fires for in-memory fixtures. The
  // column no longer exists on the real schema.
  const legacyCourseIds = (order as unknown as { courseIds?: string[] }).courseIds ?? []
  for (const courseId of legacyCourseIds) {
    await tx.courseEnrollment?.upsert({
      where: { userId_courseId: { userId, courseId } },
      create: { userId, courseId, status: "ACTIVE" },
      update: {},
    })
    await tx.enrollment?.upsert({
      where: { userId_courseId: { userId, courseId } },
      create: { userId, courseId },
      update: {},
    })
  }
}

/**
 * Relational fulfilment (LMS P2+): when the order has OrderItems, each
 * recorded-course item creates/keeps a `CourseEnrollment` pinned to the
 * course version active at fulfilment and sourced by the item (the unique
 * `sourceOrderItemId` makes webhook/verify replays idempotent), and records
 * the `Payment`. Orders without items (only possible for pre-P2 fixtures;
 * the P2 migration backfills items for every real order) keep a narrow
 * compat shim in `upsertEnrollments`.
 */
async function fulfilPaidOrder(
  tx: PaymentTx,
  order: PayableOrder,
  userId: string | null,
  paymentId: string | null,
): Promise<void> {
  if (!userId) return

  const items = (await tx.orderItem?.findMany({
    where: { orderId: order.id },
    select: { id: true, itemType: true, courseId: true, batchId: true },
  })) ?? []

  if (items.length === 0) {
    await upsertEnrollments(tx, order, userId)
    return
  }

  for (const item of items) {
    if (item.itemType === "LIVE_BATCH" && item.batchId) {
      // LMS P3: transactional seat allocation lives with the batches
      // service; imported lazily to keep the payment state machine free of
      // a static cycle (batches checkout imports this module's neighbours).
      const { fulfilBatchOrderItem } = await import("../batches/service.js")
      await fulfilBatchOrderItem(tx as unknown as Parameters<typeof fulfilBatchOrderItem>[0], {
        userId,
        itemId: item.id,
        batchId: item.batchId,
      })
      continue
    }
    if (item.itemType !== "RECORDED_COURSE" || !item.courseId) continue
    const version = await tx.courseVersion?.findFirst({
      where: { courseId: item.courseId, status: "PUBLISHED" },
      orderBy: { versionNumber: "desc" },
      select: { id: true },
    })
    await tx.courseEnrollment?.upsert({
      where: { sourceOrderItemId: item.id },
      create: {
        userId,
        courseId: item.courseId,
        courseVersionId: version?.id ?? null,
        sourceOrderItemId: item.id,
        status: "ACTIVE",
      },
      // Never resurrect a revoked entitlement on replay: update is a no-op.
      update: {},
    })
    await tx.enrollment?.upsert({
      where: { userId_courseId: { userId, courseId: item.courseId } },
      create: { userId, courseId: item.courseId },
      update: {},
    })
  }

  if (paymentId && tx.payment?.upsert) {
    await tx.payment.upsert({
      where: { provider_providerPaymentId: { provider: "RAZORPAY", providerPaymentId: paymentId } },
      create: {
        orderId: order.id,
        provider: "RAZORPAY",
        providerPaymentId: paymentId,
        providerOrderId: order.razorpayOrderId ?? "",
        amountMinor: order.amount ?? 0,
        currency: "INR",
        status: "PAID",
        paidAt: new Date(),
      },
      update: { status: "PAID", paidAt: new Date() },
    })
  }
}

/**
 * The only place that writes `status: "PAID"`. The conditional update makes
 * PENDING/FAILED -> PAID atomic and makes REFUNDED terminal: a replayed verify
 * or a late webhook can never resurrect a refunded order.
 */
async function markOrderPaid(
  tx: PaymentTx,
  order: PayableOrder,
  fields: Record<string, unknown>,
): Promise<boolean> {
  const { count } = await tx.order.updateMany({
    where: { id: order.id, status: { in: ["PENDING", "FAILED"] } },
    data: { status: "PAID", ...fields },
  })

  const paymentId = typeof fields.razorpayPaymentId === "string" ? fields.razorpayPaymentId : null

  if (count === 1) {
    await fulfilPaidOrder(tx, order, order.userId, paymentId)
    return true
  }

  // Lost the race with a concurrent verify: PAID is idempotent (repair missing
  // enrollments only), REFUNDED refuses.
  const current = await tx.order.findFirst({ where: { id: order.id }, select: { status: true } })
  if (current?.status === "PAID") {
    await fulfilPaidOrder(tx, order, order.userId, paymentId)
    return true
  }
  return false
}

/**
 * Verify Razorpay payment signature and execute atomic enrollment transaction.
 */
export async function verifyRazorpayPayment({
  razorpay_order_id,
  razorpay_payment_id,
  razorpay_signature,
  localUserId,
}: VerifyPaymentParams): Promise<VerifyPaymentResult> {
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    throw new BadRequestError("Missing required Razorpay payment verification fields")
  }

  const secret = process.env.RAZORPAY_KEY_SECRET ?? ""
  if (!secret) {
    console.error("[payments] Gateway secret is missing")
    throw new GatewayError("Payments are temporarily unavailable.")
  }

  const generatedSignature = computePaymentSignature(secret, razorpay_order_id, razorpay_payment_id)

  if (!safeEqualHex(generatedSignature, razorpay_signature)) {
    throw new BadRequestError("Invalid payment signature")
  }

  const order = await prisma.order.findUnique({
    where: { razorpayOrderId: razorpay_order_id },
  })

  if (!order) {
    throw new NotFoundError("Order not found")
  }

  // Strict ownership check
  if (!localUserId) {
    throw new UnauthorizedError("Please sign in to verify payment")
  }
  if (order.userId && order.userId !== localUserId) {
    throw new ForbiddenError("Order belongs to another user account")
  }
  if (!order.userId) {
    throw new ForbiddenError("This legacy order has no owner; please contact support")
  }

  if (order.status === "REFUNDED") {
    throw new ConflictError("This order was refunded.")
  }

  // Idempotency: a PAID order keeps its row untouched; only missing
  // enrollments are repaired.
  if (order.status === "PAID") {
    await prisma.$transaction(async (tx) => {
      await fulfilPaidOrder(tx as unknown as PaymentTx, order, order.userId as string, razorpay_payment_id)
    })
    return {
      success: true,
      orderId: order.id,
      razorpayOrderId: razorpay_order_id,
      razorpayPaymentId: order.razorpayPaymentId ?? razorpay_payment_id,
      enrolledCount: await enrolledCountFor(order),
    }
  }

  const paid = await prisma.$transaction(async (tx) => {
    return markOrderPaid(tx as unknown as PaymentTx, order, {
      razorpayPaymentId: razorpay_payment_id,
      razorpaySignature: razorpay_signature,
      userId: order.userId,
    })
  })

  if (!paid) {
    throw new ConflictError("This order was refunded.")
  }

  return {
    success: true,
    orderId: order.id,
    razorpayOrderId: razorpay_order_id,
    razorpayPaymentId: razorpay_payment_id,
    enrolledCount: await enrolledCountFor(order),
  }
}

interface RazorpayWebhookPayload {
  event: string
  payload?: {
    order?: { entity?: { id: string; amount?: number; currency?: string } }
    payment?: { entity?: { id: string; order_id?: string; amount?: number; currency?: string } }
    refund?: { entity?: { id: string; payment_id?: string; amount?: number } }
  }
}

type RazorpayWebhookResult = { received: boolean; processed: boolean; event: string; duplicate?: boolean }

/**
 * Idempotency ledger claim for Razorpay deliveries (LMS P2), mirroring the
 * Clerk ledger: insert a `processing` row keyed by delivery id before any
 * side effect; duplicates are acknowledged without re-executing. Returns
 * "duplicate" only for an already-processed (or in-flight) delivery.
 * Guarded optional so pre-P2 mocked Prisma fixtures keep working.
 */
async function claimPaymentWebhookEvent(
  providerEventId: string,
  eventType: string,
): Promise<"claimed" | "duplicate" | "none"> {
  const ledger = prisma.paymentWebhookEvent
  if (!ledger) return "none"
  try {
    await ledger.create({ data: { provider: "RAZORPAY", providerEventId, eventType, status: "processing" } })
    return "claimed"
  } catch (err) {
    if (!(typeof err === "object" && err !== null && "code" in err && (err as { code?: unknown }).code === "P2002")) throw err
  }
  const existing = await ledger.findUnique({
    where: { provider_providerEventId: { provider: "RAZORPAY", providerEventId } },
    select: { status: true, updatedAt: true },
  })
  if (!existing) throw new Error("Payment webhook delivery record disappeared during claim.")
  if (existing.status === "failed") {
    const { count } = await ledger.updateMany({
      where: { provider: "RAZORPAY", providerEventId, status: "failed" },
      data: { status: "processing", errorName: null, processedAt: null, updatedAt: new Date() },
    })
    return count === 1 ? "claimed" : "duplicate"
  }
  if (
    existing.status === "processing" &&
    existing.updatedAt instanceof Date &&
    Date.now() - existing.updatedAt.getTime() > 10 * 60 * 1000
  ) {
    const { count } = await ledger.updateMany({
      where: {
        provider: "RAZORPAY",
        providerEventId,
        status: "processing",
        updatedAt: { lt: new Date(Date.now() - 10 * 60 * 1000) },
      },
      data: { status: "processing", errorName: null, updatedAt: new Date() },
    })
    return count === 1 ? "claimed" : "duplicate"
  }
  return "duplicate"
}

/**
 * Handle incoming webhooks from Razorpay (e.g. order.paid, payment.captured).
 * Signature verification happens before the idempotency claim; a duplicate
 * delivery of an already-processed event is acknowledged without running
 * fulfilment again.
 */
export async function processRazorpayWebhook({
  rawBody,
  signature,
  eventId,
}: {
  rawBody: string
  signature: string
  eventId?: string
}): Promise<RazorpayWebhookResult> {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET
  if (!secret) {
    console.error("[webhook] Gateway webhook secret is missing")
    throw new GatewayError("Webhook verification is temporarily unavailable.")
  }

  const expectedSignature = computeWebhookSignature(secret, rawBody)

  if (!safeEqualHex(expectedSignature, signature)) {
    throw new BadRequestError("Invalid webhook signature")
  }

  const payload = JSON.parse(rawBody) as RazorpayWebhookPayload
  const event = payload.event

  const providerEventId =
    eventId && eventId.length > 0
      ? eventId
      : `${event}:${payload.payload?.order?.entity?.id ?? payload.payload?.payment?.entity?.order_id ?? payload.payload?.refund?.entity?.payment_id ?? "unknown"}:${payload.payload?.payment?.entity?.id ?? payload.payload?.refund?.entity?.id ?? ""}`.slice(0, 255)
  const claim = await claimPaymentWebhookEvent(providerEventId, event)
  if (claim === "duplicate") {
    return { received: true, processed: false, event, duplicate: true }
  }

  try {
    const result = await dispatchRazorpayWebhookEvent(event, payload)
    await prisma.paymentWebhookEvent?.updateMany({
      where: { provider: "RAZORPAY", providerEventId },
      data: { status: "processed", processedAt: new Date(), errorName: null },
    })
    return result
  } catch (err) {
    await prisma.paymentWebhookEvent?.updateMany({
      where: { provider: "RAZORPAY", providerEventId },
      data: { status: "failed", errorName: err instanceof Error ? err.name : "Unknown" },
    })
    throw err
  }
}

/**
 * Records a Refund row for a processed refund webhook. Idempotent by
 * provider refund id. Skipped silently when no Payment row exists yet
 * (legacy orders predating Payment records) — the FK requires a payment.
 */
async function recordRefund(
  razorpayPaymentId: string | undefined,
  refundEntity: { id?: string; amount?: number } | undefined,
): Promise<void> {
  if (!prisma.payment || !prisma.refund || !razorpayPaymentId || refundEntity?.amount === undefined) return
  const payment = await prisma.payment.findFirst({
    where: { provider: "RAZORPAY", providerPaymentId: razorpayPaymentId },
    select: { id: true },
  })
  if (!payment) return
  await prisma.refund.upsert({
    where: { providerRefundId: refundEntity.id ?? `missing_${razorpayPaymentId}` },
    create: {
      paymentId: payment.id,
      amountMinor: refundEntity.amount,
      currency: "INR",
      status: "PROCESSED",
      providerRefundId: refundEntity.id ?? null,
      processedAt: new Date(),
    },
    update: { status: "PROCESSED", amountMinor: refundEntity.amount, processedAt: new Date() },
  })
}

async function dispatchRazorpayWebhookEvent(
  event: string,
  payload: RazorpayWebhookPayload,
): Promise<RazorpayWebhookResult> {

  // ── order.paid / payment.captured ───────────────────────────────────────
  if (event === "order.paid" || event === "payment.captured") {
    const razorpayOrderId =
      payload.payload?.order?.entity?.id ?? payload.payload?.payment?.entity?.order_id
    const razorpayPaymentId = payload.payload?.payment?.entity?.id
    const paymentAmount = payload.payload?.payment?.entity?.amount ?? payload.payload?.order?.entity?.amount
    const currency = payload.payload?.payment?.entity?.currency ?? payload.payload?.order?.entity?.currency

    if (!razorpayOrderId) {
      return { received: true, processed: false, event }
    }

    const order = await prisma.order.findUnique({
      where: { razorpayOrderId },
    })

    if (!order) {
      return { received: true, processed: false, event }
    }

    // Amount and currency validation
    if (paymentAmount !== undefined && paymentAmount !== order.amount) {
      console.error(
        `[webhook] Amount mismatch for order ${razorpayOrderId}: expected ${order.amount}, got ${paymentAmount}`,
      )
      return { received: true, processed: false, event }
    }

    if (currency !== undefined && currency !== "INR") {
      console.error(`[webhook] Non-INR currency for order ${razorpayOrderId}: ${currency}`)
      return { received: true, processed: false, event }
    }

    if (order.status === "REFUNDED") {
      return { received: true, processed: false, event }
    }
    if (order.status === "PAID") {
      return { received: true, processed: true, event }
    }

    const paid = await prisma.$transaction(async (tx) => {
      return markOrderPaid(tx as unknown as PaymentTx, order, {
        razorpayPaymentId: razorpayPaymentId ?? order.razorpayPaymentId,
      })
    })

    return { received: true, processed: paid, event }
  }

  // ── payment.failed ───────────────────────────────────────────────────────
  if (event === "payment.failed") {
    const razorpayOrderId = payload.payload?.payment?.entity?.order_id

    if (!razorpayOrderId) {
      return { received: true, processed: false, event }
    }

    const order = await prisma.order.findUnique({
      where: { razorpayOrderId },
    })

    if (!order) {
      return { received: true, processed: false, event }
    }

    // Never overwrite a PAID order
    if (order.status !== "PENDING") {
      return { received: true, processed: false, event }
    }

    await prisma.order.update({
      where: { id: order.id },
      data: { status: "FAILED" },
    })

    return { received: true, processed: true, event }
  }

  // ── refund.processed ─────────────────────────────────────────────────────
  if (event === "refund.processed") {
    const razorpayPaymentId = payload.payload?.refund?.entity?.payment_id
    const refundAmount = payload.payload?.refund?.entity?.amount
    const orderEntityId = payload.payload?.payment?.entity?.order_id

    if (!razorpayPaymentId && !orderEntityId) {
      return { received: true, processed: false, event }
    }

    // Find order by payment ID or order ID
    const order = await (orderEntityId
      ? prisma.order.findUnique({ where: { razorpayOrderId: orderEntityId } })
      : prisma.order.findFirst({ where: { razorpayPaymentId } }))

    if (!order) {
      return { received: true, processed: false, event }
    }

    if (order.status === "REFUNDED") {
      return { received: true, processed: false, event }
    }

    const isFullRefund = refundAmount !== undefined && refundAmount >= order.amount
    if (!isFullRefund) {
      // Partial refund: access is preserved by policy; record it and log.
      await recordRefund(razorpayPaymentId, payload.payload?.refund?.entity)
      console.log(
        `[webhook] Partial refund for order ${order.id}: refunded ${refundAmount ?? "unknown"} of ${order.amount}. Status unchanged.`,
      )
      return { received: true, processed: true, event }
    }

    if (order.status === "PAID") {
      // Full refund: mark REFUNDED, revoke (never delete) the relational
      // enrollments, and remove the legacy mirrors — atomically.
      const itemRows = (await prisma.orderItem?.findMany({
        where: { orderId: order.id },
        select: { courseId: true },
      })) ?? []
      const refundedCourseIds = Array.from(
        new Set([
          ...(((order as unknown as { courseIds?: string[] }).courseIds) ?? []),
          ...itemRows.map((i) => i.courseId).filter((c): c is string => Boolean(c)),
        ]),
      )
      await recordRefund(razorpayPaymentId, payload.payload?.refund?.entity)
      await prisma.$transaction(async (tx) => {
        await tx.order.update({
          where: { id: order.id },
          data: { status: "REFUNDED" },
        })

        if (order.userId) {
          await tx.courseEnrollment?.updateMany({
            where: { userId: order.userId, courseId: { in: refundedCourseIds } },
            data: { status: "REVOKED" },
          })
        }
      })
      return { received: true, processed: true, event }
    }

    // A refund implies a prior capture even if its webhook arrived first.
    // Move PENDING/FAILED straight to the terminal REFUNDED state and create
    // no enrollments (decision D2).
    const refunded = await prisma.$transaction(async (tx) => {
      const { count } = await tx.order.updateMany({
        where: { id: order.id, status: { in: ["PENDING", "FAILED"] } },
        data: { status: "REFUNDED" },
      })
      return count === 1
    })

    return { received: true, processed: refunded, event }
  }

  return { received: true, processed: false, event }
}

export interface FreeEnrollParams {
  courseIds: string[]
  /** This app's `User.id` cuid, resolved by the route. See `CreateOrderParams`. */
  localUserId: string
}

export async function enrollFreeCourses({
  courseIds,
  localUserId,
}: FreeEnrollParams): Promise<{ success: boolean; enrolledCount: number }> {
  if (!localUserId) {
    throw new UnauthorizedError("You must be logged in to enroll")
  }

  if (!Array.isArray(courseIds) || courseIds.length === 0) {
    throw new BadRequestError("At least one courseId is required")
  }

  const courses = await prisma.course.findMany({
    where: {
      id: { in: courseIds },
      status: "PUBLISHED",
    },
    include: {
      prices: { where: { isActive: true }, take: 1, select: { amountMinor: true } },
    },
  })

  if (courses.length === 0) {
    throw new NotFoundError("No matching courses found")
  }

  const kinds = courses.map((c) =>
    classifyCoursePricing({ id: c.id, amountMinor: c.prices?.[0]?.amountMinor ?? 0 }),
  )
  if (kinds.includes("paid")) {
    throw new BadRequestError("One or more selected courses are not free")
  }

  // Atomic transaction
  await prisma.$transaction(async (tx) => {
    for (const course of courses) {
      // LMS P2: the relational entitlement. No
      // OrderItem exists for free enrolment (sourceOrderItemId stays null);
      // uniqueness is enforced by (userId, courseId).
      const version = await tx.courseVersion?.findFirst({
        where: { courseId: course.id, status: "PUBLISHED" },
        orderBy: { versionNumber: "desc" },
        select: { id: true },
      })
      await tx.courseEnrollment?.upsert({
        where: { userId_courseId: { userId: localUserId, courseId: course.id } },
        create: {
          userId: localUserId,
          courseId: course.id,
          courseVersionId: version?.id ?? null,
          status: "ACTIVE",
        },
        update: {},
      })
    }
  })

  return {
    success: true,
    enrolledCount: courses.length,
  }
}
