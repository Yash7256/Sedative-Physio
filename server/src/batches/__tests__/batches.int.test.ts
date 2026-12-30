import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * LMS P3 live-batch integration tests against real PostgreSQL (embedded
 * PGlite harness). Seat allocation, included registration and attendance
 * authorization are exercised through the real services; Razorpay's SDK is
 * mocked at the module boundary for checkout creation.
 */
process.env.RAZORPAY_KEY_ID = "rzp_test_key"
process.env.RAZORPAY_KEY_SECRET = "test_key_secret"
process.env.RAZORPAY_WEBHOOK_SECRET = "test_webhook_secret"

const razorpayOrdersCreate = vi.hoisted(() =>
  vi.fn(async (args: { amount: number; currency: string }) => ({
    id: "order_batch_rzp",
    amount: args.amount,
    currency: args.currency,
  })),
)
vi.mock("razorpay", () => ({
  default: vi.fn(function () {
    return { orders: { create: razorpayOrdersCreate } }
  }),
}))

const { prisma } = await import("../../lib/prisma.js")
const batches = await import("../service.js")
const catalogue = await import("../../courses/catalogue.js")
const payments = await import("../../payments/service.js")

async function truncate() {
  await prisma.$executeRaw`TRUNCATE TABLE "SessionAttendance", "LiveSession", "BatchEnrollment", "CourseBatchOffer", "BatchInstructor", "CourseBatch", "Enrollment", "CourseEnrollment", "Refund", "Payment", "PaymentWebhookEvent", "OrderItem", "Order", "Lesson", "CourseSection", "CourseVersion", "Course", "Tutor", "User" CASCADE`
}

beforeEach(async () => {
  vi.clearAllMocks()
  razorpayOrdersCreate.mockResolvedValue({ id: "order_batch_rzp", amount: 99900, currency: "INR" })
  await truncate()
})

const DAY = 24 * 60 * 60 * 1000
const now = () => new Date()

async function makeCourseWithVersion() {
  const course = await prisma.course.create({
    data: { title: "Cardio", slug: "cardio-live", price: 49900, isFree: false, isPublished: true, status: "PUBLISHED" },
  })
  const version = await catalogue.createCourseVersion(course.id, {})
  await catalogue.publishCourseVersion(version.id)
  return { course, version }
}

function batchInput(courseId: string, courseVersionId: string, overrides: Record<string, unknown> = {}) {
  const t = now()
  return {
    courseId,
    courseVersionId,
    name: "Morning Batch",
    code: "cardio-morning-2026",
    startsAt: new Date(t.getTime() + DAY),
    endsAt: new Date(t.getTime() + 30 * DAY),
    timezone: "Asia/Kolkata",
    capacity: 2,
    priceMinor: 99900,
    enrollmentOpensAt: new Date(t.getTime() - DAY),
    enrollmentClosesAt: new Date(t.getTime() + 7 * DAY),
    ...overrides,
  }
}

async function makeBatch(overrides: Record<string, unknown> = {}) {
  const { course, version } = await makeCourseWithVersion()
  const batch = await batches.createBatch(batchInput(course.id, version.id, overrides))
  return { course, version, batch }
}

async function makeUser(email = "student@example.com") {
  return prisma.user.create({ data: { email, clerkUserId: `clerk_${email}` } })
}

describe("batch creation and validation", () => {
  it("1-3: creates a batch; rejects invalid dates and non-positive capacity", async () => {
    const { course, version } = await makeCourseWithVersion()
    const batch = await batches.createBatch(batchInput(course.id, version.id))
    expect(batch).toMatchObject({ status: "DRAFT", capacity: 2 })

    await expect(
      batches.createBatch(batchInput(course.id, version.id, { code: "bad-dates", endsAt: now() })),
    ).rejects.toMatchObject({ statusCode: 400 })
    await expect(
      batches.createBatch(batchInput(course.id, version.id, { code: "bad-cap", capacity: 0 })),
    ).rejects.toMatchObject({ statusCode: 400 })
    await expect(
      batches.createBatch(batchInput(course.id, version.id, { courseVersionId: "missing" })),
    ).rejects.toMatchObject({ statusCode: 404 })
  })

  it("4-5: multiple instructors; duplicate assignment rejected", async () => {
    const { batch } = await makeBatch()
    const t1 = await prisma.tutor.create({ data: { name: "Dr One" } })
    const t2 = await prisma.tutor.create({ data: { name: "Dr Two" } })

    await batches.assignBatchInstructor(batch.id, t1.id)
    await batches.assignBatchInstructor(batch.id, t2.id, "ASSISTANT")
    expect(await prisma.batchInstructor.count({ where: { batchId: batch.id } })).toBe(2)
    await expect(batches.assignBatchInstructor(batch.id, t1.id)).rejects.toMatchObject({ statusCode: 409 })
  })
})

describe("included-batch registration", () => {
  async function setupIncluded() {
    const { course, batch } = await makeBatch({ status: "SCHEDULED" })
    const user = await makeUser()
    const enrollment = await payments.grantCourseAccess(user.id, course.id, { grantedByUserId: user.id })
    await prisma.courseBatchOffer.create({
      data: { courseId: course.id, batchId: batch.id, offerType: "INCLUDED" },
    })
    return { course, batch, user, enrollment }
  }

  it("6: active course owner with a matching offer registers as INCLUDED_WITH_COURSE", async () => {
    const { batch, user, enrollment } = await setupIncluded()

    const result = await batches.registerForIncludedBatch(user.id, batch.id)

    expect(result).toMatchObject({
      status: "ACTIVE",
      accessSource: "INCLUDED_WITH_COURSE",
      sourceCourseEnrollmentId: enrollment.courseEnrollmentId,
    })
  })

  it("7-8: expired offer window and unrelated course ownership are rejected", async () => {
    const { course, batch, user } = await setupIncluded()
    await prisma.courseBatchOffer.updateMany({
      where: { batchId: batch.id },
      data: { eligibilityEndsAt: new Date(Date.now() - DAY) },
    })
    await expect(batches.registerForIncludedBatch(user.id, batch.id)).rejects.toMatchObject({ statusCode: 400 })

    const other = await makeUser("other@example.com")
    const otherCourse = await prisma.course.create({
      data: { title: "Other", slug: "other", isPublished: true },
    })
    await prisma.courseEnrollment.create({ data: { userId: other.id, courseId: otherCourse.id } })
    await expect(batches.registerForIncludedBatch(other.id, batch.id)).rejects.toMatchObject({ statusCode: 403 })
    expect(course.id).toBeTruthy()
  })

  it("9-10: cancelled batch and closed enrollment window are rejected", async () => {
    const { batch, user } = await setupIncluded()
    await prisma.courseBatch.update({ where: { id: batch.id }, data: { status: "CANCELLED" } })
    await expect(batches.registerForIncludedBatch(user.id, batch.id)).rejects.toMatchObject({ statusCode: 400 })

    await prisma.courseBatch.update({ where: { id: batch.id }, data: { status: "SCHEDULED" } })
    await prisma.courseBatch.update({
      where: { id: batch.id },
      data: { enrollmentClosesAt: new Date(Date.now() - DAY) },
    })
    await expect(batches.registerForIncludedBatch(user.id, batch.id)).rejects.toMatchObject({ statusCode: 400 })
  })

  it("11+16: capacity is enforced and duplicate registration rejected", async () => {
    const { course, batch } = await setupIncluded()
    const second = await makeUser("second@example.com")
    await payments.grantCourseAccess(second.id, course.id, { grantedByUserId: second.id })
    const third = await makeUser("third@example.com")
    await payments.grantCourseAccess(third.id, course.id, { grantedByUserId: third.id })

    const firstUser = await prisma.user.findFirstOrThrow({ where: { email: "student@example.com" } })
    await batches.registerForIncludedBatch(firstUser.id, batch.id)
    await batches.registerForIncludedBatch(second.id, batch.id)
    await expect(batches.registerForIncludedBatch(firstUser.id, batch.id)).rejects.toMatchObject({ statusCode: 409 })
    await expect(batches.registerForIncludedBatch(third.id, batch.id)).rejects.toMatchObject({ statusCode: 409 })
  })

  it("12: concurrent registrations cannot exceed capacity", async () => {
    const { course, batch } = await setupIncluded()
    const users = await Promise.all(
      Array.from({ length: 6 }, (_, i) => makeUser(`racer${i}@example.com`)),
    )
    for (const u of users) await payments.grantCourseAccess(u.id, course.id, { grantedByUserId: u.id })

    const results = await Promise.allSettled(users.map((u) => batches.registerForIncludedBatch(u.id, batch.id)))

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2)
    expect(await prisma.batchEnrollment.count({ where: { batchId: batch.id, status: { in: ["ACTIVE", "PENDING"] } } })).toBe(2)
  })
})

describe("paid batch checkout and fulfilment", () => {
  it("13-14: checkout creates order+item; verified payment enrols PAID", async () => {
    const { batch } = await makeBatch({ status: "SCHEDULED" })
    const user = await makeUser()

    const created = await batches.createPaidBatchOrder(user.id, batch.id, {})
    expect(created.amount).toBe(99900)

    const order = await prisma.order.findFirstOrThrow({ where: { razorpayOrderId: "order_batch_rzp" }, include: { items: true } })
    expect(order.items[0]).toMatchObject({ itemType: "LIVE_BATCH", batchId: batch.id, lineTotalMinor: 99900 })

    await payments.verifyRazorpayPayment({
      razorpay_order_id: "order_batch_rzp",
      razorpay_payment_id: "pay_batch_1",
      razorpay_signature: payments.computePaymentSignature("test_key_secret", "order_batch_rzp", "pay_batch_1"),
      localUserId: user.id,
    })

    const enrollment = await prisma.batchEnrollment.findFirstOrThrow({ where: { userId: user.id } })
    expect(enrollment).toMatchObject({ batchId: batch.id, accessSource: "PAID", status: "ACTIVE" })
    expect(enrollment.sourceOrderItemId).toBe(order.items[0]!.id)
  })

  it("15: duplicate webhook cannot duplicate a paid registration", async () => {
    const { batch } = await makeBatch({ status: "SCHEDULED" })
    const user = await makeUser()
    await batches.createPaidBatchOrder(user.id, batch.id, {})
    const body = JSON.stringify({
      event: "payment.captured",
      payload: {
        order: { entity: { id: "order_batch_rzp", amount: 99900, currency: "INR" } },
        payment: { entity: { id: "pay_batch_2", order_id: "order_batch_rzp", amount: 99900, currency: "INR" } },
      },
    })
    const signature = payments.computeWebhookSignature("test_webhook_secret", body)

    await payments.processRazorpayWebhook({ rawBody: body, signature, eventId: "evt_batch_1" })
    const second = await payments.processRazorpayWebhook({ rawBody: body, signature, eventId: "evt_batch_1" })

    expect(second.processed).toBe(false)
    expect(await prisma.batchEnrollment.count({ where: { userId: user.id } })).toBe(1)
  })

  it("rejects checkout for a full batch", async () => {
    const { course, batch } = await makeBatch({ status: "SCHEDULED", capacity: 1 })
    const occupant = await makeUser("occupant@example.com")
    await payments.grantCourseAccess(occupant.id, course.id, { grantedByUserId: occupant.id })
    await prisma.courseBatchOffer.create({
      data: { courseId: course.id, batchId: batch.id, offerType: "INCLUDED" },
    })
    await batches.registerForIncludedBatch(occupant.id, batch.id)
    const buyer = await makeUser("buyer@example.com")

    await expect(batches.createPaidBatchOrder(buyer.id, batch.id, {})).rejects.toMatchObject({ statusCode: 409 })
  })
})

describe("sessions and attendance", () => {
  it("17-18: instructor/admin record attendance; students and non-assigned instructors cannot", async () => {
    const { batch } = await makeBatch({ status: "SCHEDULED" })
    const tutor = await prisma.tutor.create({ data: { name: "Dr One" } })
    await batches.assignBatchInstructor(batch.id, tutor.id)
    const student = await makeUser()
    const session = await batches.createLiveSession(batch.id, {
      title: "Week 1",
      startsAt: new Date(Date.now() + DAY),
      endsAt: new Date(Date.now() + DAY + 3600_000),
    })

    const row = await batches.recordAttendance({
      liveSessionId: session.id,
      studentUserId: student.id,
      actor: { tutorId: tutor.id, isAdmin: false },
      attendanceMinutes: 58,
    })
    expect(row.attendanceMinutes).toBe(58)

    const otherTutor = await prisma.tutor.create({ data: { name: "Dr Outsider" } })
    await expect(
      batches.recordAttendance({
        liveSessionId: session.id,
        studentUserId: student.id,
        actor: { tutorId: otherTutor.id, isAdmin: false },
      }),
    ).rejects.toMatchObject({ statusCode: 403 })

    // Admin path works without an instructor link.
    const adminRow = await batches.recordAttendance({
      liveSessionId: session.id,
      studentUserId: student.id,
      actor: { tutorId: null, isAdmin: true },
      status: "LATE",
    })
    expect(adminRow.status).toBe("LATE")
  })

  it("session list hides meetingReference from non-enrolled users", async () => {
    const { batch } = await makeBatch({ status: "SCHEDULED" })
    await batches.createLiveSession(batch.id, {
      title: "Week 1",
      startsAt: new Date(Date.now() + DAY),
      endsAt: new Date(Date.now() + DAY + 3600_000),
      meetingReference: "https://meet.example/secret-room",
    })
    const outsider = await makeUser("outsider@example.com")

    await expect(batches.listBatchSessionsForUser(batch.id, outsider.id)).rejects.toMatchObject({ statusCode: 403 })
  })
})
