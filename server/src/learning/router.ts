import { Router, type RequestHandler } from "express"

import { requireAuth } from "../auth/middleware/require-auth.js"
import { resolveLocalUserId } from "../auth/services/me.js"
import { isCacheAdmin } from "../cache/router.js"
import { readAuthUserId } from "../lib/clerk.js"
import { ForbiddenError, handleError, UnauthorizedError } from "../lib/errors.js"
import { createLimiter } from "../lib/rate-limit.js"
import {
  assertLessonAccess,
  createLessonAsset,
  getCourseProgress,
  getLessonAssetDownload,
  getLessonProgress,
  getMyBatchAttendance,
  upsertLessonProgress,
} from "./service.js"

export const learningRouter = Router()

const progressLimiter = createLimiter({
  prefix: "learning-progress",
  windowMs: 60 * 1000,
  limit: 120,
  failClosed: true,
})

function param(req: import("express").Request, name: string): string {
  const value = req.params[name]
  return (Array.isArray(value) ? value[0] : value) ?? ""
}

async function optionalLocalUserId(req: import("express").Request): Promise<string | null> {
  const clerkUserId = readAuthUserId(req)
  if (!clerkUserId) return null
  return resolveLocalUserId(clerkUserId)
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

// Lesson access probe (preview lessons work signed-out)
learningRouter.get("/lessons/:lessonId/access", progressLimiter, async (req, res) => {
  try {
    await assertLessonAccess(await optionalLocalUserId(req), param(req, "lessonId"))
    res.status(200).json({ allowed: true })
  } catch (err) {
    handleError(err, res, req)
  }
})

learningRouter.put("/lessons/:lessonId/progress", progressLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    const body = (req.body ?? {}) as { progressPercent?: unknown; lastPositionSeconds?: unknown; markComplete?: unknown }
    const row = await upsertLessonProgress(localUserIdOf(req), param(req, "lessonId"), {
      progressPercent: typeof body.progressPercent === "number" ? body.progressPercent : undefined,
      lastPositionSeconds: typeof body.lastPositionSeconds === "number" ? body.lastPositionSeconds : undefined,
      markComplete: body.markComplete === true,
    })
    res.status(200).json(row)
  } catch (err) {
    handleError(err, res, req)
  }
})

learningRouter.get("/lessons/:lessonId/progress", progressLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    const row = await getLessonProgress(localUserIdOf(req), param(req, "lessonId"))
    res.status(200).json(row)
  } catch (err) {
    handleError(err, res, req)
  }
})

learningRouter.get("/courses/:courseId/progress", progressLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    res.status(200).json(await getCourseProgress(localUserIdOf(req), param(req, "courseId")))
  } catch (err) {
    handleError(err, res, req)
  }
})

// Asset metadata creation is an operator action (server-side admin allowlist).
learningRouter.post("/assets", progressLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    if (!isCacheAdmin(readAuthUserId(req))) {
      throw new ForbiddenError("Asset management requires an administrator.")
    }
    const body = (req.body ?? {}) as {
      lessonId?: unknown; type?: unknown; storageKey?: unknown; fileName?: unknown; mimeType?: unknown; sizeBytes?: unknown; visibility?: unknown
    }
    const asset = await createLessonAsset(typeof body.lessonId === "string" ? body.lessonId : "", {
      type: typeof body.type === "string" ? body.type : "",
      storageKey: typeof body.storageKey === "string" ? body.storageKey : "",
      fileName: typeof body.fileName === "string" ? body.fileName : null,
      mimeType: typeof body.mimeType === "string" ? body.mimeType : null,
      sizeBytes: typeof body.sizeBytes === "number" ? body.sizeBytes : null,
      visibility: typeof body.visibility === "string" ? body.visibility : undefined,
    })
    res.status(201).json(asset)
  } catch (err) {
    handleError(err, res, req)
  }
})

learningRouter.get("/assets/:assetId/download", progressLimiter, async (req, res) => {
  try {
    const download = await getLessonAssetDownload(param(req, "assetId"), await optionalLocalUserId(req))
    res.status(200).json(download)
  } catch (err) {
    handleError(err, res, req)
  }
})

learningRouter.get("/batches/:batchId/attendance/me", progressLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    res.status(200).json(await getMyBatchAttendance(localUserIdOf(req), param(req, "batchId")))
  } catch (err) {
    handleError(err, res, req)
  }
})
