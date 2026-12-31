import { beforeEach, describe, expect, it, vi } from "vitest"

import { withServer } from "../test/harness.js"

const mocks = vi.hoisted(() => ({
  clerkCalls: vi.fn(),
}))

vi.doMock("@clerk/express", () => ({
  clerkMiddleware: () => (_req: unknown, _res: unknown, next: () => void) => {
    mocks.clerkCalls()
    next()
  },
}))

vi.doMock("../auth/config.js", () => ({
  getAuthorizedParties: () => [],
  getAllowedOrigins: () => ["http://localhost:5173"],
  getClerkPublishableKey: () => undefined,
  assertProductionConfig: () => undefined,
}))

let createApp: (typeof import("../app.js"))["createApp"]

beforeEach(async () => {
  vi.resetModules()
  mocks.clerkCalls.mockClear()
  const appModule = await import("../app.js")
  createApp = appModule.createApp
})

describe("public catalog fast path", () => {
  it("allows Cloudinary course art in the enforced image policy", async () => {
    await withServer(createApp(), async (base) => {
      const res = await fetch(`${base}/api/courses`)
      const policy = res.headers.get("content-security-policy") ?? ""

      expect(policy).toContain("img-src 'self' data: https://res.cloudinary.com")
    })
  })

  it("still invokes Clerk for admin routes", async () => {
    await withServer(createApp(), async (base) => {
      const purge = await fetch(`${base}/api/cache/purge`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ catalogs: ["courses"] }),
      })
      expect(purge.status).toBe(401)

      expect(mocks.clerkCalls).toHaveBeenCalledTimes(1)
    })
  })

  it("keeps unknown API routes uncached", async () => {
    await withServer(createApp(), async (base) => {
      const res = await fetch(`${base}/api/not-a-route`)
      expect(res.status).toBe(404)
      expect(res.headers.get("cache-control")).toContain("no-store")
      expect(await res.json()).toEqual({ error: "Not found" })
    })
  })
})
