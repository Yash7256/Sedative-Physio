import { BadRequestError, ForbiddenError, NotFoundError } from "../lib/errors.js"
import { getObjectUrl } from "../notes/r2.js"
import { prisma } from "../lib/prisma.js"

/**
 * LMS P4: lesson access, progress and content assets.
 *
 * Access rule (single place, used by progress writes and asset downloads):
 * the course must be published, the lesson must be published and not
 * archived, and either the lesson is an explicit preview or the user holds
 * an active, unexpired CourseEnrollment whose pinned curriculum version
 * matches the lesson's section version (legacy enrollments without a
 * pinned version keep access). A batch enrollment alone never grants
 * recorded-lesson access.
 */

const PROGRESS_WRITE_THROTTLE_MS = 2000

async function loadLessonForAccess(lessonId: string) {
  const lesson = await prisma.lesson.findUnique({
    where: { id: lessonId },
    include: {
      section: {
        include: {
          courseVersion: { include: { course: { select: { id: true, status: true } } } },
        },
      },
    },
  })
  if (!lesson) throw new NotFoundError("Lesson not found.")
  return lesson
}

function isLessonPublished(lesson: { status: string }): boolean {
  return lesson.status === "PUBLISHED"
}

export async function assertLessonAccess(userId: string | null, lessonId: string) {
  const lesson = await loadLessonForAccess(lessonId)
  const course = lesson.section.courseVersion?.course
  if (!course) throw new ForbiddenError("This lesson is not available.")

  if (course.status !== "PUBLISHED") {
    throw new ForbiddenError("This course is not available.")
  }
  if (!isLessonPublished(lesson)) {
    throw new ForbiddenError("This lesson is not available.")
  }
  if (lesson.isPreview) return lesson
  if (!userId) throw new ForbiddenError("Please sign in to access this lesson.")

  const enrollment = await prisma.courseEnrollment.findFirst({
    where: {
      userId,
      courseId: course.id,
      status: "ACTIVE",
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    select: { courseVersionId: true },
  })
  if (!enrollment) {
    throw new ForbiddenError("You do not have access to this lesson.")
  }
  if (
    enrollment.courseVersionId &&
    lesson.section.courseVersionId &&
    enrollment.courseVersionId !== lesson.section.courseVersionId
  ) {
    throw new ForbiddenError("This lesson is not part of the curriculum version you enrolled in.")
  }
  return lesson
}

export interface ProgressUpdateInput {
  progressPercent?: number
  lastPositionSeconds?: number
  markComplete?: boolean
}

export async function upsertLessonProgress(userId: string, lessonId: string, input: ProgressUpdateInput) {
  const lesson = await assertLessonAccess(userId, lessonId)

  const percent = input.markComplete ? 100 : input.progressPercent
  if (percent !== undefined && (!Number.isInteger(percent) || percent < 0 || percent > 100)) {
    throw new BadRequestError("Progress percent must be an integer between 0 and 100.")
  }
  if (
    input.lastPositionSeconds !== undefined &&
    (!Number.isInteger(input.lastPositionSeconds) || input.lastPositionSeconds < 0)
  ) {
    throw new BadRequestError("Last position must be a non-negative integer.")
  }

  const existing = await prisma.lessonProgress.findUnique({
    where: { userId_lessonId: { userId, lessonId } },
  })

  // Throttle position-only chatter: a caller saving playback position many
  // times per second should not turn into a write per call. Percent or
  // completion changes always write.
  const positionOnly = percent === undefined && !input.markComplete
  if (
    positionOnly &&
    existing &&
    Date.now() - existing.lastAccessedAt.getTime() < PROGRESS_WRITE_THROTTLE_MS
  ) {
    return existing
  }

  const nextPercent = percent ?? existing?.progressPercent ?? 0
  const nextPosition = input.lastPositionSeconds ?? existing?.lastPositionSeconds ?? 0
  const status = nextPercent >= 100 ? "COMPLETED" : nextPercent > 0 || nextPosition > 0 ? "IN_PROGRESS" : "NOT_STARTED"
  const now = new Date()

  return prisma.$transaction(async (tx) => {
    const row = await tx.lessonProgress.upsert({
      where: { userId_lessonId: { userId, lessonId } },
      create: {
        userId,
        lessonId,
        status,
        progressPercent: nextPercent,
        lastPositionSeconds: nextPosition,
        startedAt: status === "NOT_STARTED" ? null : now,
        completedAt: status === "COMPLETED" ? now : null,
        lastAccessedAt: now,
      },
      update: {
        status,
        progressPercent: nextPercent,
        lastPositionSeconds: nextPosition,
        startedAt: existing?.startedAt ?? (status === "NOT_STARTED" ? null : now),
        completedAt: status === "COMPLETED" ? (existing?.completedAt ?? now) : existing?.completedAt ?? null,
        lastAccessedAt: now,
      },
    })

    await tx.learningActivity.create({
      data: {
        userId,
        courseId: lesson.section.courseVersion?.courseId ?? null,
        lessonId,
        activityType: input.markComplete ? "LESSON_COMPLETED" : "LESSON_PROGRESS_UPDATED",
        metadata: { progressPercent: nextPercent, lastPositionSeconds: nextPosition },
      },
    })

    return row
  })
}

export async function getLessonProgress(userId: string, lessonId: string) {
  return prisma.lessonProgress.findUnique({
    where: { userId_lessonId: { userId, lessonId } },
  })
}

/**
 * Course progress is a computed aggregate over LessonProgress (the single
 * source of truth): published lessons of the enrolment's curriculum
 * version (or the active published version for unpinned access).
 */
export async function getCourseProgress(userId: string, courseId: string) {
  const course = await prisma.course.findUnique({ where: { id: courseId }, select: { id: true } })
  if (!course) throw new NotFoundError("Course not found.")

  const enrollment = await prisma.courseEnrollment.findFirst({
    where: { userId, courseId },
    select: { courseVersionId: true },
  })
  let versionId = enrollment?.courseVersionId ?? null
  if (!versionId) {
    const active = await prisma.courseVersion.findFirst({
      where: { courseId, status: "PUBLISHED" },
      orderBy: { versionNumber: "desc" },
      select: { id: true },
    })
    versionId = active?.id ?? null
  }

  const lessons = await prisma.lesson.findMany({
    where: {
      section: { courseVersion: { courseId }, ...(versionId ? { courseVersionId: versionId } : {}) },
      status: "PUBLISHED",
    },
    select: { id: true },
  })
  const lessonIds = lessons.map((l) => l.id)

  const rows = lessonIds.length
    ? await prisma.lessonProgress.findMany({
        where: { userId, lessonId: { in: lessonIds } },
        select: { lessonId: true, status: true, progressPercent: true },
      })
    : []
  const byLesson = new Map(rows.map((r) => [r.lessonId, r]))
  const completedLessons = rows.filter((r) => r.status === "COMPLETED").length

  return {
    courseId,
    courseVersionId: versionId,
    totalLessons: lessons.length,
    completedLessons,
    percent: lessons.length === 0 ? 0 : Math.round((completedLessons / lessons.length) * 100),
    lessons: lessonIds.map((id) => ({
      lessonId: id,
      status: byLesson.get(id)?.status ?? "NOT_STARTED",
      progressPercent: byLesson.get(id)?.progressPercent ?? 0,
    })),
  }
}

export interface CreateLessonAssetInput {
  type: string
  storageKey: string
  fileName?: string | null
  mimeType?: string | null
  sizeBytes?: number | null
  visibility?: string
}

export async function createLessonAsset(lessonId: string, input: CreateLessonAssetInput) {
  const lesson = await prisma.lesson.findUnique({ where: { id: lessonId }, select: { id: true } })
  if (!lesson) throw new NotFoundError("Lesson not found.")
  if (!input.type.trim()) throw new BadRequestError("Asset type is required.")
  if (!input.storageKey.trim()) throw new BadRequestError("Asset storage key is required.")
  if (input.sizeBytes !== undefined && input.sizeBytes !== null && (!Number.isInteger(input.sizeBytes) || input.sizeBytes < 0)) {
    throw new BadRequestError("Asset size must be a non-negative integer.")
  }
  if (input.mimeType && !input.mimeType.includes("/")) {
    throw new BadRequestError("Asset MIME type is invalid.")
  }

  return prisma.lessonAsset.create({
    data: {
      lessonId,
      type: input.type,
      storageKey: input.storageKey,
      fileName: input.fileName ?? null,
      mimeType: input.mimeType ?? null,
      sizeBytes: input.sizeBytes ?? null,
      visibility: input.visibility ?? "PRIVATE",
    },
  })
}

/**
 * Returns a short-lived signed URL only after the same lesson-access check
 * as content reads. `PUBLIC` assets on published lessons are accessible to
 * any caller; everything else requires lesson entitlement.
 */
export async function getLessonAssetDownload(assetId: string, userId: string | null) {
  const asset = await prisma.lessonAsset.findUnique({
    where: { id: assetId },
    include: { lesson: { select: { id: true, isPreview: true, status: true } } },
  })
  if (!asset) throw new NotFoundError("Asset not found.")

  if (asset.visibility !== "PUBLIC") {
    await assertLessonAccess(userId, asset.lessonId)
  } else {
    const lesson = await loadLessonForAccess(asset.lessonId)
    if (!isLessonPublished(lesson)) throw new ForbiddenError("This lesson is not available.")
  }

  const url = await getObjectUrl(asset.storageKey)
  return {
    id: asset.id,
    type: asset.type,
    fileName: asset.fileName,
    mimeType: asset.mimeType,
    sizeBytes: asset.sizeBytes,
    url,
  }
}

export async function getMyBatchAttendance(userId: string, batchId: string) {
  const batch = await prisma.courseBatch.findUnique({ where: { id: batchId }, select: { id: true } })
  if (!batch) throw new NotFoundError("Batch not found.")
  return prisma.sessionAttendance.findMany({
    where: { userId, liveSession: { batchId } },
    orderBy: [{ createdAt: "desc" }],
    select: {
      id: true,
      liveSessionId: true,
      status: true,
      joinedAt: true,
      leftAt: true,
      attendanceMinutes: true,
      liveSession: { select: { title: true, startsAt: true } },
    },
  })
}
