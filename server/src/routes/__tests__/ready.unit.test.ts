import express from "express"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { withServer } from "../../test/harness.js"

const mocks = vi.hoisted(() => ({ databaseReady: true, redisReady: true }))
vi.mock("../../lib/redis.js", () => ({
  getRedisClient: () => ({ get: () => mocks.redisReady ? Promise.resolve(null) : Promise.reject(new Error("redis down")) }),
}))
vi.mock("../../lib/prisma.js", () => ({
  prisma: { $queryRaw: () => mocks.databaseReady ? Promise.resolve([{ ok: 1 }]) : Promise.reject(new Error("db down")) },
}))

import { healthRouter, readinessReport } from "../health.js"

const complete: Record<string, string> = {
  DATABASE_URL: "postgres://db.internal/private",
  CLERK_SECRET_KEY: "secret-value",
  CLERK_WEBHOOK_SECRET: "webhook-secret-value",
  CLERK_PUBLISHABLE_KEY: "pk_test_ZXhhbXBsZSQ",
  UPSTASH_REDIS_REST_URL: "https://redis.internal/private",
  UPSTASH_REDIS_REST_TOKEN: "redis-token",
}
const originals = new Map<string, string | undefined>()

function app() {
  const instance = express()
  instance.use("/api/health", healthRouter)
  return instance
}

beforeEach(() => {
  mocks.databaseReady = true
  mocks.redisReady = true
  for (const key of Object.keys(complete)) {
    originals.set(key, process.env[key])
    process.env[key] = complete[key]!
  }
})

afterEach(() => {
  for (const [key, value] of originals) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  originals.clear()
})

describe("health and readiness", () => {
  it("keeps the liveness response shape stable", async () => {
    await withServer(app(), async (base) => {
      const res = await fetch(`${base}/api/health`)
      expect(res.status).toBe(200)
      const body = (await res.json()) as Record<string, unknown>
      expect(Object.keys(body)).toEqual(["status", "uptime"])
      expect(body.status).toBe("ok")
      expect(typeof body.uptime).toBe("number")
    })
  })

  it("reports configured database, Clerk, webhook and Redis readiness", async () => {
    await withServer(app(), async (base) => {
      const res = await fetch(`${base}/api/health/ready`)
      expect(res.status).toBe(200)
      const body = await res.text()
      expect(JSON.parse(body)).toEqual({
        status: "ready",
        checks: { database: true, clerk: true, clerkWebhook: true, redis: true },
      })
      for (const value of Object.values(complete)) expect(body).not.toContain(value)
      expect(body).not.toMatch(/UPSTASH|CLERK|DATABASE_URL/)
    })
  })

  it("returns unavailable when a required setting is missing", async () => {
    delete process.env.CLERK_WEBHOOK_SECRET
    const report = await readinessReport()
    expect(report.checks.clerkWebhook).toBe(false)
    expect(report.status).toBe("unavailable")
  })

  it("reports an unreachable database as unavailable", async () => {
    mocks.databaseReady = false
    const report = await readinessReport()
    expect(report.checks.database).toBe(false)
    expect(report.status).toBe("unavailable")
  })

  it("reports an unreachable Redis dependency as unavailable", async () => {
    mocks.redisReady = false
    const report = await readinessReport()
    expect(report.checks.redis).toBe(false)
    expect(report.status).toBe("unavailable")
  })
})
