import { Router, type RequestHandler } from "express"

import { requireAuth } from "../auth/middleware/require-auth.js"
import { resolveLocalUserId } from "../auth/services/me.js"
import { isCacheAdmin } from "../cache/router.js"
import { readAuthUserId } from "../lib/clerk.js"
import { ForbiddenError, handleError, UnauthorizedError } from "../lib/errors.js"
import { createLimiter } from "../lib/rate-limit.js"
import {
  addQuestion,
  createAssignment,
  createQuiz,
  getMyQuizAttempt,
  getMySubmission,
  getQuizForStudent,
  listSubmissionsForReviewer,
  reviewSubmission,
  setAssignmentPublished,
  setQuizPublished,
  startQuizAttempt,
  submitAssignment,
  submitQuizAttempt,
  type ReviewActor,
} from "./service.js"

export const assessmentsRouter = Router()

const assessmentsLimiter = createLimiter({
  prefix: "assessments",
  windowMs: 60 * 1000,
  limit: 120,
  failClosed: true,
})

function param(req: import("express").Request, name: string): string {
  const value = req.params[name]
  return (Array.isArray(value) ? value[0] : value) ?? ""
}

const withLocalUser: RequestHandler = (req, _res, next) => {
  void (async () => {
    const clerkUserId = readAuthUserId(req)
    if (!clerkUserId) throw new UnauthorizedError("Please sign in to continue")
    const localUserId = await resolveLocalUserId(clerkUserId)
    if (!localUserId) throw new UnauthorizedError("Please sign in to continue")
    ;(req as import("express").Request & { localUserId?: string }).localUserId = localUserId
    next()
  })().catch(next)
}

function localUserIdOf(req: import("express").Request): string {
  return (req as import("express").Request & { localUserId?: string }).localUserId ?? ""
}

function requireAdmin(req: import("express").Request): void {
  if (!isCacheAdmin(readAuthUserId(req))) {
    throw new ForbiddenError("This action requires an administrator.")
  }
}

function reviewActor(req: import("express").Request): ReviewActor {
  // No Clerk→Tutor mapping exists yet, so HTTP callers act through the
  // admin allowlist; the service also accepts a tutor identity when one is
  // resolved by future instructor linking.
  return { tutorId: null, isAdmin: isCacheAdmin(readAuthUserId(req)) }
}

// Authoring (admin allowlist)
assessmentsRouter.post("/quizzes", assessmentsLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    requireAdmin(req)
    const body = (req.body ?? {}) as Record<string, unknown>
    const quiz = await createQuiz({
      courseVersionId: typeof body.courseVersionId === "string" ? body.courseVersionId : "",
      lessonId: typeof body.lessonId === "string" ? body.lessonId : null,
      title: typeof body.title === "string" ? body.title : "",
      description: typeof body.description === "string" ? body.description : null,
      passingScore: typeof body.passingScore === "number" ? body.passingScore : undefined,
      timeLimitSeconds: typeof body.timeLimitSeconds === "number" ? body.timeLimitSeconds : null,
      maxAttempts: typeof body.maxAttempts === "number" ? body.maxAttempts : null,
    })
    res.status(201).json(quiz)
  } catch (err) {
    handleError(err, res, req)
  }
})

assessmentsRouter.post("/quizzes/:quizId/questions", assessmentsLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    requireAdmin(req)
    const body = (req.body ?? {}) as { questionText?: unknown; questionType?: unknown; points?: unknown; order?: unknown; explanation?: unknown; options?: unknown }
    const options = Array.isArray(body.options)
      ? body.options.map((o) => {
          const opt = (o ?? {}) as { optionText?: unknown; isCorrect?: unknown }
          return { optionText: typeof opt.optionText === "string" ? opt.optionText : "", isCorrect: opt.isCorrect === true }
        })
      : []
    const question = await addQuestion(param(req, "quizId"), {
      questionText: typeof body.questionText === "string" ? body.questionText : "",
      questionType: (body.questionType === "SINGLE_CHOICE" || body.questionType === "MULTIPLE_CHOICE" || body.questionType === "TRUE_FALSE"
        ? body.questionType
        : "SINGLE_CHOICE") as "SINGLE_CHOICE" | "MULTIPLE_CHOICE" | "TRUE_FALSE",
      points: typeof body.points === "number" ? body.points : undefined,
      order: typeof body.order === "number" ? body.order : undefined,
      explanation: typeof body.explanation === "string" ? body.explanation : null,
      options,
    })
    res.status(201).json(question)
  } catch (err) {
    handleError(err, res, req)
  }
})

assessmentsRouter.post("/quizzes/:quizId/publish", assessmentsLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    requireAdmin(req)
    const published = (req.body as { published?: unknown } | undefined)?.published !== false
    res.status(200).json(await setQuizPublished(param(req, "quizId"), published))
  } catch (err) {
    handleError(err, res, req)
  }
})

assessmentsRouter.post("/assignments", assessmentsLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    requireAdmin(req)
    const body = (req.body ?? {}) as Record<string, unknown>
    const assignment = await createAssignment({
      courseVersionId: typeof body.courseVersionId === "string" ? body.courseVersionId : "",
      lessonId: typeof body.lessonId === "string" ? body.lessonId : null,
      title: typeof body.title === "string" ? body.title : "",
      instructions: typeof body.instructions === "string" ? body.instructions : null,
      dueAt: typeof body.dueAt === "string" ? new Date(body.dueAt) : null,
      maxPoints: typeof body.maxPoints === "number" ? body.maxPoints : 0,
    })
    res.status(201).json(assignment)
  } catch (err) {
    handleError(err, res, req)
  }
})

assessmentsRouter.post("/assignments/:assignmentId/publish", assessmentsLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    requireAdmin(req)
    const published = (req.body as { published?: unknown } | undefined)?.published !== false
    res.status(200).json(await setAssignmentPublished(param(req, "assignmentId"), published))
  } catch (err) {
    handleError(err, res, req)
  }
})

// Student quiz flow
assessmentsRouter.get("/quizzes/:quizId", assessmentsLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    res.status(200).json(await getQuizForStudent(param(req, "quizId"), localUserIdOf(req)))
  } catch (err) {
    handleError(err, res, req)
  }
})

assessmentsRouter.post("/quizzes/:quizId/attempts", assessmentsLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    res.status(201).json(await startQuizAttempt(localUserIdOf(req), param(req, "quizId")))
  } catch (err) {
    handleError(err, res, req)
  }
})

assessmentsRouter.post("/attempts/:attemptId/submit", assessmentsLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    const body = (req.body ?? {}) as { answers?: unknown }
    const answers = Array.isArray(body.answers)
      ? body.answers.map((a) => {
          const item = (a ?? {}) as { questionId?: unknown; optionIds?: unknown }
          return {
            questionId: typeof item.questionId === "string" ? item.questionId : "",
            optionIds: Array.isArray(item.optionIds) ? item.optionIds.filter((x): x is string => typeof x === "string") : [],
          }
        })
      : []
    res.status(200).json(await submitQuizAttempt(localUserIdOf(req), param(req, "attemptId"), answers))
  } catch (err) {
    handleError(err, res, req)
  }
})

assessmentsRouter.get("/attempts/:attemptId", assessmentsLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    res.status(200).json(await getMyQuizAttempt(localUserIdOf(req), param(req, "attemptId")))
  } catch (err) {
    handleError(err, res, req)
  }
})

// Assignments
assessmentsRouter.post("/assignments/:assignmentId/submissions", assessmentsLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    const text = (req.body as { submissionText?: unknown } | undefined)?.submissionText
    const submission = await submitAssignment(
      localUserIdOf(req),
      param(req, "assignmentId"),
      typeof text === "string" ? text : "",
    )
    res.status(201).json(submission)
  } catch (err) {
    handleError(err, res, req)
  }
})

assessmentsRouter.get("/submissions/:submissionId", assessmentsLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    res.status(200).json(await getMySubmission(localUserIdOf(req), param(req, "submissionId")))
  } catch (err) {
    handleError(err, res, req)
  }
})

assessmentsRouter.get("/assignments/:assignmentId/submissions", assessmentsLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    res.status(200).json(await listSubmissionsForReviewer(param(req, "assignmentId"), reviewActor(req)))
  } catch (err) {
    handleError(err, res, req)
  }
})

assessmentsRouter.post("/submissions/:submissionId/review", assessmentsLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    const body = (req.body ?? {}) as { score?: unknown; feedback?: unknown }
    const review = await reviewSubmission({
      submissionId: param(req, "submissionId"),
      actor: reviewActor(req),
      score: typeof body.score === "number" ? body.score : NaN,
      feedback: typeof body.feedback === "string" ? body.feedback : null,
    })
    res.status(200).json(review)
  } catch (err) {
    handleError(err, res, req)
  }
})
