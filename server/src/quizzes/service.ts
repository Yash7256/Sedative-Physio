import { weekScopeKey } from "../leaderboards/week.js"
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../lib/errors.js"
import { prisma } from "../lib/prisma.js"
import { gradeAnswers, type GradedAnswer, type SubmittedAnswer } from "./grading.js"

const GRACE_MS = 15_000

/** Quizzes under this unpublished course are open to every signed-in user. */
export const PUBLIC_COURSE_SLUG = "public-quiz"

export async function isPublicCourse(courseId: string): Promise<boolean> {
  const course = await prisma.course.findFirst({
    where: { id: courseId, slug: PUBLIC_COURSE_SLUG },
    select: { id: true },
  })
  return course !== null
}

export async function getPublicQuiz() {
  const quiz = await prisma.quiz.findFirst({
    where: { isPublished: true, course: { slug: PUBLIC_COURSE_SLUG } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true },
  })
  if (!quiz) throw new NotFoundError("There is no public quiz yet.")
  return { quizId: quiz.id }
}

/** Filter for an enrollment that currently gives access. */
export function activeEnrollment(courseId: string) {
  return {
    courseId,
    status: "ACTIVE" as const,
    OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
  }
}

export async function assertCourseAccess(userId: string, courseId: string): Promise<void> {
  if (await isPublicCourse(courseId)) return
  const enrollment = await prisma.courseEnrollment.findFirst({
    where: { userId, ...activeEnrollment(courseId), course: { isPublished: true } },
    select: { id: true },
  })
  if (!enrollment) throw new ForbiddenError("You do not have access to this course.")
}

export async function getAccessibleQuiz(userId: string, quizId: string) {
  const quiz = await prisma.quiz.findFirst({ where: { id: quizId, isPublished: true } })
  if (!quiz) throw new NotFoundError("Quiz not found.")
  await assertCourseAccess(userId, quiz.courseId)
  return quiz
}

export async function listQuizzes(userId: string, courseId: string) {
  await assertCourseAccess(userId, courseId)
  const quizzes = await prisma.quiz.findMany({
    where: { courseId, isPublished: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      title: true,
      description: true,
      timeLimitSeconds: true,
      maxAttempts: true,
      _count: { select: { questions: true } },
      attempts: { where: { userId }, select: { status: true } },
    },
  })
  return quizzes.map(({ _count, attempts, ...quiz }) => ({
    ...quiz,
    questionCount: _count.questions,
    attemptsUsed: attempts.length,
    inProgress: attempts.some((a) => a.status === "IN_PROGRESS"),
  }))
}

/** Questions as a student sees them. Never select isCorrect or explanation here. */
function studentQuestions(quizId: string) {
  return prisma.quizQuestion.findMany({
    where: { quizId },
    orderBy: { order: "asc" },
    select: {
      id: true,
      type: true,
      text: true,
      points: true,
      options: { orderBy: { order: "asc" }, select: { id: true, text: true } },
    },
  })
}

export async function startAttempt(userId: string, quizId: string) {
  const quiz = await getAccessibleQuiz(userId, quizId)

  const attempt = await prisma.$transaction(async (tx) => {
    // One start at a time per user and quiz. The lock ends with the transaction.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${quizId}:${userId}`}))`
    const attempts = await tx.quizAttempt.findMany({ where: { quizId, userId } })
    const open = attempts.find((a) => a.status === "IN_PROGRESS")
    if (open && open.expiresAt.getTime() > Date.now()) return open
    if (open) {
      await tx.quizAttempt.update({
        where: { id: open.id },
        data: { status: "SUBMITTED", score: 0, timeSeconds: quiz.timeLimitSeconds, answers: [], submittedAt: new Date() },
      })
    }
    if (quiz.maxAttempts !== null && attempts.length >= quiz.maxAttempts) return null
    const startedAt = new Date()
    return tx.quizAttempt.create({
      data: {
        quizId,
        userId,
        attemptNumber: attempts.length + 1,
        startedAt,
        expiresAt: new Date(startedAt.getTime() + quiz.timeLimitSeconds * 1000),
      },
    })
  })

  if (!attempt) throw new ConflictError("You have no attempts left for this quiz.")

  return {
    attemptId: attempt.id,
    attemptNumber: attempt.attemptNumber,
    secondsLeft: Math.max(0, Math.floor((attempt.expiresAt.getTime() - Date.now()) / 1000)),
    title: quiz.title,
    questions: await studentQuestions(quizId),
  }
}

export async function submitAttempt(userId: string, attemptId: string, answers: SubmittedAnswer[]) {
  const attempt = await prisma.quizAttempt.findFirst({
    where: { id: attemptId, userId },
    include: { quiz: true },
  })
  if (!attempt) throw new NotFoundError("Attempt not found.")
  await assertCourseAccess(userId, attempt.quiz.courseId)
  if (attempt.status !== "IN_PROGRESS") return getResult(userId, attemptId)

  const questions = await prisma.quizQuestion.findMany({
    where: { quizId: attempt.quizId },
    select: { id: true, points: true, options: { select: { id: true, isCorrect: true } } },
  })
  const result = gradeAnswers(questions, answers)
  if (!result) throw new BadRequestError("Answers do not match this quiz.")

  const isPublic = await isPublicCourse(attempt.quiz.courseId)
  const now = new Date()
  const late = now.getTime() > attempt.expiresAt.getTime() + GRACE_MS
  const score = late ? 0 : result.score
  const elapsed = Math.round((now.getTime() - attempt.startedAt.getTime()) / 1000)
  const timeSeconds = Math.min(Math.max(elapsed, 0), attempt.quiz.timeLimitSeconds)

  await prisma.$transaction(async (tx) => {
    // Only the request that flips IN_PROGRESS may add leaderboard points.
    const { count } = await tx.quizAttempt.updateMany({
      where: { id: attemptId, userId, status: "IN_PROGRESS" },
      data: {
        status: "SUBMITTED",
        score,
        maxScore: result.maxScore,
        timeSeconds,
        answers: late ? [] : result.graded.map((a) => ({ ...a })),
        submittedAt: now,
      },
    })
    if (count !== 1 || attempt.attemptNumber !== 1 || !attempt.quiz.isRanked) return
    // The public quiz has its own board and does not add to course or global boards.
    if (isPublic) return

    for (const scopeKey of [`course:${attempt.quiz.courseId}`, weekScopeKey(now), "all"]) {
      await tx.leaderboardScore.upsert({
        where: { scopeKey_userId: { scopeKey, userId } },
        create: { scopeKey, userId, points: score, timeSeconds },
        update: { points: { increment: score }, timeSeconds: { increment: timeSeconds } },
      })
    }
  })

  return getResult(userId, attemptId)
}

export async function getResult(userId: string, attemptId: string) {
  const attempt = await prisma.quizAttempt.findFirst({
    where: { id: attemptId, userId },
    include: {
      quiz: {
        include: {
          questions: { orderBy: { order: "asc" }, include: { options: { orderBy: { order: "asc" } } } },
        },
      },
    },
  })
  if (!attempt) throw new NotFoundError("Attempt not found.")
  if (attempt.status !== "SUBMITTED") throw new ConflictError("This attempt is not submitted yet.")
  await assertCourseAccess(userId, attempt.quiz.courseId)

  const answers = new Map(
    ((attempt.answers ?? []) as unknown as GradedAnswer[]).map((a) => [a.questionId, a]),
  )
  const score = attempt.score ?? 0
  const maxScore = attempt.maxScore ?? attempt.quiz.questions.reduce((sum, q) => sum + q.points, 0)
  return {
    attemptId: attempt.id,
    quizId: attempt.quizId,
    score,
    maxScore,
    passed: maxScore > 0 && (score * 100) / maxScore >= attempt.quiz.passingScore,
    timeSeconds: attempt.timeSeconds ?? 0,
    questions: attempt.quiz.questions.map((q) => ({
      id: q.id,
      text: q.text,
      explanation: q.explanation,
      pointsAwarded: answers.get(q.id)?.pointsAwarded ?? 0,
      selectedOptionIds: answers.get(q.id)?.optionIds ?? [],
      options: q.options.map((o) => ({ id: o.id, text: o.text, isCorrect: o.isCorrect })),
    })),
  }
}
