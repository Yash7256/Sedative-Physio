import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * LMS P4 learning-progress integration tests against real PostgreSQL
 * (embedded PGlite harness). R2 signing is mocked at the module boundary;
 * everything else (access rules, progress writes, aggregates) is real.
 */
vi.mock("../../notes/r2.js", () => ({
  getObjectUrl: vi.fn(async (key: string) => `https://signed.example/${key}`),
  r2Configured: () => true,
  probeStorage: async () => true,
}))

const { prisma } = await import("../../lib/prisma.js")
const catalogue = await import("../../courses/catalogue.js")
const payments = await import("../../payments/service.js")
const learning = await import("../service.js")

async function truncate() {
  await prisma.$executeRaw`TRUNCATE TABLE "SessionAttendance", "LearningActivity", "LessonProgress", "LiveSession", "BatchEnrollment", "CourseBatchOffer", "BatchInstructor", "CourseBatch", "Enrollment", "CourseEnrollment", "Refund", "Payment", "PaymentWebhookEvent", "OrderItem", "Order", "LessonAsset", "VideoContent", "ArticleContent", "Lesson", "CourseSection", "CourseVersion", "Course", "Tutor", "User" CASCADE`
}

beforeEach(async () => {
  vi.clearAllMocks()
  await truncate()
})

async function makeCourse() {
  const course = await prisma.course.create({
    data: { title: "Cardio", slug: "cardio-p4", price: 0, isFree: true, isPublished: true, status: "PUBLISHED" },
  })
  const version = await catalogue.createCourseVersion(course.id, {})
  await catalogue.publishCourseVersion(version.id)
  const section = await prisma.courseSection.create({
    data: { courseId: course.id, courseVersionId: version.id, title: "Week 1", order: 1 },
  })
  return { course, version, section }
}

async function makeLesson(sectionId: string, slug: string, overrides: Record<string, unknown> = {}) {
  return prisma.lesson.create({
    data: {
      sectionId,
      title: slug,
      slug,
      type: "VIDEO",
      order: 1,
      isPublished: true,
      status: "PUBLISHED",
      ...overrides,
    },
  })
}

async function makeUser(email = "student@example.com") {
  return prisma.user.create({ data: { email, clerkUserId: `clerk_${email}` } })
}

async function enrolledUser(courseId: string, email?: string) {
  const user = await makeUser(email)
  await payments.grantCourseAccess(user.id, courseId, { grantedByUserId: user.id })
  return user
}

describe("lesson progress", () => {
  it("1-2: create then update progress with position", async () => {
    const { course, section } = await makeCourse()
    const lesson = await makeLesson(section.id, "l1")
    const user = await enrolledUser(course.id)

    const created = await learning.upsertLessonProgress(user.id, lesson.id, { progressPercent: 10, lastPositionSeconds: 30 })
    expect(created).toMatchObject({ status: "IN_PROGRESS", progressPercent: 10, lastPositionSeconds: 30 })
    expect(created.startedAt).not.toBeNull()

    const updated = await learning.upsertLessonProgress(user.id, lesson.id, { progressPercent: 45, lastPositionSeconds: 300 })
    expect(updated.progressPercent).toBe(45)
    expect(updated.lastPositionSeconds).toBe(300)
    expect(await prisma.lessonProgress.count({ where: { userId: user.id, lessonId: lesson.id } })).toBe(1)
  })

  it("3: progress range and position are validated", async () => {
    const { course, section } = await makeCourse()
    const lesson = await makeLesson(section.id, "l1")
    const user = await enrolledUser(course.id)

    await expect(learning.upsertLessonProgress(user.id, lesson.id, { progressPercent: 101 })).rejects.toMatchObject({ statusCode: 400 })
    await expect(learning.upsertLessonProgress(user.id, lesson.id, { progressPercent: -1 })).rejects.toMatchObject({ statusCode: 400 })
    await expect(learning.upsertLessonProgress(user.id, lesson.id, { lastPositionSeconds: -5 })).rejects.toMatchObject({ statusCode: 400 })
  })

  it("4-5: resume position persists; completing sets COMPLETED + completedAt", async () => {
    const { course, section } = await makeCourse()
    const lesson = await makeLesson(section.id, "l1")
    const user = await enrolledUser(course.id)

    await learning.upsertLessonProgress(user.id, lesson.id, { lastPositionSeconds: 240 })
    const resumed = await learning.getLessonProgress(user.id, lesson.id)
    expect(resumed?.lastPositionSeconds).toBe(240)

    const done = await learning.upsertLessonProgress(user.id, lesson.id, { markComplete: true })
    expect(done).toMatchObject({ status: "COMPLETED", progressPercent: 100 })
    expect(done.completedAt).not.toBeNull()
  })

  it("6-7: inaccessible and unpublished lessons reject progress", async () => {
    const { course, section } = await makeCourse()
    const published = await makeLesson(section.id, "pub")
    const draft = await makeLesson(section.id, "draft", { slug: "draft", isPublished: false, status: "DRAFT", order: 2 })
    const stranger = await makeUser("stranger@example.com")
    const enrolled = await enrolledUser(course.id, "enrolled@example.com")

    await expect(learning.upsertLessonProgress(stranger.id, published.id, { progressPercent: 10 })).rejects.toMatchObject({ statusCode: 403 })
    await expect(learning.upsertLessonProgress(enrolled.id, draft.id, { progressPercent: 10 })).rejects.toMatchObject({ statusCode: 403 })
  })

  it("8: enrollment is pinned to its curriculum version", async () => {
    const { course, version } = await makeCourse()
    const v1Lesson = await makeLesson((await prisma.courseSection.findFirstOrThrow({ where: { courseVersionId: version.id } })).id, "v1-lesson")
    const user = await enrolledUser(course.id)

    const v2 = await catalogue.createCourseVersion(course.id, {})
    const s2 = await prisma.courseSection.create({ data: { courseId: course.id, courseVersionId: v2.id, title: "V2", order: 1 } })
    const v2Lesson = await makeLesson(s2.id, "v2-lesson")
    await catalogue.publishCourseVersion(v2.id)

    await expect(learning.upsertLessonProgress(user.id, v2Lesson.id, { progressPercent: 10 })).rejects.toMatchObject({ statusCode: 403 })
    await expect(learning.upsertLessonProgress(user.id, v1Lesson.id, { progressPercent: 10 })).resolves.toBeTruthy()
  })

  it("9: preview lessons are accessible without enrollment", async () => {
    const { section } = await makeCourse()
    const preview = await makeLesson(section.id, "preview", { isPreview: true })
    const outsider = await makeUser("outsider@example.com")

    await expect(learning.assertLessonAccess(outsider.id, preview.id)).resolves.toBeTruthy()
    await expect(learning.assertLessonAccess(null, preview.id)).resolves.toBeTruthy()
  })

  it("10: progress is strictly per-user", async () => {
    const { course, section } = await makeCourse()
    const lesson = await makeLesson(section.id, "l1")
    const a = await enrolledUser(course.id, "a@example.com")
    const b = await enrolledUser(course.id, "b@example.com")

    await learning.upsertLessonProgress(a.id, lesson.id, { progressPercent: 80 })
    expect(await learning.getLessonProgress(b.id, lesson.id)).toBeNull()
    expect((await learning.getLessonProgress(a.id, lesson.id))?.progressPercent).toBe(80)
  })
})

describe("content assets", () => {
  it("11-12: asset metadata is validated and downloads are access-checked", async () => {
    const { course, section } = await makeCourse()
    const lesson = await makeLesson(section.id, "assets-lesson")
    const user = await enrolledUser(course.id)
    const stranger = await makeUser("stranger2@example.com")

    await expect(
      learning.createLessonAsset(lesson.id, { type: "PDF", storageKey: "k", sizeBytes: -1 }),
    ).rejects.toMatchObject({ statusCode: 400 })
    await expect(
      learning.createLessonAsset(lesson.id, { type: "PDF", storageKey: "k", mimeType: "not-a-mime" }),
    ).rejects.toMatchObject({ statusCode: 400 })

    const asset = await learning.createLessonAsset(lesson.id, {
      type: "PDF",
      storageKey: "lessons/l1/handout.pdf",
      fileName: "handout.pdf",
      mimeType: "application/pdf",
      sizeBytes: 12345,
    })

    const granted = await learning.getLessonAssetDownload(asset.id, user.id)
    expect(granted.url).toContain("handout.pdf")
    await expect(learning.getLessonAssetDownload(asset.id, stranger.id)).rejects.toMatchObject({ statusCode: 403 })
  })
})

describe("aggregates and attendance visibility", () => {
  it("14: course progress aggregate matches lesson progress", async () => {
    const { course, section } = await makeCourse()
    const l1 = await makeLesson(section.id, "agg-1")
    const l2 = await makeLesson(section.id, "agg-2", { slug: "agg-2", order: 2 })
    const user = await enrolledUser(course.id)

    await learning.upsertLessonProgress(user.id, l1.id, { markComplete: true })

    const progress = await learning.getCourseProgress(user.id, course.id)
    expect(progress).toMatchObject({ totalLessons: 2, completedLessons: 1, percent: 50 })
    expect(l2.id).toBeTruthy()
  })

  it("13: batch attendance is visible only to its owner via the learning read", async () => {
    const { course } = await makeCourse()
    const user = await enrolledUser(course.id)
    const other = await enrolledUser(course.id, "other2@example.com")
    const batch = await prisma.courseBatch.create({
      data: {
        courseId: course.id,
        courseVersionId: (await catalogue.getActiveCourseVersion(course.id))!.id,
        name: "B", code: "agg-batch",
        startsAt: new Date(), endsAt: new Date(Date.now() + 86400000),
        enrollmentOpensAt: new Date(), enrollmentClosesAt: new Date(Date.now() + 86400000),
        status: "SCHEDULED",
      },
    })
    const session = await prisma.liveSession.create({
      data: { batchId: batch.id, title: "S1", startsAt: new Date(), endsAt: new Date(Date.now() + 3600000) },
    })
    await prisma.sessionAttendance.create({ data: { liveSessionId: session.id, userId: user.id, status: "PRESENT", attendanceMinutes: 55 } })

    expect(await learning.getMyBatchAttendance(user.id, batch.id)).toHaveLength(1)
    expect(await learning.getMyBatchAttendance(other.id, batch.id)).toEqual([])
  })
})
