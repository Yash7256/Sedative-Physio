import express from "express"
import { beforeEach, describe, expect, it } from "vitest"

import { leaderboardsRouter } from "../../leaderboards/router.js"
import { errorHandler } from "../../lib/errors.js"
import { prisma } from "../../lib/prisma.js"
import { asUser, fakeAuth, withServer } from "../../test/harness.js"
import { quizzesRouter } from "../router.js"

let courseId = ""
let quizId = ""
let userId = ""

function app(clerkUserId = "user_quiz") {
  const a = express()
  a.use(express.json())
  fakeAuth(a, asUser(clerkUserId))
  a.use("/api", quizzesRouter)
  a.use("/api/leaderboards", leaderboardsRouter)
  a.use(errorHandler)
  return a
}

async function call(base: string, path: string, method = "GET", body?: unknown) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, body: (await res.json()) as any }
}

function correctAnswers(questions: any[]) {
  return questions.map((q) => ({ questionId: q.id, optionIds: [q.options[0].id] }))
}

beforeEach(async () => {
  await prisma.quizAttempt.deleteMany()
  await prisma.quiz.deleteMany()
  await prisma.leaderboardScore.deleteMany()
  await prisma.leaderboardProfile.deleteMany()
  await prisma.courseEnrollment.deleteMany()
  await prisma.course.deleteMany({ where: { slug: "quiz-course" } })
  await prisma.user.deleteMany({ where: { clerkUserId: "user_quiz" } })

  const user = await prisma.user.create({ data: { clerkUserId: "user_quiz" } })
  const course = await prisma.course.create({ data: { title: "C", slug: "quiz-course", isPublished: true } })
  await prisma.courseEnrollment.create({ data: { userId: user.id, courseId: course.id } })
  const quiz = await prisma.quiz.create({
    data: {
      courseId: course.id,
      title: "Q",
      isPublished: true,
      questions: {
        create: {
          type: "SINGLE_CHOICE",
          text: "x",
          order: 1,
          points: 2,
          options: { create: [{ text: "yes", isCorrect: true, order: 1 }, { text: "no", order: 2 }] },
        },
      },
    },
  })
  userId = user.id
  courseId = course.id
  quizId = quiz.id
})

describe("public quiz", () => {
  it("is open without enrollment and stays off the global board", async () => {
    await prisma.course.update({ where: { id: courseId }, data: { slug: "public-quiz", isPublished: false } })
    await prisma.courseEnrollment.deleteMany()
    await withServer(app(), async (base) => {
      expect((await call(base, "/api/public-quiz")).body.quizId).toBe(quizId)
      const start = await call(base, `/api/quizzes/${quizId}/attempts`, "POST")
      const result = await call(base, `/api/attempts/${start.body.attemptId}/submit`, "POST", {
        answers: correctAnswers(start.body.questions),
      })
      expect(result.body.score).toBe(2)
      await call(base, "/api/leaderboards/profile", "PUT", { displayName: "Guest", isVisible: true })
      const board = await call(base, `/api/leaderboards/quiz/${quizId}`)
      expect(board.body.items).toEqual([expect.objectContaining({ displayName: "Guest", points: 2 })])
      expect(await prisma.leaderboardScore.count()).toBe(0)
    })
    // Free the reserved slug so other tests start clean.
    await prisma.quizAttempt.deleteMany()
    await prisma.quiz.deleteMany()
    await prisma.course.deleteMany({ where: { id: courseId } })
  })
})

describe("quiz flow", () => {
  it("does not send answer keys and counts two parallel submits once", async () => {
    await withServer(app(), async (base) => {
      const start = await call(base, `/api/quizzes/${quizId}/attempts`, "POST")
      expect(start.status).toBe(200)
      expect(JSON.stringify(start.body)).not.toContain("isCorrect")

      const url = `/api/attempts/${start.body.attemptId}/submit`
      const answers = { answers: correctAnswers(start.body.questions) }
      const results = await Promise.all([call(base, url, "POST", answers), call(base, url, "POST", answers)])
      expect(results.map((r) => r.status)).toEqual([200, 200])

      const score = await prisma.leaderboardScore.findFirstOrThrow({ where: { scopeKey: "all", userId } })
      expect(score.points).toBe(2)
    })
  })

  it("keeps one open attempt and ignores retakes on the board", async () => {
    await withServer(app(), async (base) => {
      const path = `/api/quizzes/${quizId}/attempts`
      const [a, b] = await Promise.all([call(base, path, "POST"), call(base, path, "POST")])
      expect(a.body.attemptId).toBe(b.body.attemptId)
      await call(base, `/api/attempts/${a.body.attemptId}/submit`, "POST", { answers: [] })

      const retake = await call(base, path, "POST")
      await call(base, `/api/attempts/${retake.body.attemptId}/submit`, "POST", {
        answers: correctAnswers(retake.body.questions),
      })
      const score = await prisma.leaderboardScore.findFirstOrThrow({ where: { scopeKey: "all", userId } })
      expect(score.points).toBe(0)
    })
  })

  it("scores a late submit as 0", async () => {
    await withServer(app(), async (base) => {
      const start = await call(base, `/api/quizzes/${quizId}/attempts`, "POST")
      await prisma.quizAttempt.update({
        where: { id: start.body.attemptId },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      })
      const result = await call(base, `/api/attempts/${start.body.attemptId}/submit`, "POST", {
        answers: correctAnswers(start.body.questions),
      })
      expect(result.body.score).toBe(0)
    })
  })

  it("blocks a revoked enrollment", async () => {
    await prisma.courseEnrollment.updateMany({ where: { userId }, data: { status: "REVOKED" } })
    await withServer(app(), async (base) => {
      expect((await call(base, `/api/quizzes?courseId=${courseId}`)).status).toBe(403)
      expect((await call(base, `/api/quizzes/${quizId}/attempts`, "POST")).status).toBe(403)
    })
  })

  it("shows a student on the board only after opt-in", async () => {
    await withServer(app(), async (base) => {
      const start = await call(base, `/api/quizzes/${quizId}/attempts`, "POST")
      await call(base, `/api/attempts/${start.body.attemptId}/submit`, "POST", {
        answers: correctAnswers(start.body.questions),
      })
      const hidden = await call(base, `/api/leaderboards/course/${courseId}`)
      expect(hidden.body.items).toHaveLength(0)
      expect(hidden.body.me.rank).toBe(1)

      await call(base, "/api/leaderboards/profile", "PUT", { displayName: "Tester", isVisible: true })
      for (const path of [`/course/${courseId}`, `/quiz/${quizId}`, "?period=all", "?period=week"]) {
        const board = await call(base, `/api/leaderboards${path}`)
        expect(board.body.items).toEqual([expect.objectContaining({ displayName: "Tester", points: 2, rank: 1 })])
      }
    })
  })
})
