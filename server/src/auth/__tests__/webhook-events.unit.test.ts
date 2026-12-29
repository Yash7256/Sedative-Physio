import { beforeEach, describe, expect, it, vi } from "vitest"

const create = vi.fn()
const findUnique = vi.fn()
const updateMany = vi.fn()

vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    clerkWebhookEvent: {
      create: (...args: unknown[]) => create(...args),
      findUnique: (...args: unknown[]) => findUnique(...args),
      updateMany: (...args: unknown[]) => updateMany(...args),
    },
  },
}))

const { claimWebhookEvent, markWebhookEventFailed, markWebhookEventProcessed } =
  await import("../services/webhook-events.js")

const P2002 = Object.assign(new Error("unique violation"), { code: "P2002" })

beforeEach(() => {
  vi.clearAllMocks()
})

describe("claimWebhookEvent", () => {
  it("claims a new delivery", async () => {
    create.mockResolvedValue({ id: "evt_1" })

    await expect(claimWebhookEvent("msg_1", "user.updated")).resolves.toEqual({ state: "claimed" })
    expect(create).toHaveBeenCalledWith({
      data: { svixId: "msg_1", eventType: "user.updated", status: "processing" },
    })
  })

  it("does not touch the database without a Svix delivery id", async () => {
    await expect(claimWebhookEvent(null, "user.updated")).resolves.toEqual({ state: "none" })
    expect(create).not.toHaveBeenCalled()
  })

  it("reports an already-processed delivery as a duplicate", async () => {
    create.mockRejectedValue(P2002)
    findUnique.mockResolvedValue({ status: "processed", updatedAt: new Date() })

    await expect(claimWebhookEvent("msg_1", "user.updated")).resolves.toEqual({
      state: "duplicate",
      status: "processed",
    })
    expect(updateMany).not.toHaveBeenCalled()
  })

  it("reports a fresh in-flight delivery as a duplicate without reclaiming it", async () => {
    create.mockRejectedValue(P2002)
    findUnique.mockResolvedValue({ status: "processing", updatedAt: new Date() })

    await expect(claimWebhookEvent("msg_1", "user.updated")).resolves.toEqual({
      state: "duplicate",
      status: "processing",
    })
    expect(updateMany).not.toHaveBeenCalled()
  })

  it("reclaims a processing record abandoned by a crashed handler", async () => {
    create.mockRejectedValue(P2002)
    findUnique.mockResolvedValue({
      status: "processing",
      updatedAt: new Date(Date.now() - 20 * 60 * 1000),
    })
    updateMany.mockResolvedValue({ count: 1 })

    await expect(claimWebhookEvent("msg_1", "user.updated")).resolves.toEqual({ state: "claimed" })
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ svixId: "msg_1", status: "processing" }),
      }),
    )
  })

  it("reclaims a failed delivery for its documented retry", async () => {
    create.mockRejectedValue(P2002)
    findUnique.mockResolvedValue({ status: "failed", updatedAt: new Date() })
    updateMany.mockResolvedValue({ count: 1 })

    await expect(claimWebhookEvent("msg_1", "user.updated")).resolves.toEqual({ state: "claimed" })
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { svixId: "msg_1", status: "failed" },
        data: expect.objectContaining({ status: "processing", errorName: null }),
      }),
    )
  })

  it("reports a duplicate when a concurrent retry wins the reclaim", async () => {
    create.mockRejectedValue(P2002)
    findUnique.mockResolvedValue({ status: "failed", updatedAt: new Date() })
    updateMany.mockResolvedValue({ count: 0 })

    await expect(claimWebhookEvent("msg_1", "user.updated")).resolves.toEqual({
      state: "duplicate",
      status: "failed",
    })
  })
})

describe("markWebhookEventProcessed / markWebhookEventFailed", () => {
  it("records processed with a timestamp and no error", async () => {
    updateMany.mockResolvedValue({ count: 1 })

    await markWebhookEventProcessed("msg_1")

    expect(updateMany).toHaveBeenCalledWith({
      where: { svixId: "msg_1" },
      data: expect.objectContaining({ status: "processed", errorName: null }),
    })
    const data = (updateMany.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data
    expect(data.processedAt).toBeInstanceOf(Date)
  })

  it("records failure with only the error name", async () => {
    updateMany.mockResolvedValue({ count: 1 })

    await markWebhookEventFailed("msg_1", "SomeDatabaseError")

    expect(updateMany).toHaveBeenCalledWith({
      where: { svixId: "msg_1" },
      data: { status: "failed", errorName: "SomeDatabaseError" },
    })
  })

  it("marks are no-ops without a Svix delivery id", async () => {
    await markWebhookEventProcessed(null)
    await markWebhookEventFailed(null, "Boom")
    expect(updateMany).not.toHaveBeenCalled()
  })
})
