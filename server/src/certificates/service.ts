import { randomBytes, randomUUID } from "node:crypto"

import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../lib/errors.js"
import { prisma } from "../lib/prisma.js"

/**
 * LMS P6 certificates. Issuance is eligibility-driven (never purchase):
 * recorded certificates require every published lesson of the enrolled
 * curriculum version completed, a passing attempt on every published quiz
 * of that version, and a passing reviewed score (≥60%) on every published
 * assignment; batch certificates require ≥80% attendance across completed
 * sessions. Rules are constants here, adjustable without a workflow engine.
 */

export const ASSIGNMENT_PASS_PERCENT = 60
export const BATCH_ATTENDANCE_MIN_PERCENT = 80

export async function createCertificateTemplate(input: { name: string; designConfiguration?: unknown }) {
  const name = input.name.trim()
  if (!name) throw new BadRequestError("Template name is required.")
  return prisma.certificateTemplate.create({
    data: {
      name,
      designConfiguration: (input.designConfiguration ?? undefined) as never,
    },
  })
}

export interface EligibilityResult {
  eligible: boolean
  reasons: string[]
}

export async function evaluateEligibility(input: {
  userId: string
  courseEnrollmentId?: string | null
  batchEnrollmentId?: string | null
}): Promise<EligibilityResult> {
  if (input.courseEnrollmentId) return evaluateRecordedEligibility(input.userId, input.courseEnrollmentId)
  if (input.batchEnrollmentId) return evaluateBatchEligibility(input.userId, input.batchEnrollmentId)
  return { eligible: false, reasons: ["An entitlement (course or batch enrollment) is required."] }
}

async function evaluateRecordedEligibility(userId: string, enrollmentId: string): Promise<EligibilityResult> {
  const reasons: string[] = []
  const enrollment = await prisma.courseEnrollment.findUnique({
    where: { id: enrollmentId },
    select: { userId: true, courseId: true, courseVersionId: true, status: true, expiresAt: true },
  })
  if (!enrollment) return { eligible: false, reasons: ["Course enrollment not found."] }
  if (enrollment.userId !== userId) return { eligible: false, reasons: ["Enrollment belongs to a different user."] }
  if (enrollment.status !== "ACTIVE") reasons.push("Course enrollment is not active.")
  if (enrollment.expiresAt && enrollment.expiresAt < new Date()) reasons.push("Course enrollment has expired.")

  const versionId =
    enrollment.courseVersionId ??
    (await prisma.courseVersion.findFirst({
      where: { courseId: enrollment.courseId, status: "PUBLISHED" },
      orderBy: { versionNumber: "desc" },
      select: { id: true },
    }))?.id
  if (!versionId) {
    reasons.push("No published curriculum version is available for this enrollment.")
    return { eligible: false, reasons }
  }

  const lessons = await prisma.lesson.findMany({
    where: {
      section: { courseVersionId: versionId },
      OR: [{ isPublished: true }, { status: "PUBLISHED" }],
    },
    select: { id: true },
  })
  if (lessons.length === 0) {
    reasons.push("The curriculum version has no published lessons.")
  } else {
    const completed = await prisma.lessonProgress.count({
      where: { userId, lessonId: { in: lessons.map((l) => l.id) }, status: "COMPLETED" },
    })
    if (completed < lessons.length) {
      reasons.push(`Only ${completed} of ${lessons.length} required lessons are completed.`)
    }
  }

  const quizzes = await prisma.quiz.findMany({
    where: { courseVersionId: versionId, isPublished: true },
    select: { id: true, title: true },
  })
  for (const quiz of quizzes) {
    const passing = await prisma.quizAttempt.findFirst({
      where: { quizId: quiz.id, userId, status: "SUBMITTED", passed: true },
      select: { id: true },
    })
    if (!passing) reasons.push(`Quiz "${quiz.title}" has no passing attempt.`)
  }

  const assignments = await prisma.assignment.findMany({
    where: { courseVersionId: versionId, isPublished: true },
    select: { id: true, title: true, maxPoints: true },
  })
  for (const assignment of assignments) {
    const submission = await prisma.submission.findUnique({
      where: { assignmentId_userId: { assignmentId: assignment.id, userId } },
      include: { review: { select: { score: true } } },
    })
    const threshold = Math.ceil((assignment.maxPoints * ASSIGNMENT_PASS_PERCENT) / 100)
    if (!submission?.review || submission.review.score < threshold) {
      reasons.push(`Assignment "${assignment.title}" has no passing review.`)
    }
  }

  return { eligible: reasons.length === 0, reasons }
}

async function evaluateBatchEligibility(userId: string, batchEnrollmentId: string): Promise<EligibilityResult> {
  const reasons: string[] = []
  const enrollment = await prisma.batchEnrollment.findUnique({
    where: { id: batchEnrollmentId },
    select: { userId: true, batchId: true, status: true },
  })
  if (!enrollment) return { eligible: false, reasons: ["Batch enrollment not found."] }
  if (enrollment.userId !== userId) return { eligible: false, reasons: ["Enrollment belongs to a different user."] }
  if (enrollment.status !== "ACTIVE" && enrollment.status !== "COMPLETED") {
    reasons.push("Batch enrollment is not active.")
  }

  const sessions = await prisma.liveSession.findMany({
    where: { batchId: enrollment.batchId, status: "COMPLETED" },
    select: { id: true },
  })
  if (sessions.length === 0) {
    reasons.push("The batch has no completed sessions yet.")
    return { eligible: false, reasons }
  }

  const attended = await prisma.sessionAttendance.count({
    where: {
      userId,
      liveSessionId: { in: sessions.map((s) => s.id) },
      OR: [{ status: "PRESENT" }, { status: "LATE" }, { attendanceMinutes: { gt: 0 } }],
    },
  })
  const percent = Math.round((attended / sessions.length) * 100)
  if (percent < BATCH_ATTENDANCE_MIN_PERCENT) {
    reasons.push(
      `Attendance ${attended}/${sessions.length} (${percent}%) is below the ${BATCH_ATTENDANCE_MIN_PERCENT}% minimum.`,
    )
  }

  return { eligible: reasons.length === 0, reasons }
}

function generateCertificateNumber(): string {
  const year = new Date().getFullYear()
  const suffix = randomBytes(4).toString("hex").toUpperCase()
  return `CERT-${year}-${suffix}`
}

export async function issueCertificate(input: {
  userId: string
  courseEnrollmentId?: string | null
  batchEnrollmentId?: string | null
  templateId: string
}) {
  const hasCourse = Boolean(input.courseEnrollmentId)
  const hasBatch = Boolean(input.batchEnrollmentId)
  if (hasCourse === hasBatch) {
    throw new BadRequestError("Exactly one entitlement source (course or batch enrollment) is required.")
  }

  const template = await prisma.certificateTemplate.findUnique({
    where: { id: input.templateId },
    select: { id: true, isActive: true },
  })
  if (!template) throw new NotFoundError("Certificate template not found.")
  if (!template.isActive) throw new BadRequestError("Certificate template is not active.")

  const eligibility = await evaluateEligibility(input)
  if (!eligibility.eligible) {
    // Ownership mismatch is an authorization failure, not a content issue.
    if (eligibility.reasons.some((r) => r.includes("different user"))) {
      throw new ForbiddenError("The entitlement belongs to a different user.")
    }
    if (eligibility.reasons.some((r) => r.includes("not found"))) {
      throw new NotFoundError(eligibility.reasons[0]!)
    }
    throw new BadRequestError(`Not eligible for certification: ${eligibility.reasons.join(" ")}`)
  }

  const entitlement = input.courseEnrollmentId
    ? await prisma.courseEnrollment.findUniqueOrThrow({
        where: { id: input.courseEnrollmentId },
        select: { courseId: true, courseVersionId: true },
      })
    : null
  const batchEntitlement = input.batchEnrollmentId
    ? await prisma.batchEnrollment.findUniqueOrThrow({
        where: { id: input.batchEnrollmentId },
        select: { batch: { select: { courseId: true, courseVersionId: true } } },
      })
    : null

  const courseId = entitlement?.courseId ?? batchEntitlement!.batch.courseId
  const courseVersionId = entitlement?.courseVersionId ?? batchEntitlement!.batch.courseVersionId
  if (!courseVersionId) {
    throw new BadRequestError("The entitlement has no curriculum version to certify against.")
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await prisma.certificate.create({
        data: {
          certificateNumber: generateCertificateNumber(),
          verificationId: randomUUID(),
          userId: input.userId,
          courseId,
          courseVersionId,
          courseEnrollmentId: input.courseEnrollmentId ?? null,
          batchEnrollmentId: input.batchEnrollmentId ?? null,
          templateId: input.templateId,
        },
      })
    } catch (err) {
      if (isUniqueViolation(err)) {
        // Could be a duplicate issuance for this entitlement (409) or a
        // certificate-number collision (retry with a fresh number).
        const duplicate = input.courseEnrollmentId
          ? await prisma.certificate.findUnique({ where: { courseEnrollmentId: input.courseEnrollmentId }, select: { id: true } })
          : await prisma.certificate.findUnique({ where: { batchEnrollmentId: input.batchEnrollmentId! }, select: { id: true } })
        if (duplicate) throw new ConflictError("A certificate has already been issued for this completion.")
        continue
      }
      throw err
    }
  }
  throw new ConflictError("Could not generate a unique certificate number; please retry.")
}

export async function verifyCertificate(verificationId: string) {
  const cert = await prisma.certificate.findUnique({
    where: { verificationId },
    include: {
      user: { select: { fullName: true } },
      course: { select: { title: true } },
    },
  })
  if (!cert) throw new NotFoundError("Certificate not found.")
  const revoked = cert.revokedAt !== null
  return {
    valid: !revoked,
    status: revoked ? "REVOKED" : "VALID",
    certificateNumber: cert.certificateNumber,
    studentName: cert.user.fullName,
    courseName: cert.course.title,
    issuedAt: cert.issuedAt,
  }
}

export async function revokeCertificate(certificateId: string, input: { isAdmin: boolean; reason?: string | null }) {
  if (!input.isAdmin) throw new ForbiddenError("Only administrators can revoke certificates.")
  const cert = await prisma.certificate.findUnique({
    where: { id: certificateId },
    select: { id: true, revokedAt: true },
  })
  if (!cert) throw new NotFoundError("Certificate not found.")
  if (cert.revokedAt) throw new ConflictError("This certificate has already been revoked.")
  return prisma.certificate.update({
    where: { id: certificateId },
    data: { revokedAt: new Date(), revocationReason: input.reason ?? null },
  })
}

export async function getCertificateForUser(certificateId: string, userId: string, isAdmin: boolean) {
  const cert = await prisma.certificate.findUnique({ where: { id: certificateId } })
  if (!cert || (!isAdmin && cert.userId !== userId)) throw new NotFoundError("Certificate not found.")
  return cert
}

export async function listMyCertificates(userId: string) {
  return prisma.certificate.findMany({
    where: { userId },
    orderBy: [{ issuedAt: "desc" }],
    include: { course: { select: { title: true } } },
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
