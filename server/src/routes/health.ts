import { Router } from "express"

import {
  getClerkPublishableKey,
  isPublishableKeyConfigured,
} from "../auth/config.js"
import { getRedisClient } from "../lib/redis.js"
import { probeStorage } from "../notes/r2.js"

export const healthRouter = Router()

/** Liveness only: it must stay answerable even when a dependency is down. */
healthRouter.get("/", (_req, res) => {
  res.json({ status: "ok", uptime: process.uptime() })
})

export interface ReadinessReport {
  status: "ready" | "unavailable"
  checks: {
    clerk: boolean
    clerkWebhook: boolean
    redis: boolean
    storage: boolean
    payments: boolean
  }
}

const PROBE_TIMEOUT_MS = 1_000

/**
 * A probe that takes too long is a failed dependency. The fallback is always
 * `false`, so a slow or broken store can never make readiness look healthy.
 */
async function bounded<T>(work: Promise<T>, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("readiness probe timed out")), PROBE_TIMEOUT_MS)
      }),
    ])
  } catch {
    return fallback
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * Booleans only: readiness is for an orchestrator to decide whether to route
 * traffic here, not a place to publish connection strings or error messages.
 */
export async function readinessReport(env: NodeJS.ProcessEnv = process.env): Promise<ReadinessReport> {
  const [redis, storage, payments] = await Promise.all([
    bounded(
      Promise.resolve().then(async () => {
        if (!env.UPSTASH_REDIS_REST_URL || !env.UPSTASH_REDIS_REST_TOKEN) return false
        await getRedisClient(env, "readiness").get("__readiness__")
        return true
      }),
      false,
    ),
    bounded(probeStorage(), false),
    // Payments configuration presence (the payments module itself was
    // removed with the database layer; readiness only reports whether the
    // gateway env vars are configured).
    Promise.resolve(Boolean(env.RAZORPAY_KEY_ID?.trim() && env.RAZORPAY_KEY_SECRET?.trim())),
  ])

  const checks = {
    clerk: Boolean(env.CLERK_SECRET_KEY?.trim()) && isPublishableKeyConfigured(getClerkPublishableKey(env)),
    clerkWebhook: Boolean(env.CLERK_WEBHOOK_SECRET?.trim()),
    redis,
    storage,
    payments,
  }
  return {
    status: Object.values(checks).every(Boolean) ? "ready" : "unavailable",
    checks,
  }
}

healthRouter.get("/ready", async (_req, res) => {
  const report = await readinessReport()
  res.status(report.status === "ready" ? 200 : 503).json(report)
})
