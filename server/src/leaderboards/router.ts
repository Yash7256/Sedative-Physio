import { Router, type Request } from "express"

import { requireAuth } from "../auth/middleware/require-auth.js"
import { readAuthUserId } from "../lib/clerk.js"
import { BadRequestError, handleError } from "../lib/errors.js"
import { createLimiter } from "../lib/rate-limit.js"
import { idValue, localUserId } from "../quizzes/router.js"
import { courseBoard, getProfile, globalBoard, quizBoard, saveProfile } from "./service.js"

export const leaderboardsRouter = Router()

const limiter = createLimiter({
  prefix: "leaderboard",
  windowMs: 60 * 1000,
  limit: 60,
  keyGenerator: (req: Request) => `user:${readAuthUserId(req) ?? "anonymous"}`,
})

const DISPLAY_NAME = /^[A-Za-z0-9 _-]{3,24}$/

leaderboardsRouter.get("/", requireAuth, limiter, async (req, res) => {
  try {
    const period = req.query.period ?? "week"
    if (period !== "week" && period !== "all") throw new BadRequestError("period is invalid.")
    res.json(await globalBoard(await localUserId(req), period))
  } catch (err) {
    handleError(err, res, req)
  }
})

leaderboardsRouter.get("/course/:courseId", requireAuth, limiter, async (req, res) => {
  try {
    res.json(await courseBoard(await localUserId(req), idValue(req.params.courseId, "courseId")))
  } catch (err) {
    handleError(err, res, req)
  }
})

leaderboardsRouter.get("/quiz/:quizId", requireAuth, limiter, async (req, res) => {
  try {
    res.json(await quizBoard(await localUserId(req), idValue(req.params.quizId, "quizId")))
  } catch (err) {
    handleError(err, res, req)
  }
})

leaderboardsRouter.get("/profile", requireAuth, limiter, async (req, res) => {
  try {
    res.json(await getProfile(await localUserId(req)))
  } catch (err) {
    handleError(err, res, req)
  }
})

leaderboardsRouter.put("/profile", requireAuth, limiter, async (req, res) => {
  try {
    const body = (req.body ?? {}) as { displayName?: unknown; isVisible?: unknown }
    const displayName = typeof body.displayName === "string" ? body.displayName.trim() : ""
    if (!DISPLAY_NAME.test(displayName)) {
      throw new BadRequestError("Display name must be 3 to 24 letters, numbers, spaces, _ or -.")
    }
    if (typeof body.isVisible !== "boolean") throw new BadRequestError("isVisible is invalid.")
    res.json(await saveProfile(await localUserId(req), displayName, body.isVisible))
  } catch (err) {
    handleError(err, res, req)
  }
})
