import { Router, type RequestHandler } from "express"

import { requireAuth } from "../auth/middleware/require-auth.js"
import { resolveLocalUserId } from "../auth/services/me.js"
import { isCacheAdmin } from "../cache/router.js"
import { readAuthUserId } from "../lib/clerk.js"
import { handleError, UnauthorizedError } from "../lib/errors.js"
import { createLimiter } from "../lib/rate-limit.js"
import {
  createPaidBatchOrder,
  getMyBatchEnrollments,
  getPublicBatch,
  listBatchSessionsForUser,
  listBatchesForCourse,
  listPublicBatches,
  recordAttendance,
  registerForIncludedBatch,
} from "./service.js"

export const batchesRouter = Router()

const batchesLimiter = createLimiter({
  prefix: "batches",
  windowMs: 60 * 1000,
  limit: 120,
  failClosed: true,
})

async function requireLocalUserId(req: import("express").Request): Promise<string> {
  const clerkUserId = readAuthUserId(req)
  if (!clerkUserId) throw new UnauthorizedError("Please sign in to continue")
  const localUserId = await resolveLocalUserId(clerkUserId)
  if (!localUserId) throw new UnauthorizedError("Please sign in to continue")
  return localUserId
}

const withLocalUser: RequestHandler = (req, _res, next) => {
  void requireLocalUserId(req)
    .then((id) => {
      ;(req as import("express").Request & { localUserId?: string }).localUserId = id
      next()
    })
    .catch(next)
}

function localUserIdOf(req: import("express").Request): string {
  return (req as import("express").Request & { localUserId?: string }).localUserId ?? ""
}

// Public reads
batchesRouter.get("/", batchesLimiter, async (_req, res) => {
  try {
    res.status(200).json(await listPublicBatches())
  } catch (err) {
    handleError(err, res, _req)
  }
})

batchesRouter.get("/mine", batchesLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    res.status(200).json(await getMyBatchEnrollments(localUserIdOf(req)))
  } catch (err) {
    handleError(err, res, req)
  }
})

batchesRouter.get("/course/:courseId", batchesLimiter, async (req, res) => {
  try {
    const courseId = Array.isArray(req.params.courseId) ? req.params.courseId[0] : req.params.courseId
    res.status(200).json(await listBatchesForCourse(courseId ?? ""))
  } catch (err) {
    handleError(err, res, req)
  }
})

batchesRouter.get("/:id", batchesLimiter, async (req, res) => {
  try {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id
    const batch = id ? await getPublicBatch(id) : null
    if (!batch) {
      res.status(404).json({ error: "Batch not found" })
      return
    }
    res.status(200).json(batch)
  } catch (err) {
    handleError(err, res, req)
  }
})

// Included registration (recorded-course entitlement + explicit offer)
batchesRouter.post("/:id/register-included", batchesLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id
    const enrollment = await registerForIncludedBatch(localUserIdOf(req), id ?? "")
    res.status(201).json(enrollment)
  } catch (err) {
    handleError(err, res, req)
  }
})

// Paid batch checkout (fulfilment happens through the payments state machine)
batchesRouter.post("/:id/checkout", batchesLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id
    const result = await createPaidBatchOrder(localUserIdOf(req), id ?? "", {})
    res.status(201).json(result)
  } catch (err) {
    handleError(err, res, req)
  }
})

// Enrolled-student session list (meeting references only reach enrollees)
batchesRouter.get("/:id/sessions", batchesLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id
    res.status(200).json(await listBatchSessionsForUser(id ?? "", localUserIdOf(req)))
  } catch (err) {
    handleError(err, res, req)
  }
})

// Attendance recording: assigned instructors act through the service's
// tutor check when a Clerk→Tutor link exists; until then the server-side
// admin allowlist is the operative path (see service docs).
batchesRouter.post("/sessions/:sessionId/attendance", batchesLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    const sessionId = Array.isArray(req.params.sessionId) ? req.params.sessionId[0] : req.params.sessionId
    const body = (req.body ?? {}) as {
      studentUserId?: unknown
      status?: unknown
      joinedAt?: unknown
      leftAt?: unknown
      attendanceMinutes?: unknown
    }
    const row = await recordAttendance({
      liveSessionId: sessionId ?? "",
      studentUserId: typeof body.studentUserId === "string" ? body.studentUserId : "",
      actor: { tutorId: null, isAdmin: isCacheAdmin(readAuthUserId(req)) },
      status: typeof body.status === "string" ? body.status : undefined,
      joinedAt: typeof body.joinedAt === "string" ? new Date(body.joinedAt) : null,
      leftAt: typeof body.leftAt === "string" ? new Date(body.leftAt) : null,
      attendanceMinutes: typeof body.attendanceMinutes === "number" ? body.attendanceMinutes : null,
    })
    res.status(201).json(row)
  } catch (err) {
    handleError(err, res, req)
  }
})
