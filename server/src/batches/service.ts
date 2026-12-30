import Razorpay from "razorpay"

import { BadRequestError, ConflictError, ForbiddenError, GatewayError, NotFoundError } from "../lib/errors.js"
import { prisma } from "../lib/prisma.js"

/**
 * LMS P3 live batches: scheduling, instructor assignment, included/paid
 * registration with transactional seat allocation, sessions and attendance.
 * Recorded-course access never auto-registers a student into a batch —
 * included access requires an explicit offer and a registration request.
 */

const SEAT_HOLDING_STATUSES = ["PENDING", "ACTIVE"] as const

export interface CreateBatchInput {
  courseId: string
  courseVersionId: string
  name: string
  code: string
  startsAt: Date
  endsAt: Date
  timezone?: string
  capacity?: number | null
  priceMinor?: number
  currency?: string
  enrollmentOpensAt: Date
  enrollmentClosesAt: Date
  status?: "SCHEDULED" | "ONGOING"
}

export async function createBatch(input: CreateBatchInput) {
  if (!(input.endsAt > input.startsAt)) {
    throw new BadRequestError("Batch end date must be after its start date.")
  }
  if (!(input.enrollmentClosesAt >= input.enrollmentOpensAt)) {
    throw new BadRequestError("Enrollment must close at or after it opens.")
  }
  if (input.capacity !== undefined && input.capacity !== null && (!Number.isInteger(input.capacity) || input.capacity <= 0)) {
    throw new BadRequestError("Batch capacity must be a positive integer (or null for unlimited).")
  }
  const priceMinor = input.priceMinor ?? 0
  if (!Number.isInteger(priceMinor) || priceMinor < 0) {
    throw new BadRequestError("Batch price must be a non-negative integer amount in minor units.")
  }

  const [course, version] = await Promise.all([
    prisma.course.findUnique({ where: { id: input.courseId }, select: { id: true } }),
    prisma.courseVersion.findUnique({
      where: { id: input.courseVersionId },
      select: { id: true, courseId: true },
    }),
  ])
  if (!course) throw new NotFoundError("Course not found.")
  if (!version) throw new NotFoundError("Course version not found.")
  if (version.courseId !== input.courseId) {
    throw new BadRequestError("Course version does not belong to the selected course.")
  }

  try {
    return await prisma.courseBatch.create({
      data: {
        courseId: input.courseId,
        courseVersionId: input.courseVersionId,
        name: input.name,
        code: input.code,
        status: input.status ?? "DRAFT",
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        timezone: input.timezone ?? "Asia/Kolkata",
        capacity: input.capacity ?? null,
        priceMinor,
        currency: input.currency ?? "INR",
        enrollmentOpensAt: input.enrollmentOpensAt,
        enrollmentClosesAt: input.enrollmentClosesAt,
      },
    })
  } catch (err) {
    if (isUniqueViolation(err)) throw new ConflictError("A batch with this code already exists.")
    throw err
  }
}

export async function assignBatchInstructor(batchId: string, instructorId: string, role = "INSTRUCTOR") {
  const [batch, tutor] = await Promise.all([
    prisma.courseBatch.findUnique({ where: { id: batchId }, select: { id: true } }),
    prisma.tutor.findUnique({ where: { id: instructorId }, select: { id: true } }),
  ])
  if (!batch) throw new NotFoundError("Batch not found.")
  if (!tutor) throw new NotFoundError("Instructor not found.")
  try {
    return await prisma.batchInstructor.create({ data: { batchId, instructorId, role } })
  } catch (err) {
    if (isUniqueViolation(err)) throw new ConflictError("Instructor is already assigned to this batch.")
    throw err
  }
}

const PUBLIC_BATCH_SELECT = {
  id: true,
  courseId: true,
  courseVersionId: true,
  name: true,
  code: true,
  status: true,
  startsAt: true,
  endsAt: true,
  timezone: true,
  capacity: true,
  priceMinor: true,
  currency: true,
  enrollmentOpensAt: true,
  enrollmentClosesAt: true,
} as const

export async function listPublicBatches() {
  return prisma.courseBatch.findMany({
    where: { status: { in: ["SCHEDULED", "ONGOING"] } },
    orderBy: [{ startsAt: "asc" }],
    select: PUBLIC_BATCH_SELECT,
  })
}

export async function listBatchesForCourse(courseId: string) {
  return prisma.courseBatch.findMany({
    where: { courseId, status: { in: ["SCHEDULED", "ONGOING"] } },
    orderBy: [{ startsAt: "asc" }],
    select: PUBLIC_BATCH_SELECT,
  })
}

export async function getPublicBatch(batchId: string) {
  return prisma.courseBatch.findFirst({
    where: { id: batchId, status: { in: ["SCHEDULED", "ONGOING"] } },
    select: PUBLIC_BATCH_SELECT,
  })
}

type BatchRow = {
  id: string
  courseId: string
  status: string
  capacity: number | null
  enrollmentOpensAt: Date
  enrollmentClosesAt: Date
}

function assertBatchAccepting(batch: BatchRow, now = new Date()): void {
  if (batch.status === "CANCELLED" || batch.status === "COMPLETED" || batch.status === "ARCHIVED") {
    throw new BadRequestError("This batch is not accepting enrollments.")
  }
  if (batch.status !== "SCHEDULED" && batch.status !== "ONGOING") {
    throw new BadRequestError("This batch is not accepting enrollments.")
  }
  if (now < batch.enrollmentOpensAt) {
    throw new BadRequestError("Enrollment for this batch has not opened yet.")
  }
  if (now > batch.enrollmentClosesAt) {
    throw new BadRequestError("Enrollment for this batch has closed.")
  }
}

async function seatCount(tx: BatchTx, batchId: string): Promise<number> {
  return tx.batchEnrollment.count({
    where: { batchId, status: { in: [...SEAT_HOLDING_STATUSES] } },
  })
}

function assertSeatsAvailable(batch: BatchRow, taken: number): void {
  if (batch.capacity !== null && taken >= batch.capacity) {
    throw new ConflictError("This batch is full.")
  }
}

/**
 * Serializes seat allocation per batch: locking the batch row inside the
 * caller's transaction makes count-then-insert atomic against concurrent
 * registrations/fulfilments.
 */
async function lockBatchRow(tx: BatchTx, batchId: string): Promise<void> {
  if (tx.$queryRaw) {
    await tx.$queryRaw`SELECT "id" FROM "CourseBatch" WHERE "id" = ${batchId} FOR UPDATE`
  }
}

interface BatchTx {
  $queryRaw?: <T = unknown>(query: TemplateStringsArray, ...values: unknown[]) => Promise<T>
  courseBatch: { findUnique(args: unknown): Promise<BatchRow | null> }
  batchEnrollment: {
    count(args: unknown): Promise<number>
    upsert(args: unknown): Promise<unknown>
    findFirst(args: unknown): Promise<unknown>
  }
}

export async function registerForIncludedBatch(userId: string, batchId: string) {
  return prisma.$transaction(async (tx) => {
    const batchTx = tx as unknown as BatchTx
    await lockBatchRow(batchTx, batchId)

    const batch = await batchTx.courseBatch.findUnique({ where: { id: batchId } })
    if (!batch) throw new NotFoundError("Batch not found.")
    assertBatchAccepting(batch)

    const courseEnrollment = await tx.courseEnrollment.findFirst({
      where: {
        userId,
        courseId: batch.courseId,
        status: "ACTIVE",
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      select: { id: true },
    })
    if (!courseEnrollment) {
      throw new ForbiddenError("An active recorded-course enrollment is required for included batch registration.")
    }

    const now = new Date()
    const offer = await tx.courseBatchOffer.findFirst({
      where: {
        courseId: batch.courseId,
        batchId,
        offerType: "INCLUDED",
        OR: [{ eligibilityStartsAt: null }, { eligibilityStartsAt: { lte: now } }],
        AND: [{ OR: [{ eligibilityEndsAt: null }, { eligibilityEndsAt: { gte: now } }] }],
      },
      select: { id: true },
    })
    if (!offer) {
      throw new BadRequestError("No currently eligible included-batch offer exists for this course and batch.")
    }

    assertSeatsAvailable(batch, await seatCount(batchTx, batchId))

    try {
      return await tx.batchEnrollment.create({
        data: {
          userId,
          batchId,
          status: "ACTIVE",
          accessSource: "INCLUDED_WITH_COURSE",
          sourceCourseEnrollmentId: courseEnrollment.id,
        },
      })
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictError("You are already registered for this batch.")
      throw err
    }
  })
}

/**
 * Paid fulfilment hook used by the payments state machine: allocates a seat
 * transactionally (batch row locked) and creates the PAID BatchEnrollment
 * keyed by the source order item, so webhook replays cannot duplicate it.
 */
export async function fulfilBatchOrderItem(
  tx: BatchTx,
  input: { userId: string; itemId: string; batchId: string },
) {
  await lockBatchRow(tx, input.batchId)
  const batch = await tx.courseBatch.findUnique({ where: { id: input.batchId } })
  if (!batch) throw new NotFoundError("Batch not found.")
  assertBatchAccepting(batch)
  assertSeatsAvailable(batch, await seatCount(tx, input.batchId))

  try {
    return await tx.batchEnrollment.upsert({
      where: { sourceOrderItemId: input.itemId },
      create: {
        userId: input.userId,
        batchId: input.batchId,
        status: "ACTIVE",
        accessSource: "PAID",
        sourceOrderItemId: input.itemId,
      },
      update: {},
    })
  } catch (err) {
    if (isUniqueViolation(err)) throw new ConflictError("You are already registered for this batch.")
    throw err
  }
}

export async function createPaidBatchOrder(
  localUserId: string,
  batchId: string,
  contact: { userEmail?: string | null; userName?: string | null },
) {
  const batch = await prisma.courseBatch.findUnique({
    where: { id: batchId },
    select: { id: true, courseId: true, name: true, status: true, capacity: true, priceMinor: true, currency: true, enrollmentOpensAt: true, enrollmentClosesAt: true },
  })
  if (!batch) throw new NotFoundError("Batch not found.")
  assertBatchAccepting(batch)
  if (batch.priceMinor <= 0) {
    throw new BadRequestError("This batch has no direct purchase price; use included registration or contact support.")
  }
  assertSeatsAvailable(batch, await seatCount(prisma as unknown as BatchTx, batchId))

  const existing = await prisma.batchEnrollment.findFirst({
    where: { userId: localUserId, batchId },
    select: { id: true },
  })
  if (existing) throw new ConflictError("You are already registered for this batch.")

  const keyId = process.env.RAZORPAY_KEY_ID ?? ""
  const secret = process.env.RAZORPAY_KEY_SECRET ?? ""
  if (!keyId || !secret) {
    console.error("[batches] Gateway configuration is missing")
    throw new GatewayError("Payments are temporarily unavailable.")
  }
  const razorpay = new Razorpay({ key_id: keyId, key_secret: secret })
  const receipt = `rcptb_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`.slice(0, 40)
  const razorpayOrder = await razorpay.orders.create({
    amount: batch.priceMinor,
    currency: batch.currency,
    receipt,
    notes: { batchId, userId: localUserId },
  })

  await prisma.$transaction(async (tx) => {
    const order = await tx.order.create({
      data: {
        userId: localUserId,
        userEmail: contact.userEmail ?? null,
        userName: contact.userName ?? null,
        amount: batch.priceMinor,
        currency: batch.currency,
        status: "PENDING",
        razorpayOrderId: razorpayOrder.id,
        courseIds: [],
      },
    })
    await tx.orderItem.create({
      data: {
        orderId: order.id,
        itemType: "LIVE_BATCH",
        batchId,
        productTitleSnapshot: batch.name,
        unitPriceMinor: batch.priceMinor,
        currency: batch.currency,
        quantity: 1,
        lineTotalMinor: batch.priceMinor,
      },
    })
  })

  return {
    orderId: razorpayOrder.id,
    amount: Number(razorpayOrder.amount),
    currency: razorpayOrder.currency,
    keyId,
    batchId,
  }
}

export async function getMyBatchEnrollments(userId: string) {
  return prisma.batchEnrollment.findMany({
    where: { userId },
    orderBy: [{ enrolledAt: "desc" }],
    select: {
      id: true,
      batchId: true,
      status: true,
      accessSource: true,
      enrolledAt: true,
      batch: { select: { name: true, startsAt: true, endsAt: true, status: true } },
    },
  })
}

export async function createLiveSession(
  batchId: string,
  input: { title: string; description?: string | null; startsAt: Date; endsAt: Date; timezone?: string; meetingProvider?: string | null; meetingReference?: string | null },
) {
  if (!(input.endsAt > input.startsAt)) {
    throw new BadRequestError("Session end must be after its start.")
  }
  const batch = await prisma.courseBatch.findUnique({ where: { id: batchId }, select: { id: true } })
  if (!batch) throw new NotFoundError("Batch not found.")
  return prisma.liveSession.create({
    data: {
      batchId,
      title: input.title,
      description: input.description ?? null,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      timezone: input.timezone ?? "Asia/Kolkata",
      meetingProvider: input.meetingProvider ?? null,
      meetingReference: input.meetingReference ?? null,
    },
  })
}

/**
 * Sessions (including meeting references) are visible only to enrolled
 * students of the batch. Instructor access is resolved by the router layer
 * when a Clerk-to-Tutor mapping exists; until then instructors act through
 * the admin allowlist paths only.
 */
export async function listBatchSessionsForUser(batchId: string, userId: string) {
  const batch = await prisma.courseBatch.findUnique({ where: { id: batchId }, select: { id: true } })
  if (!batch) throw new NotFoundError("Batch not found.")
  const enrolled = await prisma.batchEnrollment.findFirst({
    where: { userId, batchId, status: { in: ["ACTIVE", "PENDING"] } },
    select: { id: true },
  })
  if (!enrolled) throw new ForbiddenError("Only enrolled students can view batch sessions.")
  return prisma.liveSession.findMany({
    where: { batchId },
    orderBy: [{ startsAt: "asc" }],
    select: {
      id: true,
      title: true,
      description: true,
      startsAt: true,
      endsAt: true,
      timezone: true,
      meetingProvider: true,
      meetingReference: true,
      status: true,
    },
  })
}

export interface AttendanceActor {
  /** Tutor id when the actor is a signed-in instructor linked to a Tutor row; null otherwise. */
  tutorId: string | null
  /** Server-side admin allowlist result (resolved by the router). */
  isAdmin: boolean
}

export async function recordAttendance(input: {
  liveSessionId: string
  studentUserId: string
  actor: AttendanceActor
  status?: string
  joinedAt?: Date | null
  leftAt?: Date | null
  attendanceMinutes?: number | null
}) {
  if (
    input.attendanceMinutes !== undefined &&
    input.attendanceMinutes !== null &&
    (!Number.isInteger(input.attendanceMinutes) || input.attendanceMinutes < 0)
  ) {
    throw new BadRequestError("Attendance minutes must be a non-negative integer.")
  }

  const session = await prisma.liveSession.findUnique({
    where: { id: input.liveSessionId },
    select: { id: true, batchId: true },
  })
  if (!session) throw new NotFoundError("Session not found.")
  const student = await prisma.user.findUnique({ where: { id: input.studentUserId }, select: { id: true } })
  if (!student) throw new NotFoundError("Student not found.")

  if (!input.actor.isAdmin) {
    const assigned = input.actor.tutorId
      ? await prisma.batchInstructor.findFirst({
          where: { batchId: session.batchId, instructorId: input.actor.tutorId },
          select: { id: true },
        })
      : null
    if (!assigned) {
      throw new ForbiddenError("Only an assigned instructor or an administrator can record attendance.")
    }
  }

  return prisma.sessionAttendance.upsert({
    where: { liveSessionId_userId: { liveSessionId: input.liveSessionId, userId: input.studentUserId } },
    create: {
      liveSessionId: input.liveSessionId,
      userId: input.studentUserId,
      status: input.status ?? "PRESENT",
      joinedAt: input.joinedAt ?? null,
      leftAt: input.leftAt ?? null,
      attendanceMinutes: input.attendanceMinutes ?? null,
      recordedByUserId: input.actor.tutorId,
    },
    update: {
      status: input.status ?? "PRESENT",
      joinedAt: input.joinedAt ?? null,
      leftAt: input.leftAt ?? null,
      attendanceMinutes: input.attendanceMinutes ?? null,
      recordedByUserId: input.actor.tutorId,
    },
  })
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "P2002"
  )
}
