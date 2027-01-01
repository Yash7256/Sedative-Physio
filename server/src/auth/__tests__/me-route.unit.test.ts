import express from "express"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { anonymous, asUser, fakeAuth, withServer, type FakeSession } from "../../test/harness.js"
import { currentRequestContext } from "../context.js"

const getOrCreateAuthProfile = vi.fn()
const updateAuthProfile = vi.fn()

vi.mock("../services/me.js", () => ({
  getOrCreateAuthProfile: (...args: unknown[]) => getOrCreateAuthProfile(...args),
}))

vi.mock("../services/profile-update.js", () => ({
  updateAuthProfile: (...args: unknown[]) => updateAuthProfile(...args),
}))

const { meRouter } = await import("../routes/me.js")

function appFor(session: FakeSession) {
  const app = express()
  app.use(express.json())
  fakeAuth(app, session)
  app.use("/me", meRouter)
  return app
}

beforeEach(() => {
  vi.clearAllMocks()
  getOrCreateAuthProfile.mockResolvedValue({
    userId: "local_1",
    clerkUserId: "user_test",
    email: "test@example.com",
    fullName: "Test User",
    collegeName: null,
  })
  updateAuthProfile.mockResolvedValue({ userId: "local_1" })
})

describe("/api/auth/me", () => {
  it("rejects an anonymous GET with 401", async () => {
    const response = await withServer(appFor(anonymous), (baseUrl) => fetch(`${baseUrl}/me`))
    expect(response.status).toBe(401)
    expect(getOrCreateAuthProfile).not.toHaveBeenCalled()
  })

  it("redacts provider exceptions from responses and logs", async () => {
    const accessToken = "fake-access-token-F4-provider-redaction"
    const secretKey = "sk_test_F4_provider_secret_marker"
    const providerDetail = `Clerk provider failed with ${secretKey}; token=${accessToken}; database=postgres://private`
    const providerError = new Error(providerDetail)
    providerError.name = "ClerkAPIError"
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined)
    getOrCreateAuthProfile.mockRejectedValueOnce(providerError)

    try {
      const response = await withServer(appFor(asUser("user_abc")), (baseUrl) =>
        fetch(`${baseUrl}/me`, {
          headers: { authorization: `Bearer ${accessToken}` },
        }),
      )
      const responseText = await response.text()
      const logs = JSON.stringify(errorLog.mock.calls)

      expect(response.status).toBe(500)
      expect(responseText).toBe('{"error":"Internal server error"}')
      for (const sensitive of [accessToken, secretKey, "postgres://private", providerDetail]) {
        expect(responseText).not.toContain(sensitive)
        expect(logs).not.toContain(sensitive)
      }
      expect(logs).toContain("unhandled_error")
      expect(logs).not.toContain("stack")
    } finally {
      errorLog.mockRestore()
    }
  })

  it("returns the caller's own profile for a signed-in GET", async () => {
    const app = appFor(asUser("user_abc"))
    const response = await withServer(app, (baseUrl) => fetch(`${baseUrl}/me`))
    expect(response.status).toBe(200)
    expect(getOrCreateAuthProfile).toHaveBeenCalledWith("user_abc")
  })

  it("rejects a PATCH with a non-string field", async () => {
    const response = await withServer(appFor(asUser()), (baseUrl) =>
      fetch(`${baseUrl}/me`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ collegeName: 123 }),
      }),
    )
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: "collegeName must be a string" })
    expect(updateAuthProfile).not.toHaveBeenCalled()
  })

  it("forwards only the profile fields a user may edit", async () => {
    const response = await withServer(appFor(asUser("user_abc")), (baseUrl) =>
      fetch(`${baseUrl}/me`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fullName: "New Name", collegeName: "King's College" }),
      }),
    )
    expect(response.status).toBe(200)
    expect(updateAuthProfile).toHaveBeenCalledWith("user_abc", {
      fullName: "New Name",
      collegeName: "King's College",
    })
  })

  it.each(["role", "email", "password", "clerkUserId", "id", "unexpected"])(
    "rejects the unknown PATCH field %s instead of silently dropping it",
    async (field) => {
      const response = await withServer(appFor(asUser("user_abc")), (baseUrl) =>
        fetch(`${baseUrl}/me`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ fullName: "New Name", [field]: "injected" }),
        }),
      )
      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error: `Unknown field: ${field}` })
      expect(updateAuthProfile).not.toHaveBeenCalled()
    },
  )

  it("runs PATCH inside the request context so audit writes see IP and user-agent", async () => {
    const seen: Array<{ ipAddress: string | null; userAgent: string | null }> = []
    updateAuthProfile.mockImplementation(async () => {
      seen.push({ ...currentRequestContext() })
      return { userId: "local_1" }
    })

    const response = await withServer(appFor(asUser("user_abc")), (baseUrl) =>
      fetch(`${baseUrl}/me`, {
        method: "PATCH",
        headers: { "content-type": "application/json", "user-agent": "AuditProbe/1.0" },
        body: JSON.stringify({ fullName: "New Name" }),
      }),
    )

    expect(response.status).toBe(200)
    expect(seen).toHaveLength(1)
    expect(seen[0]?.userAgent).toBe("AuditProbe/1.0")
    expect(seen[0]?.ipAddress).toBeTruthy()
  })

  it("does not leak request context between concurrent PATCHes", async () => {
    const seen: string[] = []
    updateAuthProfile.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
      seen.push(currentRequestContext().userAgent ?? "none")
      return { userId: "local_1" }
    })

    await withServer(appFor(asUser("user_abc")), async (baseUrl) => {
      await Promise.all(
        ["Probe-A", "Probe-B"].map((ua) =>
          fetch(`${baseUrl}/me`, {
            method: "PATCH",
            headers: { "content-type": "application/json", "user-agent": ua },
            body: JSON.stringify({ collegeName: "X" }),
          }),
        ),
      )
    })

    expect(seen.sort()).toEqual(["Probe-A", "Probe-B"])
  })

  it("rejects an anonymous PATCH with 401", async () => {
    const response = await withServer(appFor(anonymous), (baseUrl) =>
      fetch(`${baseUrl}/me`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fullName: "New Name" }),
      }),
    )
    expect(response.status).toBe(401)
  })
})
