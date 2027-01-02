import { Router, type Request } from "express"

import { requireAuth } from "../auth/middleware/require-auth.js"
import { resolveLocalUserId } from "../auth/services/me.js"
import { readAuthUserId } from "../lib/clerk.js"
import { BadRequestError, handleError, UnauthorizedError } from "../lib/errors.js"
import { createLimiter } from "../lib/rate-limit.js"
import type { SubmittedAnswer } from "./grading.js"
import { getPublicQuiz, getResult, listQuizzes, startAttempt, submitAttempt } from "./service.js"

export const quizzesRouter = Router()

const userKey = (req: Request) => `user:${readAuthUserId(req) ?? "anonymous"}`

const writeLimiter = createLimiter({
  prefix: "quiz-write",
  windowMs: 60 * 1000,
  limit: 20,
  keyGenerator: userKey,
  failClosed: true,
})

const readLimiter = createLimiter({ prefix: "quiz-read", windowMs: 60 * 1000, limit: 60, keyGenerator: userKey })

export async function localUserId(req: Request): Promise<string> {
  const id = await resolveLocalUserId(readAuthUserId(req))
  if (!id) throw new UnauthorizedError("Please sign in to continue")
  return id
}

export function idValue(value: unknown, name: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 128) {
    throw new BadRequestError(`${name} is invalid.`)
  }
  return value
}

function readAnswers(body: unknown): SubmittedAnswer[] {
  const answers = (body as { answers?: unknown } | undefined)?.answers
  if (!Array.isArray(answers) || answers.length > 200) throw new BadRequestError("answers is invalid.")
  return answers.map((raw) => {
    const item = (raw ?? {}) as { questionId?: unknown; optionIds?: unknown }
    if (!Array.isArray(item.optionIds) || item.optionIds.length > 20) {
      throw new BadRequestError("optionIds is invalid.")
    }
    return {
      questionId: idValue(item.questionId, "questionId"),
      optionIds: item.optionIds.map((id) => idValue(id, "optionId")),
    }
  })
}

quizzesRouter.get("/public-quiz", requireAuth, readLimiter, async (req, res) => {
  try {
    res.json(await getPublicQuiz())
  } catch (err) {
    handleError(err, res, req)
  }
})

quizzesRouter.get("/quizzes", requireAuth, readLimiter, async (req, res) => {
  try {
    const courseId = idValue(req.query.courseId, "courseId")
    res.json({ items: await listQuizzes(await localUserId(req), courseId) })
  } catch (err) {
    handleError(err, res, req)
  }
})

quizzesRouter.post("/quizzes/:quizId/attempts", requireAuth, writeLimiter, async (req, res) => {
  try {
    const quizId = idValue(req.params.quizId, "quizId")
    res.json(await startAttempt(await localUserId(req), quizId))
  } catch (err) {
    handleError(err, res, req)
  }
})

quizzesRouter.post("/attempts/:attemptId/submit", requireAuth, writeLimiter, async (req, res) => {
  try {
    const attemptId = idValue(req.params.attemptId, "attemptId")
    const answers = readAnswers(req.body)
    res.json(await submitAttempt(await localUserId(req), attemptId, answers))
  } catch (err) {
    handleError(err, res, req)
  }
})

quizzesRouter.get("/attempts/:attemptId", requireAuth, readLimiter, async (req, res) => {
  try {
    const attemptId = idValue(req.params.attemptId, "attemptId")
    res.json(await getResult(await localUserId(req), attemptId))
  } catch (err) {
    handleError(err, res, req)
  }
})
