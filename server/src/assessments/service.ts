import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../lib/errors.js"
import { assertLessonAccess } from "../learning/service.js"
import { prisma } from "../lib/prisma.js"

/**
 * LMS P5 assessments. Correctness data (`QuizOption.isCorrect`,
 * `Question.explanation`) is never selected by student-facing reads;
 * grading is deterministic and server-side only.
 */

async function assertVersionAccess(userId: string, courseVersionId: string) {
  const version = await prisma.courseVersion.findUnique({
    where: { id: courseVersionId },
    include: { course: { select: { id: true, isPublished: true, status: true } } },
  })
  if (!version) throw new NotFoundError("Course version not found.")
  if (!version.course.isPublished || version.course.status === "ARCHIVED") {
    throw new ForbiddenError("This course is not available.")
  }
  const enrollment = await prisma.courseEnrollment.findFirst({
    where: {
      userId,
      courseId: version.courseId,
      status: "ACTIVE",
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    select: { courseVersionId: true },
  })
  if (!enrollment) throw new ForbiddenError("You do not have access to this assessment.")
  if (enrollment.courseVersionId && enrollment.courseVersionId !== courseVersionId) {
    throw new ForbiddenError("This assessment is not part of the curriculum version you enrolled in.")
  }
  return version
}

async function assertAssessmentAccess(userId: string, courseVersionId: string, lessonId: string | null) {
  if (lessonId) {
    await assertLessonAccess(userId, lessonId)
    return
  }
  await assertVersionAccess(userId, courseVersionId)
}

export async function createQuiz(input: {
  courseVersionId: string
  lessonId?: string | null
  title: string
  description?: string | null
  passingScore?: number
  timeLimitSeconds?: number | null
  maxAttempts?: number | null
}) {
  const passingScore = input.passingScore ?? 60
  if (!Number.isInteger(passingScore) || passingScore < 0 || passingScore > 100) {
    throw new BadRequestError("Passing score must be an integer between 0 and 100.")
  }
  if (input.maxAttempts !== undefined && input.maxAttempts !== null && (!Number.isInteger(input.maxAttempts) || input.maxAttempts <= 0)) {
    throw new BadRequestError("Max attempts must be a positive integer (or null for unlimited).")
  }
  const version = await prisma.courseVersion.findUnique({
    where: { id: input.courseVersionId },
    select: { id: true },
  })
  if (!version) throw new NotFoundError("Course version not found.")
  if (input.lessonId) {
    const lesson = await prisma.lesson.findUnique({
      where: { id: input.lessonId },
      select: { id: true, section: { select: { courseVersionId: true } } },
    })
    if (!lesson) throw new NotFoundError("Lesson not found.")
    if (lesson.section.courseVersionId && lesson.section.courseVersionId !== input.courseVersionId) {
      throw new BadRequestError("Lesson does not belong to the selected course version.")
    }
  }

  return prisma.quiz.create({
    data: {
      courseVersionId: input.courseVersionId,
      lessonId: input.lessonId ?? null,
      title: input.title,
      description: input.description ?? null,
      passingScore,
      timeLimitSeconds: input.timeLimitSeconds ?? null,
      maxAttempts: input.maxAttempts ?? null,
    },
  })
}

export interface AddQuestionOption {
  optionText: string
  isCorrect: boolean
}

export async function addQuestion(
  quizId: string,
  input: {
    questionText: string
    questionType: "SINGLE_CHOICE" | "MULTIPLE_CHOICE" | "TRUE_FALSE"
    points?: number
    order?: number
    explanation?: string | null
    options: AddQuestionOption[]
  },
) {
  const quiz = await prisma.quiz.findUnique({ where: { id: quizId }, select: { id: true } })
  if (!quiz) throw new NotFoundError("Quiz not found.")

  const points = input.points ?? 1
  if (!Number.isInteger(points) || points <= 0) {
    throw new BadRequestError("Question points must be a positive integer.")
  }
  const correctCount = input.options.filter((o) => o.isCorrect).length
  if (input.questionType === "TRUE_FALSE") {
    if (input.options.length !== 2) throw new BadRequestError("True/false questions need exactly two options.")
    if (correctCount !== 1) throw new BadRequestError("True/false questions need exactly one correct option.")
  } else if (input.questionType === "SINGLE_CHOICE") {
    if (input.options.length < 2) throw new BadRequestError("Choice questions need at least two options.")
    if (correctCount !== 1) throw new BadRequestError("Single-choice questions need exactly one correct option.")
  } else {
    if (input.options.length < 2) throw new BadRequestError("Choice questions need at least two options.")
    if (correctCount < 1) throw new BadRequestError("Multiple-choice questions need at least one correct option.")
  }

  const latestRow =
    input.order === undefined
      ? await prisma.question.findFirst({ where: { quizId }, orderBy: { order: "desc" }, select: { order: true } })
      : null
  const order = input.order ?? (latestRow?.order ?? 0) + 1

  try {
    return await prisma.question.create({
      data: {
        quizId,
        questionText: input.questionText,
        questionType: input.questionType,
        points,
        order,
        explanation: input.explanation ?? null,
        options: { create: input.options.map((o, i) => ({ optionText: o.optionText, order: i + 1, isCorrect: o.isCorrect })) },
      },
      include: { options: { orderBy: { order: "asc" } } },
    })
  } catch (err) {
    if (isUniqueViolation(err)) throw new ConflictError("A question with this order already exists in the quiz.")
    throw err
  }
}

export async function setQuizPublished(quizId: string, published: boolean) {
  const quiz = await prisma.quiz.findUnique({ where: { id: quizId }, select: { id: true } })
  if (!quiz) throw new NotFoundError("Quiz not found.")
  return prisma.quiz.update({ where: { id: quizId }, data: { isPublished: published } })
}

export async function getQuizForStudent(quizId: string, userId: string) {
  const quiz = await prisma.quiz.findUnique({
    where: { id: quizId },
    include: {
      questions: {
        orderBy: { order: "asc" },
        select: {
          id: true,
          questionText: true,
          questionType: true,
          points: true,
          order: true,
          // Answer keys are deliberately NOT selected here.
          options: { orderBy: { order: "asc" }, select: { id: true, optionText: true, order: true } },
        },
      },
    },
  })
  if (!quiz || !quiz.isPublished) throw new NotFoundError("Quiz not found.")
  await assertAssessmentAccess(userId, quiz.courseVersionId, quiz.lessonId)

  return {
    id: quiz.id,
    courseVersionId: quiz.courseVersionId,
    lessonId: quiz.lessonId,
    title: quiz.title,
    description: quiz.description,
    passingScore: quiz.passingScore,
    timeLimitSeconds: quiz.timeLimitSeconds,
    maxAttempts: quiz.maxAttempts,
    questions: quiz.questions,
  }
}

export async function startQuizAttempt(userId: string, quizId: string) {
  const quiz = await prisma.quiz.findUnique({
    where: { id: quizId },
    select: { id: true, isPublished: true, maxAttempts: true, courseVersionId: true, lessonId: true },
  })
  if (!quiz || !quiz.isPublished) throw new NotFoundError("Quiz not found.")
  await assertAssessmentAccess(userId, quiz.courseVersionId, quiz.lessonId)

  const count = await prisma.quizAttempt.count({ where: { quizId, userId } })
  if (quiz.maxAttempts !== null && count >= quiz.maxAttempts) {
    throw new ConflictError("You have reached the maximum number of attempts for this quiz.")
  }

  try {
    return await prisma.quizAttempt.create({
      data: { quizId, userId, attemptNumber: count + 1, status: "IN_PROGRESS" },
    })
  } catch (err) {
    if (isUniqueViolation(err)) throw new ConflictError("An attempt is already being recorded; please retry.")
    throw err
  }
}

export interface SubmitAnswerInput {
  questionId: string
  optionIds: string[]
}

export async function submitQuizAttempt(userId: string, attemptId: string, answers: SubmitAnswerInput[]) {
  const attempt = await prisma.quizAttempt.findUnique({
    where: { id: attemptId },
    include: { quiz: { select: { id: true, passingScore: true } } },
  })
  if (!attempt || attempt.userId !== userId) throw new NotFoundError("Quiz attempt not found.")
  if (attempt.status !== "IN_PROGRESS") {
    throw new ConflictError("This attempt has already been submitted.")
  }

  const seen = new Set<string>()
  for (const a of answers) {
    if (seen.has(a.questionId)) {
      throw new BadRequestError("Duplicate answer for the same question in one submission.")
    }
    seen.add(a.questionId)
  }

  const questions = await prisma.question.findMany({
    where: { quizId: attempt.quizId },
    include: { options: { select: { id: true, isCorrect: true } } },
  })
  const byId = new Map(questions.map((q) => [q.id, q]))
  for (const a of answers) {
    const question = byId.get(a.questionId)
    if (!question) throw new BadRequestError("Answer references a question that is not part of this quiz.")
    const validOptionIds = new Set(question.options.map((o) => o.id))
    for (const oid of a.optionIds) {
      if (!validOptionIds.has(oid)) {
        throw new BadRequestError("Answer references an option that does not belong to the question.")
      }
    }
  }

  const totalPoints = questions.reduce((sum, q) => sum + q.points, 0)
  let score = 0
  const graded = answers.map((a) => {
    const question = byId.get(a.questionId)!
    const correctIds = new Set(question.options.filter((o) => o.isCorrect).map((o) => o.id))
    const selected = new Set(a.optionIds)
    const isCorrect =
      selected.size === correctIds.size && [...selected].every((id) => correctIds.has(id))
    const pointsAwarded = isCorrect ? question.points : 0
    score += pointsAwarded
    return {
      attemptId: attempt.id,
      questionId: a.questionId,
      answerData: a.optionIds,
      pointsAwarded,
      isCorrect,
    }
  })
  const percentage = totalPoints === 0 ? 0 : Math.round((score / totalPoints) * 100)
  const passed = percentage >= attempt.quiz.passingScore

  const submitted = await prisma.$transaction(async (tx) => {
    await tx.quizAnswer.createMany({ data: graded })
    return tx.quizAttempt.update({
      where: { id: attempt.id },
      data: { status: "SUBMITTED", score, percentage, passed, submittedAt: new Date() },
    })
  })

  return { attemptId: submitted.id, score, percentage, passed, status: submitted.status }
}

export async function getMyQuizAttempt(userId: string, attemptId: string) {
  const attempt = await prisma.quizAttempt.findUnique({
    where: { id: attemptId },
    include: { answers: { select: { questionId: true, answerData: true, pointsAwarded: true, isCorrect: true } } },
  })
  if (!attempt || attempt.userId !== userId) throw new NotFoundError("Quiz attempt not found.")
  return attempt
}

export async function createAssignment(input: {
  courseVersionId: string
  lessonId?: string | null
  title: string
  instructions?: string | null
  dueAt?: Date | null
  maxPoints: number
}) {
  if (!Number.isInteger(input.maxPoints) || input.maxPoints <= 0) {
    throw new BadRequestError("Max points must be a positive integer.")
  }
  const version = await prisma.courseVersion.findUnique({
    where: { id: input.courseVersionId },
    select: { id: true },
  })
  if (!version) throw new NotFoundError("Course version not found.")
  if (input.lessonId) {
    const lesson = await prisma.lesson.findUnique({
      where: { id: input.lessonId },
      select: { id: true, section: { select: { courseVersionId: true } } },
    })
    if (!lesson) throw new NotFoundError("Lesson not found.")
    if (lesson.section.courseVersionId && lesson.section.courseVersionId !== input.courseVersionId) {
      throw new BadRequestError("Lesson does not belong to the selected course version.")
    }
  }

  return prisma.assignment.create({
    data: {
      courseVersionId: input.courseVersionId,
      lessonId: input.lessonId ?? null,
      title: input.title,
      instructions: input.instructions ?? null,
      dueAt: input.dueAt ?? null,
      maxPoints: input.maxPoints,
    },
  })
}

export async function setAssignmentPublished(assignmentId: string, published: boolean) {
  const assignment = await prisma.assignment.findUnique({ where: { id: assignmentId }, select: { id: true } })
  if (!assignment) throw new NotFoundError("Assignment not found.")
  return prisma.assignment.update({ where: { id: assignmentId }, data: { isPublished: published } })
}

export async function submitAssignment(userId: string, assignmentId: string, submissionText: string) {
  const assignment = await prisma.assignment.findUnique({
    where: { id: assignmentId },
    select: { id: true, isPublished: true, dueAt: true, courseVersionId: true, lessonId: true },
  })
  if (!assignment || !assignment.isPublished) throw new NotFoundError("Assignment not found.")
  if (assignment.dueAt && assignment.dueAt < new Date()) {
    throw new BadRequestError("This assignment is past its due date.")
  }
  await assertAssessmentAccess(userId, assignment.courseVersionId, assignment.lessonId)

  return prisma.$transaction(async (tx) => {
    const submission = await tx.submission.upsert({
      where: { assignmentId_userId: { assignmentId, userId } },
      create: { assignmentId, userId, submissionText, status: "SUBMITTED" },
      update: { submissionText, status: "SUBMITTED", submittedAt: new Date() },
    })
    // A resubmission invalidates any previous review.
    await tx.submissionReview.deleteMany({ where: { submissionId: submission.id } })
    return submission
  })
}

export async function getMySubmission(userId: string, submissionId: string) {
  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    include: { review: true },
  })
  if (!submission || submission.userId !== userId) throw new NotFoundError("Submission not found.")
  return submission
}

export interface ReviewActor {
  tutorId: string | null
  isAdmin: boolean
}

async function assertReviewerAuthorized(actor: ReviewActor, courseId: string) {
  if (actor.isAdmin) return
  if (!actor.tutorId) throw new ForbiddenError("Only an assigned instructor or an administrator can review submissions.")
  const tutor = await prisma.tutor.findUnique({ where: { id: actor.tutorId }, select: { id: true } })
  if (!tutor) throw new NotFoundError("Reviewer instructor not found.")
  const assigned = await prisma.courseInstructor.findFirst({
    where: { courseId, instructorId: actor.tutorId },
    select: { id: true },
  })
  if (!assigned) {
    throw new ForbiddenError("Only an assigned course instructor or an administrator can review submissions.")
  }
}

export async function reviewSubmission(input: {
  submissionId: string
  actor: ReviewActor
  score: number
  feedback?: string | null
}) {
  const submission = await prisma.submission.findUnique({
    where: { id: input.submissionId },
    include: {
      assignment: { include: { courseVersion: { select: { courseId: true, course: { select: { id: true } } } } } },
    },
  })
  if (!submission) throw new NotFoundError("Submission not found.")
  if (!Number.isInteger(input.score) || input.score < 0 || input.score > submission.assignment.maxPoints) {
    throw new BadRequestError(`Score must be an integer between 0 and ${submission.assignment.maxPoints}.`)
  }
  if (!input.actor.tutorId && !input.actor.isAdmin) {
    throw new ForbiddenError("Only an assigned instructor or an administrator can review submissions.")
  }
  if (!input.actor.tutorId) {
    // Reviews are stored against a Tutor identity (FK); an admin without a
    // tutor profile cannot be recorded as reviewer yet.
    throw new BadRequestError("Reviews require a reviewer instructor profile.")
  }

  await assertReviewerAuthorized(input.actor, submission.assignment.courseVersion.courseId)

  return prisma.$transaction(async (tx) => {
    const review = await tx.submissionReview.upsert({
      where: { submissionId: input.submissionId },
      create: {
        submissionId: input.submissionId,
        reviewerId: input.actor.tutorId!,
        score: input.score,
        feedback: input.feedback ?? null,
      },
      update: { score: input.score, feedback: input.feedback ?? null, reviewedAt: new Date() },
    })
    await tx.submission.update({ where: { id: input.submissionId }, data: { status: "REVIEWED" } })
    return review
  })
}

export async function listSubmissionsForReviewer(assignmentId: string, actor: ReviewActor) {
  const assignment = await prisma.assignment.findUnique({
    where: { id: assignmentId },
    include: { courseVersion: { select: { courseId: true } } },
  })
  if (!assignment) throw new NotFoundError("Assignment not found.")
  await assertReviewerAuthorized(actor, assignment.courseVersion.courseId)
  return prisma.submission.findMany({
    where: { assignmentId },
    orderBy: [{ submittedAt: "desc" }],
    include: { review: true },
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
