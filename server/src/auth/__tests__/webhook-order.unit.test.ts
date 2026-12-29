import { beforeEach, describe, expect, it, vi } from "vitest"

const syncProfileFromClerk = vi.fn()
const anonymiseProfile = vi.fn()
const ensureAuthProfile = vi.fn()
const readClerkUser = vi.fn()
const recordAuditEventSafely = vi.fn()

vi.mock("../services/audit.js", () => ({
  recordAuditEventSafely: (...args: unknown[]) => recordAuditEventSafely(...args),
}))
const classifyClerkEvent = vi.fn()
const verifyClerkEvent = vi.fn()

vi.mock("../services/profile-sync.js", () => ({
  syncProfileFromClerk: (...args: unknown[]) => syncProfileFromClerk(...args),
  anonymiseProfile: (...args: unknown[]) => anonymiseProfile(...args),
}))

vi.mock("../services/provision.js", () => ({
  ensureAuthProfile: (...args: unknown[]) => ensureAuthProfile(...args),
  readClerkUser: (...args: unknown[]) => readClerkUser(...args),
}))

vi.mock("../services/webhook-verify.js", () => ({
  classifyClerkEvent: (...args: unknown[]) => classifyClerkEvent(...args),
  verifyClerkEvent: (...args: unknown[]) => verifyClerkEvent(...args),
}))

const { clerkWebhookRouter } = await import("../webhook.js")

import express from "express"
import { withServer } from "../../test/harness.js"

function app() {
  const app = express()
  app.use(express.json({ verify: (req, _res, buf) => {
    ;(req as unknown as { rawBody: string }).rawBody = buf.toString("utf8")
  } }))
  app.use("/webhook", clerkWebhookRouter)
  return app
}

beforeEach(() => {
  vi.clearAllMocks()
  verifyClerkEvent.mockImplementation((body) => JSON.parse(body))
})

describe("webhook dispatch order (ORDER)", () => {
  it("user.updated for an unknown user is a no-op", async () => {
    classifyClerkEvent.mockReturnValue({
      kind: "upsert",
      eventType: "user.updated",
      data: { id: "user_x", email_addresses: [] },
    })
    syncProfileFromClerk.mockResolvedValue({ action: "noop" })

    const res = await withServer(app(), (baseUrl) =>
      fetch(`${baseUrl}/webhook`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "user.updated", data: { id: "user_x" } }),
      }),
    )

    expect(res.status).toBe(200)
    expect(syncProfileFromClerk).toHaveBeenCalledWith(expect.anything(), { allowCreate: false })
    expect(ensureAuthProfile).not.toHaveBeenCalled()
  })

  it("user.created for an unknown user creates only via a fresh Clerk read", async () => {
    classifyClerkEvent.mockReturnValue({
      kind: "upsert",
      eventType: "user.created",
      data: { id: "user_new", email_addresses: [] },
    })
    syncProfileFromClerk.mockResolvedValue({ action: "noop" })
    ensureAuthProfile.mockResolvedValue({ userId: "local_new" })

    const res = await withServer(app(), (baseUrl) =>
      fetch(`${baseUrl}/webhook`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "user.created", data: { id: "user_new" } }),
      }),
    )

    expect(res.status).toBe(200)
    expect(ensureAuthProfile).toHaveBeenCalledWith("user_new")
  })

  it("user.created for a user Clerk 404s returns 200 and creates nothing", async () => {
    classifyClerkEvent.mockReturnValue({
      kind: "upsert",
      eventType: "user.created",
      data: { id: "user_gone", email_addresses: [] },
    })
    syncProfileFromClerk.mockResolvedValue({ action: "noop" })
    ensureAuthProfile.mockResolvedValue(null)

    const res = await withServer(app(), (baseUrl) =>
      fetch(`${baseUrl}/webhook`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "user.created", data: { id: "user_gone" } }),
      }),
    )

    expect(res.status).toBe(200)
    expect(syncProfileFromClerk).toHaveBeenCalledWith(expect.anything(), { allowCreate: false })
    expect(ensureAuthProfile).toHaveBeenCalledWith("user_gone")
  })

  it("re-reads Clerk authoritatively when an event arrives out of order", async () => {
    const fresh = { id: "user_x", email_addresses: [] }
    classifyClerkEvent.mockReturnValue({
      kind: "upsert",
      eventType: "user.updated",
      data: { id: "user_x", email_addresses: [] },
    })
    syncProfileFromClerk
      .mockResolvedValueOnce({ action: "stale" })
      .mockResolvedValueOnce({ action: "synced", userId: "local_x" })
    readClerkUser.mockResolvedValue(fresh)

    const res = await withServer(app(), (baseUrl) =>
      fetch(`${baseUrl}/webhook`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "user.updated", data: { id: "user_x" } }),
      }),
    )

    expect(res.status).toBe(200)
    expect(readClerkUser).toHaveBeenCalledWith("user_x")
    expect(syncProfileFromClerk).toHaveBeenLastCalledWith(fresh, { allowCreate: false, authoritative: true })
    expect(ensureAuthProfile).not.toHaveBeenCalled()
  })

  it("audits a verification failure without leaking the payload", async () => {
    verifyClerkEvent.mockImplementation(() => {
      throw new Error("signature mismatch")
    })

    const res = await withServer(app(), (baseUrl) =>
      fetch(`${baseUrl}/webhook`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "user.updated", data: { id: "user_x" } }),
      }),
    )

    expect(res.status).toBe(500)
    expect(recordAuditEventSafely).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: null,
        event: "webhook_verification_failed",
        metadata: expect.objectContaining({ errorName: "Error" }),
      }),
    )
    expect(syncProfileFromClerk).not.toHaveBeenCalled()
  })
})
