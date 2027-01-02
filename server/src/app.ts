import express from "express"
import cors from "cors"
import helmet from "helmet"
import cookieParser from "cookie-parser"
import { clerkMiddleware } from "@clerk/express"

import { analyticsRouter } from "./analytics/router.js"
import { authRouter } from "./auth/router.js"
import { contactRouter } from "./contact/router.js"
import { catalogRouter } from "./catalog/router.js"
import { imagesRouter } from "./images/router.js"
import { leaderboardsRouter } from "./leaderboards/router.js"
import { paymentsRouter } from "./payments/router.js"
import { quizzesRouter } from "./quizzes/router.js"
import { healthRouter } from "./routes/health.js"
import {
  assertProductionConfig,
  getAllowedOrigins,
  getAuthorizedParties,
  getClerkIssuer,
  getClerkPublishableKey,
} from "./auth/config.js"
import { createCookieOriginGuard } from "./auth/csrf.js"
import { noStore } from "./lib/cache.js"
import { errorHandler } from "./lib/errors.js"
import { timingAllowOrigin } from "./lib/timing.js"

/**
 * Allowed browser origins for CORS, normalized in auth/config so CORS,
 * Timing-Allow-Origin and production validation cannot drift apart.
 * `credentials: true` is still required: Clerk's session cookies are HttpOnly
 * and must be sent cross-origin for `getToken()` and SSR session checks to
 * work.
 */
const ALLOWED_ORIGINS = getAllowedOrigins()

export function createApp() {
  assertProductionConfig()
  const app = express()
  const clerkPublishableKey = getClerkPublishableKey()

  // Our cacheControl middleware owns the ETag header for cacheable GETs;
  // disable Express's built-in ETag generation so they can't collide.
  app.set("etag", false)

  // On Vercel every request crosses one proxy hop, so without this req.ip is
  // the shared proxy address and all visitors collide in one rate-limit bucket.
  // Trust exactly one hop rather than true: with true a client could send its
  // own X-Forwarded-For and spoof its way past the limiters.
  app.set("trust proxy", 1)

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        "img-src": ["'self'", "data:", "https://res.cloudinary.com"],
      },
    },
  }))
  app.use(
    cors({
      origin: ALLOWED_ORIGINS,
      credentials: true,
    }),
  )
  // Explicit cap (body-parser's 100kb default, stated): every API payload
  // here is small JSON, and the bound must not silently grow with a library.
  app.use(express.json({ limit: "100kb", verify: (req, _res, buf) => {
    ;(req as unknown as { rawBody: string }).rawBody = buf.toString("utf8")
  } }))
  app.use(cookieParser())
  app.use(createCookieOriginGuard(ALLOWED_ORIGINS))

  // Caching is denied by default and granted per route. Mounted before every
  // router so a response is uncacheable unless something explicitly opts in —
  // see lib/cache.ts. The routes that opt in (images)
  // set their own Cache-Control, which replaces this value.
  app.use(noStore())
  app.use(timingAllowOrigin(ALLOWED_ORIGINS))

  // Health is mounted before Clerk on purpose: if the Clerk keys are missing or
  // wrong, every authenticated route breaks, and a health check that fails for
  // the same reason tells you nothing about whether the app is otherwise up.
  app.use("/api/health", healthRouter)

  // Anonymous, allowlisted product telemetry. It stays ahead of Clerk and
  // never reads the session cookie.
  app.use("/api/analytics", analyticsRouter)

  // Clerk verifies the session token (header or `__session` cookie) and attaches
  // the result to `req.auth` on every request. It does not reject anonymous
  // callers — that distinction is drawn later, by `requireAuth` for protected
  // routes and by `req.auth?.userId` checks for optional-auth routes.
  // A revoked Clerk session stops receiving refreshed tokens, but an already
  // issued session JWT can remain valid until its configured expiry. Immediate
  // revocation would require a Clerk session-state lookup on authenticated
  // requests, so this boundary relies on Clerk's short-lived session tokens.
  // Bind `iss` to the Frontend API encoded in the configured publishable key.
  app.use(clerkMiddleware({
    authorizedParties: getAuthorizedParties(),
    issuer: getClerkIssuer(clerkPublishableKey),
    publishableKey: clerkPublishableKey,
  }))

  app.use("/api/auth", authRouter)
  app.use("/api/contact", contactRouter)
  app.use("/api", catalogRouter)
  app.use("/api/payments", paymentsRouter)
  app.use("/api/images", imagesRouter)
  app.use("/api/leaderboards", leaderboardsRouter)
  app.use("/api", quizzesRouter)

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found" })
  })

  app.use(errorHandler)

  return app
}
