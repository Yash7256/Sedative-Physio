import { Router, type RequestHandler } from "express"

import { requireAuth } from "../auth/middleware/require-auth.js"
import { resolveLocalUserId } from "../auth/services/me.js"
import { isCacheAdmin } from "../cache/router.js"
import { readAuthUserId } from "../lib/clerk.js"
import { ForbiddenError, handleError, UnauthorizedError } from "../lib/errors.js"
import { createLimiter } from "../lib/rate-limit.js"
import {
  createCertificateTemplate,
  getCertificateForUser,
  issueCertificate,
  listMyCertificates,
  revokeCertificate,
  verifyCertificate,
} from "./service.js"

export const certificatesRouter = Router()

const certificatesLimiter = createLimiter({
  prefix: "certificates",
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

function str(body: Record<string, unknown>, key: string): string {
  return typeof body[key] === "string" ? (body[key] as string) : ""
}

// Public verification (minimal fields only — see service)
certificatesRouter.get("/verify/:verificationId", certificatesLimiter, async (req, res) => {
  try {
    res.status(200).json(await verifyCertificate(param(req, "verificationId")))
  } catch (err) {
    handleError(err, res, req)
  }
})

certificatesRouter.get("/mine", certificatesLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    res.status(200).json(await listMyCertificates(localUserIdOf(req)))
  } catch (err) {
    handleError(err, res, req)
  }
})

certificatesRouter.post("/templates", certificatesLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    requireAdmin(req)
    const body = (req.body ?? {}) as Record<string, unknown>
    const template = await createCertificateTemplate({
      name: str(body, "name"),
      designConfiguration: body.designConfiguration,
    })
    res.status(201).json(template)
  } catch (err) {
    handleError(err, res, req)
  }
})

certificatesRouter.post("/", certificatesLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    requireAdmin(req)
    const body = (req.body ?? {}) as Record<string, unknown>
    const cert = await issueCertificate({
      userId: str(body, "userId"),
      courseEnrollmentId: typeof body.courseEnrollmentId === "string" ? body.courseEnrollmentId : null,
      batchEnrollmentId: typeof body.batchEnrollmentId === "string" ? body.batchEnrollmentId : null,
      templateId: str(body, "templateId"),
    })
    res.status(201).json(cert)
  } catch (err) {
    handleError(err, res, req)
  }
})

certificatesRouter.get("/:id", certificatesLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    const cert = await getCertificateForUser(
      param(req, "id"),
      localUserIdOf(req),
      isCacheAdmin(readAuthUserId(req)),
    )
    res.status(200).json(cert)
  } catch (err) {
    handleError(err, res, req)
  }
})

certificatesRouter.post("/:id/revoke", certificatesLimiter, requireAuth, withLocalUser, async (req, res) => {
  try {
    const reason = (req.body as { reason?: unknown } | undefined)?.reason
    const cert = await revokeCertificate(param(req, "id"), {
      isAdmin: isCacheAdmin(readAuthUserId(req)),
      reason: typeof reason === "string" ? reason : null,
    })
    res.status(200).json(cert)
  } catch (err) {
    handleError(err, res, req)
  }
})
