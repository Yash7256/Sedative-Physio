import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * Database integration tests for the auth layer: real provisioning, adoption,
 * tombstone and webhook-ledger behaviour against a real PostgreSQL database
 * (an ephemeral embedded PGlite instance started by the Vitest global setup
 * in `src/test/pglite-global-setup.ts`; every migration is applied, and
 * `DATABASE_URL` is pointed at it). Clerk is mocked only at the provider
 * boundary (`getUser`), exactly as in production the identity arrives from
 * Clerk's Backend API — everything downstream of that call is real.
 *
 * These tests never touch a production database: the embedded instance is
 * created fresh per run and discarded afterwards.
 */

const clerkUsers = new Map<string, Record<string, unknown>>()
const clerkGetUser = vi.fn(async (id: string) => {
  const user = clerkUsers.get(id)
  if (!user) throw Object.assign(new Error("not found"), { status: 404 })
  return user
})

vi.mock("../../lib/clerk.js", () => ({
  getClerkClient: () => ({ users: { getUser: (...a: unknown[]) => clerkGetUser(...(a as [never])) } }),
}))

const { prisma } = await import("../../lib/prisma.js")
const { ensureAuthProfile } = await import("../services/provision.js")
const { anonymiseProfile, syncProfileFromClerk } = await import("../services/profile-sync.js")
const { claimWebhookEvent, markWebhookEventProcessed } = await import("../services/webhook-events.js")
const { getUserOrders } = await import("../../payments/service.js")

function clerkUser(id: string, email: string, firstName = "Ada", lastName = "Lovelace") {
  return {
    id,
    object: "user",
    firstName,
    lastName,
    primaryEmailAddressId: "idn_email_1",
    emailAddresses: [
      { id: "idn_email_1", emailAddress: email, verification: { status: "verified" } },
    ],
    publicMetadata: {},
    updatedAt: new Date(),
  }
}

async function truncateAuthTables() {
  await prisma.$executeRaw`
    TRUNCATE TABLE "Enrollment", "Order", "AuthAuditLog", "ClerkWebhookEvent", "User" CASCADE
  `
}

beforeEach(async () => {
  vi.clearAllMocks()
  clerkUsers.clear()
  await truncateAuthTables()
})

describe("first-login provisioning (real DB)", () => {
  it("A: creates exactly one profile mapped to the Clerk identity", async () => {
    clerkUsers.set("user_a", clerkUser("user_a", "ada@example.com"))

    const profile = await ensureAuthProfile("user_a")

    expect(profile).toMatchObject({ clerkUserId: "user_a", email: "ada@example.com", emailVerified: true })
    const rows = await prisma.user.findMany({ where: { clerkUserId: "user_a" } })
    expect(rows).toHaveLength(1)
    expect(rows[0]?.id).toBe(profile?.userId)
  })

  it("B: repeated provisioning returns the same row and preserves local edits", async () => {
    clerkUsers.set("user_a", clerkUser("user_a", "ada@example.com"))
    const first = await ensureAuthProfile("user_a")
    await prisma.user.update({ where: { id: first!.userId }, data: { collegeName: "King's College" } })

    const again = await ensureAuthProfile("user_a")
    const third = await ensureAuthProfile("user_a")

    expect(again?.userId).toBe(first!.userId)
    expect(third?.userId).toBe(first!.userId)
    expect(again?.collegeName).toBe("King's College")
    expect(await prisma.user.count()).toBe(1)
  })

  it("C: concurrent first-login requests converge on exactly one row", async () => {
    clerkUsers.set("user_a", clerkUser("user_a", "ada@example.com"))

    const profiles = await Promise.all(Array.from({ length: 8 }, () => ensureAuthProfile("user_a")))

    const ids = new Set(profiles.map((p) => p?.userId))
    expect([...ids]).toHaveLength(1)
    expect(profiles.every((p) => p !== null)).toBe(true)
    expect(await prisma.user.count({ where: { clerkUserId: "user_a" } })).toBe(1)
  })
})

describe("legacy adoption (real DB)", () => {
  it("D: adopts the unlinked row and keeps its orders/enrollments attached", async () => {
    const legacy = await prisma.user.create({
      data: {
        email: "ada@example.com",
        emailVerifiedAt: new Date(),
        fullName: "Ada (pre-Clerk)",
        collegeName: "King's College",
      },
    })
    const order = await prisma.order.create({
      data: { userId: legacy.id, razorpayOrderId: "order_legacy_1", courseIds: [], amount: 49900, currency: "INR", status: "PAID" },
    })
    clerkUsers.set("user_a", clerkUser("user_a", "ada@example.com"))

    const profile = await ensureAuthProfile("user_a")

    expect(profile?.userId).toBe(legacy.id)
    const orders = await getUserOrders(legacy.id)
    expect(orders.map((o) => o.id)).toEqual([order.id])
    const row = await prisma.user.findUniqueOrThrow({ where: { id: legacy.id } })
    expect(row.clerkUserId).toBe("user_a")
    expect(row.collegeName).toBe("King's College")
  })

  it("D2: two Clerk identities racing for one legacy row — exactly one claim wins", async () => {
    await prisma.user.create({
      data: { email: "shared@example.com", emailVerifiedAt: new Date(), fullName: "Legacy" },
    })
    clerkUsers.set("user_a", clerkUser("user_a", "shared@example.com", "A", "One"))
    clerkUsers.set("user_b", clerkUser("user_b", "shared@example.com", "B", "Two"))

    const [a, b] = await Promise.all([ensureAuthProfile("user_a"), ensureAuthProfile("user_b")])

    const legacy = await prisma.user.findFirstOrThrow({ where: { email: "shared@example.com" } })
    expect([a?.userId, b?.userId]).toContain(legacy.id)
    expect(a?.userId === legacy.id).not.toBe(b?.userId === legacy.id)
    // The loser gets its own fresh row, not a silent overwrite of the winner's link.
    const loser = a?.userId === legacy.id ? b : a
    expect(loser?.userId).not.toBe(legacy.id)
    expect(await prisma.user.count()).toBe(2)
  })

  it("D3: a tombstoned row is never revived or adopted", async () => {
    clerkUsers.set("user_a", clerkUser("user_a", "ada@example.com"))
    const created = await ensureAuthProfile("user_a")
    await anonymiseProfile("user_a")

    const fresh = await ensureAuthProfile("user_a")

    expect(fresh?.userId).not.toBe(created!.userId)
    const tombstone = await prisma.user.findUniqueOrThrow({ where: { id: created!.userId } })
    expect(tombstone.deletedAt).not.toBeNull()
    expect(tombstone.clerkUserId).toBeNull()
    expect(tombstone.email).toBeNull()
  })
})

describe("deleted users (real DB)", () => {
  it("E: anonymisation keeps historical orders but detaches identity and PII", async () => {
    clerkUsers.set("user_a", clerkUser("user_a", "ada@example.com"))
    const created = await ensureAuthProfile("user_a")
    const order = await prisma.order.create({
      data: { userId: created!.userId, razorpayOrderId: "order_deleted_1", courseIds: [], amount: 100, currency: "INR", status: "PAID" },
    })

    await anonymiseProfile("user_a")

    const row = await prisma.user.findUniqueOrThrow({ where: { id: created!.userId } })
    expect(row).toMatchObject({ clerkUserId: null, email: null, fullName: null, collegeName: null })
    expect(row.deletedAt).not.toBeNull()
    const kept = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
    expect(kept.userId).toBe(created!.userId)
  })
})

describe("cross-user isolation (real DB)", () => {
  it("F: each identity resolves only to its own profile and orders", async () => {
    clerkUsers.set("user_a", clerkUser("user_a", "ada@example.com", "Ada", "A"))
    clerkUsers.set("user_b", clerkUser("user_b", "ben@example.com", "Ben", "B"))
    const a = await ensureAuthProfile("user_a")
    const b = await ensureAuthProfile("user_b")
    await prisma.order.create({ data: { userId: a!.userId, razorpayOrderId: "order_cross_1", courseIds: [], amount: 1, currency: "INR", status: "PAID" } })

    expect((await getUserOrders(a!.userId)).length).toBe(1)
    expect(await getUserOrders(b!.userId)).toEqual([])

    // A stale webhook payload for A must not touch B's row.
    await syncProfileFromClerk(
      {
        id: "user_a",
        first_name: "Mallory",
        last_name: "Changed",
        primary_email_address_id: "idm_x",
        email_addresses: [{ id: "idm_x", email_address: "mallory@example.com", verification: { status: "verified" } }],
        public_metadata: {},
        updated_at: Date.now() + 60_000,
      },
      { allowCreate: false },
    )
    const bRow = await prisma.user.findUniqueOrThrow({ where: { id: b!.userId } })
    expect(bRow.email).toBe("ben@example.com")
  })
})

describe("constraints (real DB)", () => {
  it("G: duplicate clerkUserId and duplicate email are rejected by the database", async () => {
    await prisma.user.create({ data: { clerkUserId: "user_a", email: "ada@example.com" } })

    await expect(
      prisma.user.create({ data: { clerkUserId: "user_a", email: "other@example.com" } }),
    ).rejects.toMatchObject({ code: "P2002" })
    await expect(
      prisma.user.create({ data: { clerkUserId: "user_b", email: "ada@example.com" } }),
    ).rejects.toMatchObject({ code: "P2002" })
  })
})

describe("webhook ledger concurrency (real DB)", () => {
  it("exactly one of many concurrent duplicate deliveries claims the event", async () => {
    const claims = await Promise.all(
      Array.from({ length: 8 }, () => claimWebhookEvent("msg_race", "user.updated")),
    )

    expect(claims.filter((c) => c.state === "claimed")).toHaveLength(1)
    expect(claims.filter((c) => c.state === "duplicate")).toHaveLength(7)
    expect(await prisma.clerkWebhookEvent.count({ where: { svixId: "msg_race" } })).toBe(1)

    await markWebhookEventProcessed("msg_race")
    await expect(claimWebhookEvent("msg_race", "user.updated")).resolves.toEqual({
      state: "duplicate",
      status: "processed",
    })
  })
})
