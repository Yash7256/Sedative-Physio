import { beforeEach, describe, expect, it, vi } from "vitest"

import { withServer } from "../test/harness.js"

const mocks = vi.hoisted(() => ({ clerkCalls: vi.fn() }))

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
  getClerkIssuer: () => undefined,
  assertProductionConfig: () => undefined,
}))

let createApp: (typeof import("../app.js"))["createApp"]

beforeEach(async () => {
  vi.resetModules()
  mocks.clerkCalls.mockClear()
  createApp = (await import("../app.js")).createApp
})

describe("application route boundaries", () => {
  it("serves liveness without invoking Clerk", async () => {
    await withServer(createApp(), async (base) => {
      const res = await fetch(`${base}/api/health`)
      expect(res.status).toBe(200)
      expect(mocks.clerkCalls).not.toHaveBeenCalled()
    })
  })

  it("keeps unknown API routes uncached and invokes Clerk middleware", async () => {
    await withServer(createApp(), async (base) => {
      const res = await fetch(`${base}/api/not-a-route`)
      expect(res.status).toBe(404)
      expect(res.headers.get("cache-control")).toContain("no-store")
      expect(await res.json()).toEqual({ error: "Not found" })
      expect(mocks.clerkCalls).toHaveBeenCalledOnce()
    })
  })
})
