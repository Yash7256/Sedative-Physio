import { beforeEach, describe, expect, it } from "vitest"

/**
 * LMS P5 assessment integration tests against real PostgreSQL (embedded
 * PGlite harness). Grading is server-side; answer keys must never appear
 * in student-facing payloads.
 */
const { prisma } = await import("../../lib/prisma.js")
const catalogue = await import("../../courses/catalogue.js")
const payments = await import("../../payments/service.js")
const assessments = await import("../service.js")

async function truncate() {
  await prisma.$executeRaw`TRUNCATE TABLE "SubmissionReview", "Submission", "Assignment", "QuizAnswer", "QuizAttempt", "QuizOption", "Question", "Quiz", "LessonProgress", "LearningActivity", "Enrollment", "CourseEnrollment", "Lesson", "CourseSection", "CourseVersion", "CourseInstructor", "Course", "Tutor", "User" CASCADE`
}

beforeEach(async () => {
  await truncate()
})

async function setupCourse() {
  const course = await prisma.course.create({
    data: { title: "Cardio", slug: "cardio-p5", price: 0, isFree: true, isPublished: true, status: "PUBLISHED" },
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

async function makeUser(email = "student@example.com") {
  return prisma.user.create({ data: { email, clerkUserId: `clerk_${email}` } })
}

async function enrolledUser(courseId: string, email?: string) {
  const user = await makeUser(email)
  await payments.grantCourseAccess(user.id, courseId, { grantedByUserId: user.id })
  return user
}

async function makeQuizWithQuestions(versionId: string, lessonId?: string) {
  const quiz = await assessments.createQuiz({
    courseVersionId: versionId,
    lessonId,
    title: "Week 1 Check",
    passingScore: 60,
    maxAttempts: 2,
  })
  const single = await assessments.addQuestion(quiz.id, {
    questionText: "2+2?",
    questionType: "SINGLE_CHOICE",
    points: 2,
    explanation: "secret-explanation",
    options: [
      { optionText: "3", isCorrect: false },
      { optionText: "4", isCorrect: true },
    ],
  })
  const multi = await assessments.addQuestion(quiz.id, {
    questionText: "Pick vowels",
    questionType: "MULTIPLE_CHOICE",
    points: 3,
    options: [
      { optionText: "a", isCorrect: true },
      { optionText: "b", isCorrect: false },
      { optionText: "e", isCorrect: true },
    ],
  })
  const tf = await assessments.addQuestion(quiz.id, {
    questionText: "Sky is blue",
    questionType: "TRUE_FALSE",
    points: 1,
    options: [
      { optionText: "True", isCorrect: true },
      { optionText: "False", isCorrect: false },
    ],
  })
  return { quiz, single, multi, tf }
}

describe("quiz authoring", () => {
  it("1+3+4: quiz and questions with options; option-set rules enforced", async () => {
    const { version } = await setupCourse()
    const { quiz, single } = await makeQuizWithQuestions(version.id)

    expect(quiz.isPublished).toBe(false)
    expect(single.options).toHaveLength(2)

    await expect(
      assessments.addQuestion(quiz.id, {
        questionText: "bad",
        questionType: "SINGLE_CHOICE",
        options: [
          { optionText: "x", isCorrect: true },
          { optionText: "y", isCorrect: true },
        ],
      }),
    ).rejects.toMatchObject({ statusCode: 400 })
    await expect(
      assessments.addQuestion(quiz.id, {
        questionText: "bad2",
        questionType: "TRUE_FALSE",
        options: [{ optionText: "True", isCorrect: true }],
      }),
    ).rejects.toMatchObject({ statusCode: 400 })
    await expect(
      assessments.addQuestion(quiz.id, {
        questionText: "bad3",
        questionType: "MULTIPLE_CHOICE",
        options: [
          { optionText: "x", isCorrect: false },
          { optionText: "y", isCorrect: false },
        ],
      }),
    ).rejects.toMatchObject({ statusCode: 400 })
  })

  it("2: unpublished quiz is invisible to students", async () => {
    const { course, version } = await setupCourse()
    const { quiz } = await makeQuizWithQuestions(version.id)
    const user = await enrolledUser(course.id)

    await expect(assessments.getQuizForStudent(quiz.id, user.id)).rejects.toMatchObject({ statusCode: 404 })

    await assessments.setQuizPublished(quiz.id, true)
    await expect(assessments.getQuizForStudent(quiz.id, user.id)).resolves.toBeTruthy()
  })
})

describe("student quiz flow", () => {
  it("5+12: entitled student sees questions without answer keys or explanations", async () => {
    const { course, version } = await setupCourse()
    const { quiz } = await makeQuizWithQuestions(version.id)
    await assessments.setQuizPublished(quiz.id, true)
    const user = await enrolledUser(course.id)

    const view = await assessments.getQuizForStudent(quiz.id, user.id)
    const serialized = JSON.stringify(view)
    expect(serialized).not.toContain("isCorrect")
    expect(serialized).not.toContain("secret-explanation")
    expect(view.questions[0]?.options[0]).not.toHaveProperty("isCorrect")
  })

  it("6: non-enrolled student is denied", async () => {
    const { version } = await setupCourse()
    const { quiz } = await makeQuizWithQuestions(version.id)
    await assessments.setQuizPublished(quiz.id, true)
    const stranger = await makeUser("stranger@example.com")

    await expect(assessments.getQuizForStudent(quiz.id, stranger.id)).rejects.toMatchObject({ statusCode: 403 })
    await expect(assessments.startQuizAttempt(stranger.id, quiz.id)).rejects.toMatchObject({ statusCode: 403 })
  })

  it("7-11: attempts, server-side grading, passing score, attempt limit", async () => {
    const { course, version } = await setupCourse()
    const { quiz, single, multi, tf } = await makeQuizWithQuestions(version.id)
    await assessments.setQuizPublished(quiz.id, true)
    const user = await enrolledUser(course.id)

    const attempt = await assessments.startQuizAttempt(user.id, quiz.id)
    expect(attempt.attemptNumber).toBe(1)

    const correct = async (qid: string) =>
      (await prisma.quizOption.findMany({ where: { questionId: qid, isCorrect: true }, select: { id: true } })).map((o) => o.id)
    const [sCorrect, mCorrect, tCorrect] = await Promise.all([correct(single.id), correct(multi.id), correct(tf.id)])

    const result = await assessments.submitQuizAttempt(user.id, attempt.id, [
      { questionId: single.id, optionIds: [sCorrect[0]!] },
      { questionId: multi.id, optionIds: [mCorrect[1]!] }, // partial set → 0 (all-or-nothing)
      { questionId: tf.id, optionIds: [tCorrect[0]!] },
    ])

    expect(result).toMatchObject({ score: 3, percentage: 50, passed: false })

    // Own completed attempt is readable with its grading.
    const mine = await assessments.getMyQuizAttempt(user.id, attempt.id)
    expect(mine?.status).toBe("SUBMITTED")
    expect(mine?.answers).toHaveLength(3)

    // Second attempt allowed (maxAttempts=2), third rejected.
    const second = await assessments.startQuizAttempt(user.id, quiz.id)
    expect(second.attemptNumber).toBe(2)
    await expect(assessments.startQuizAttempt(user.id, quiz.id)).rejects.toMatchObject({ statusCode: 409 })
  })

  it("duplicate answers for one question in a payload are rejected", async () => {
    const { course, version } = await setupCourse()
    const { quiz, single } = await makeQuizWithQuestions(version.id)
    await assessments.setQuizPublished(quiz.id, true)
    const user = await enrolledUser(course.id)
    const attempt = await assessments.startQuizAttempt(user.id, quiz.id)

    await expect(
      assessments.submitQuizAttempt(user.id, attempt.id, [
        { questionId: single.id, optionIds: [] },
        { questionId: single.id, optionIds: [] },
      ]),
    ).rejects.toMatchObject({ statusCode: 400 })
  })
})

describe("assignments", () => {
  async function setupAssignment() {
    const { course, version, section, lesson } = await setupCourse()
    const assignment = await assessments.createAssignment({
      courseVersionId: version.id,
      lessonId: lesson.id,
      title: "Reflective essay",
      maxPoints: 100,
    })
    await assessments.setAssignmentPublished(assignment.id, true)
    return { course, version, section, lesson, assignment }
  }

  it("13-15: submission is stored and scoped to its owner", async () => {
    const { course, assignment } = await setupAssignment()
    const user = await enrolledUser(course.id)
    const other = await enrolledUser(course.id, "other@example.com")

    const submission = await assessments.submitAssignment(user.id, assignment.id, "My essay")
    expect(submission.status).toBe("SUBMITTED")

    await expect(assessments.getMySubmission(other.id, submission.id)).rejects.toMatchObject({ statusCode: 404 })
    expect((await assessments.getMySubmission(user.id, submission.id))?.submissionText).toBe("My essay")
  })

  it("16-17: only assigned course instructors (or admins) may grade, within range", async () => {
    const { course, assignment } = await setupAssignment()
    const tutor = await prisma.tutor.create({ data: { name: "Dr Reviewer" } })
    await catalogue.assignInstructor(course.id, tutor.id)
    const outsider = await prisma.tutor.create({ data: { name: "Dr Outsider" } })
    const user = await enrolledUser(course.id)
    const submission = await assessments.submitAssignment(user.id, assignment.id, "Essay")

    await expect(
      assessments.reviewSubmission({ submissionId: submission.id, actor: { tutorId: outsider.id, isAdmin: false }, score: 80 }),
    ).rejects.toMatchObject({ statusCode: 403 })
    await expect(
      assessments.reviewSubmission({ submissionId: submission.id, actor: { tutorId: tutor.id, isAdmin: false }, score: 101 }),
    ).rejects.toMatchObject({ statusCode: 400 })

    const review = await assessments.reviewSubmission({
      submissionId: submission.id,
      actor: { tutorId: tutor.id, isAdmin: false },
      score: 85,
      feedback: "Strong work",
    })
    expect(review.score).toBe(85)
    expect((await assessments.getMySubmission(user.id, submission.id))?.status).toBe("REVIEWED")
  })

  it("18: historical results survive publishing a new curriculum version", async () => {
    const { course, version } = await setupCourse()
    const { quiz } = await makeQuizWithQuestions(version.id)
    await assessments.setQuizPublished(quiz.id, true)
    const user = await enrolledUser(course.id)
    const attempt = await assessments.startQuizAttempt(user.id, quiz.id)
    await assessments.submitQuizAttempt(user.id, attempt.id, [])

    const v2 = await catalogue.createCourseVersion(course.id, {})
    await catalogue.publishCourseVersion(v2.id)

    const mine = await assessments.getMyQuizAttempt(user.id, attempt.id)
    expect(mine?.status).toBe("SUBMITTED")
    expect(mine?.quizId).toBe(quiz.id)
  })
})
