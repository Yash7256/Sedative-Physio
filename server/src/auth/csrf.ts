import type { RequestHandler } from "express"

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"])
const SERVER_TO_SERVER_WEBHOOK_PATHS = new Set(["/api/auth/webhooks/clerk"])

/**
 * Validate the browser origin on state-changing requests that carry Clerk's
 * session cookie. Bearer-only API clients and provider webhooks do not use
 * ambient browser credentials and are intentionally outside this check.
 */
export function createCookieOriginGuard(allowedOrigins: readonly string[]): RequestHandler {
  const allowed = new Set(allowedOrigins)

  return (req, res, next) => {
    if (SAFE_METHODS.has(req.method.toUpperCase())) {
      next()
      return
    }

    const path = req.path.replace(/\/+$/, "") || "/"
    if (SERVER_TO_SERVER_WEBHOOK_PATHS.has(path)) {
      next()
      return
    }

    if (typeof req.cookies?.__session !== "string") {
      next()
      return
    }

    const origin = req.get("origin")
    if (!origin || !allowed.has(origin)) {
      res.status(403).json({ error: "Forbidden" })
      return
    }

    next()
  }
}
