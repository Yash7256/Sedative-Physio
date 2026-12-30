import { beforeEach, describe, expect, it } from "vitest"

/**
 * LMS P6 certificate integration tests against real PostgreSQL (embedded
 * PGlite harness).
 */
const { prisma } = await import("../../lib/prisma.js")
const catalogue = await import("../../courses/catalogue.js")
const payments = await import("../../payments/service.js")
const learning = await import("../../learning/service.js")
const certs = await import("../service.js")

async function truncate() {
  await prisma.$executeRaw`TRUNCATE TABLE "Certificate", "CertificateTemplate", "SubmissionReview", "Submission", "Assignment", "QuizAnswer", "QuizAttempt", "QuizOption", "Question", "Quiz", "SessionAttendance", "LiveSession", "BatchEnrollment", "CourseBatch", "LessonProgress", "LearningActivity", "Enrollment", "CourseEnrollment", "Lesson", "CourseSection", "CourseVersion", "Course", "Tutor", "User" CASCADE`
}

beforeEach(async () => {
  await truncate()
})

async function makeCourseWithLesson() {
  const course = await prisma.course.create({
    data: { title: "Cardio", slug: "cardio-p6", price: 0, isFree: true, isPublished: true, status: "PUBLISHED" },
  })
  const version = await catalogue.createCourseVersion(course.id, {})
  await catalogue.publishCourseVersion(version.id)
  const section = await prisma.courseSection.create({
    data: { courseId: course.id, courseVersionId: version.id, title: "Week 1", order: 1 },
  })
  const lesson = await prisma.lesson.create({
    data: { sectionId: section.id, title: "L1", slug: "l1", type: "VIDEO", order: 1, isPublished: true, status: "PUBLISHED" },
  })
  return { course, version, section, lesson }
}

async function enrolledUser(courseId: string) {
  const user = await prisma.user.create({
    data: { email: "grad@example.com", clerkUserId: "clerk_grad", fullName: "Ada Graduate" },
  })
  const granted = await payments.grantCourseAccess(user.id, courseId, { grantedByUserId: user.id })
  const enrollment = await prisma.courseEnrollment.findUniqueOrThrow({ where: { id: granted.courseEnrollmentId } })
  return { user, enrollment }
}

describe("templates and issuance", () => {
  it("1: creates a template", async () => {
    const template = await certs.createCertificateTemplate({ name: "Default", designConfiguration: { layout: "classic" } })
    expect(template).toMatchObject({ name: "Default", isActive: true })
  })

  it("2-3: eligible graduate is issued; mere purchase is not enough", async () => {
    const { course, version, lesson } = await makeCourseWithLesson()
    const template = await certs.createCertificateTemplate({ name: "Default" })
    const { user, enrollment } = await enrolledUser(course.id)

    const before = await certs.evaluateEligibility({ userId: user.id, courseEnrollmentId: enrollment.id })
    expect(before.eligible).toBe(false)
    await expect(
      certs.issueCertificate({ userId: user.id, courseEnrollmentId: enrollment.id, templateId: template.id }),
    ).rejects.toMatchObject({ statusCode: 400 })

    await learning.upsertLessonProgress(user.id, lesson.id, { markComplete: true })

    const cert = await certs.issueCertificate({ userId: user.id, courseEnrollmentId: enrollment.id, templateId: template.id })
    expect(cert).toMatchObject({ courseId: course.id, courseVersionId: version.id, revokedAt: null })
    expect(cert.certificateNumber).toMatch(/^CERT-/)
    expect(cert.verificationId.length).toBeGreaterThan(10)
  })

  it("4: duplicate issuance for the same completion is rejected", async () => {
    const { course, lesson } = await makeCourseWithLesson()
    const template = await certs.createCertificateTemplate({ name: "Default" })
    const { user, enrollment } = await enrolledUser(course.id)
    await learning.upsertLessonProgress(user.id, lesson.id, { markComplete: true })

    await certs.issueCertificate({ userId: user.id, courseEnrollmentId: enrollment.id, templateId: template.id })
    await expect(
      certs.issueCertificate({ userId: user.id, courseEnrollmentId: enrollment.id, templateId: template.id }),
    ).rejects.toMatchObject({ statusCode: 409 })
  })
})

describe("verification and revocation", () => {
  async function issuedCertificate() {
    const { course, lesson } = await makeCourseWithLesson()
    const template = await certs.createCertificateTemplate({ name: "Default" })
    const { user, enrollment } = await enrolledUser(course.id)
    await learning.upsertLessonProgress(user.id, lesson.id, { markComplete: true })
    const cert = await certs.issueCertificate({ userId: user.id, courseEnrollmentId: enrollment.id, templateId: template.id })
    return { course, user, cert }
  }

  it("5-6: valid certificate verifies publicly without private fields", async () => {
    const { cert } = await issuedCertificate()

    const view = await certs.verifyCertificate(cert.verificationId)
    expect(view).toMatchObject({ valid: true, certificateNumber: cert.certificateNumber, status: "VALID", studentName: "Ada Graduate" })
    const serialized = JSON.stringify(view)
    expect(serialized).not.toContain("grad@example.com")
    expect(serialized).not.toContain(cert.userId)
    expect(serialized).not.toContain(cert.courseEnrollmentId)
  })

  it("7: unknown verification id is not found", async () => {
    await expect(certs.verifyCertificate("nope-not-real")).rejects.toMatchObject({ statusCode: 404 })
  })

  it("8-9: only admins can revoke; revoked certificates report REVOKED and are preserved", async () => {
    const { cert } = await issuedCertificate()

    await expect(
      certs.revokeCertificate(cert.id, { isAdmin: false, reason: "test" }),
    ).rejects.toMatchObject({ statusCode: 403 })

    const revoked = await certs.revokeCertificate(cert.id, { isAdmin: true, reason: "Issued in error" })
    expect(revoked.revokedAt).not.toBeNull()
    expect(revoked.revocationReason).toBe("Issued in error")

    const view = await certs.verifyCertificate(cert.verificationId)
    expect(view.valid).toBe(false)
    expect(view.status).toBe("REVOKED")
    expect(await prisma.certificate.findUnique({ where: { id: cert.id } })).not.toBeNull()
  })

  it("10: certificate survives course archival", async () => {
    const { course, cert } = await issuedCertificate()
    await prisma.course.update({
      where: { id: course.id },
      data: { status: "ARCHIVED", archivedAt: new Date(), isPublished: false },
    })

    const view = await certs.verifyCertificate(cert.verificationId)
    expect(view).toMatchObject({ valid: true, status: "VALID" })
  })
})

describe("batch certificates", () => {
  it("requires minimum attendance on completed sessions", async () => {
    const { course, version } = await makeCourseWithLesson()
    const template = await certs.createCertificateTemplate({ name: "Default" })
    const { user } = await enrolledUser(course.id)
    const batch = await prisma.courseBatch.create({
      data: {
        courseId: course.id,
        courseVersionId: version.id,
        name: "Live", code: "live-p6",
        startsAt: new Date(), endsAt: new Date(Date.now() + 86400000),
        enrollmentOpensAt: new Date(), enrollmentClosesAt: new Date(Date.now() + 86400000),
        status: "ONGOING",
      },
    })
    const batchEnrollment = await prisma.batchEnrollment.create({
      data: { userId: user.id, batchId: batch.id, status: "ACTIVE", accessSource: "PAID" },
    })
    const sessions = await Promise.all(
      [1, 2, 3, 4].map((i) =>
        prisma.liveSession.create({
          data: {
            batchId: batch.id, title: `S${i}`,
            startsAt: new Date(Date.now() - i * 1000), endsAt: new Date(Date.now() - i * 1000 + 3600000),
            status: "COMPLETED",
          },
        }),
      ),
    )
    // Attended 1 of 4 completed sessions (25% < 80%).
    await prisma.sessionAttendance.create({
      data: { liveSessionId: sessions[0]!.id, userId: user.id, status: "PRESENT", attendanceMinutes: 55 },
    })

    const early = await certs.evaluateEligibility({ userId: user.id, batchEnrollmentId: batchEnrollment.id })
    expect(early.eligible).toBe(false)

    for (const s of sessions.slice(1)) {
      await prisma.sessionAttendance.create({
        data: { liveSessionId: s.id, userId: user.id, status: "PRESENT", attendanceMinutes: 55 },
      })
    }

    const cert = await certs.issueCertificate({ userId: user.id, batchEnrollmentId: batchEnrollment.id, templateId: template.id })
    expect(cert.batchEnrollmentId).toBe(batchEnrollment.id)
  })
})
