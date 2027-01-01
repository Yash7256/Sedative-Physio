import { beforeEach, describe, expect, it, vi } from "vitest"

/** User profile integration tests against the disposable embedded PostgreSQL harness. */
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

function clerkUser(id: string, email: string, firstName = "Ada", lastName = "Lovelace") {
  return {
    id,
    object: "user",
    firstName,
    lastName,
    primaryEmailAddressId: "idn_email_1",
    emailAddresses: [{ id: "idn_email_1", emailAddress: email, verification: { status: "verified" } }],
    publicMetadata: {},
    updatedAt: new Date(),
  }
}

beforeEach(async () => {
  vi.clearAllMocks()
  clerkUsers.clear()
  await prisma.user.deleteMany()
})

describe("User profile provisioning (real DB)", () => {
  it("creates exactly one profile mapped to the Clerk identity", async () => {
    clerkUsers.set("user_a", clerkUser("user_a", "ada@example.com"))
    const profile = await ensureAuthProfile("user_a")
    expect(profile).toMatchObject({ clerkUserId: "user_a", email: "ada@example.com", emailVerified: true })
    expect(await prisma.user.count({ where: { clerkUserId: "user_a" } })).toBe(1)
  })

  it("repeated provisioning returns the same row and preserves local edits", async () => {
    clerkUsers.set("user_a", clerkUser("user_a", "ada@example.com"))
    const first = await ensureAuthProfile("user_a")
    await prisma.user.update({ where: { id: first!.userId }, data: { collegeName: "King's College" } })
    const again = await ensureAuthProfile("user_a")
    expect(again?.userId).toBe(first!.userId)
    expect(again?.collegeName).toBe("King's College")
    expect(await prisma.user.count()).toBe(1)
  })

  it("concurrent first-login requests converge on one row", async () => {
    clerkUsers.set("user_a", clerkUser("user_a", "ada@example.com"))
    const profiles = await Promise.all(Array.from({ length: 8 }, () => ensureAuthProfile("user_a")))
    expect(new Set(profiles.map((profile) => profile?.userId)).size).toBe(1)
    expect(await prisma.user.count({ where: { clerkUserId: "user_a" } })).toBe(1)
  })

  it("racing Clerk identities cannot overwrite the same unlinked profile", async () => {
    await prisma.user.create({ data: { email: "shared@example.com", emailVerifiedAt: new Date() } })
    clerkUsers.set("user_a", clerkUser("user_a", "shared@example.com", "A", "One"))
    clerkUsers.set("user_b", clerkUser("user_b", "shared@example.com", "B", "Two"))
    const [a, b] = await Promise.all([ensureAuthProfile("user_a"), ensureAuthProfile("user_b")])
    expect(a?.userId).not.toBe(b?.userId)
    expect(await prisma.user.count()).toBe(2)
  })

  it("does not revive a tombstoned Clerk identity", async () => {
    clerkUsers.set("user_a", clerkUser("user_a", "ada@example.com"))
    const created = await ensureAuthProfile("user_a")
    await anonymiseProfile("user_a")
    expect(await ensureAuthProfile("user_a")).toBeNull()
    expect(await prisma.user.findUniqueOrThrow({ where: { id: created!.userId } })).toMatchObject({
      clerkUserId: "user_a",
      deletedAt: expect.any(Date),
      email: null,
    })
  })

  it("keeps deletion tombstones when provisioning races with deletion", async () => {
    clerkUsers.set("user_racing_delete", clerkUser("user_racing_delete", "race@example.com"))
    let releaseCreate!: () => void
    let createEntered!: () => void
    const createGate = new Promise<void>((resolve) => { releaseCreate = resolve })
    const createStarted = new Promise<void>((resolve) => { createEntered = resolve })
    const realCreate = prisma.user.create.bind(prisma.user)
    const createSpy = vi.spyOn(prisma.user, "create").mockImplementation(((args: Parameters<typeof prisma.user.create>[0]) => {
      if (args.data.clerkUserId === "user_racing_delete" && args.data.deletedAt === undefined) {
        createEntered()
        return createGate.then(() => realCreate(args)) as never
      }
      return realCreate(args)
    }) as never)
    try {
      const pending = ensureAuthProfile("user_racing_delete")
      await createStarted
      await anonymiseProfile("user_racing_delete")
      releaseCreate()
      await expect(pending).resolves.toBeNull()
      expect(await prisma.user.count({ where: { clerkUserId: "user_racing_delete", deletedAt: { not: null } } })).toBe(1)
    } finally {
      createSpy.mockRestore()
      releaseCreate()
    }
  })

  it("keeps user identities isolated during Clerk synchronization", async () => {
    clerkUsers.set("user_a", clerkUser("user_a", "ada@example.com"))
    clerkUsers.set("user_b", clerkUser("user_b", "ben@example.com"))
    const a = await ensureAuthProfile("user_a")
    const b = await ensureAuthProfile("user_b")
    await syncProfileFromClerk({
      id: "user_a",
      first_name: "Mallory",
      last_name: "Changed",
      primary_email_address_id: "idm_x",
      email_addresses: [{ id: "idm_x", email_address: "mallory@example.com", verification: { status: "verified" } }],
      public_metadata: {},
      updated_at: Date.now() + 60_000,
    }, { allowCreate: false })
    expect((await prisma.user.findUniqueOrThrow({ where: { id: b!.userId } })).email).toBe("ben@example.com")
    expect((await prisma.user.findUniqueOrThrow({ where: { id: a!.userId } })).email).toBe("mallory@example.com")
  })

  it("enforces unique Clerk ids and emails", async () => {
    await prisma.user.create({ data: { clerkUserId: "user_a", email: "ada@example.com" } })
    await expect(prisma.user.create({ data: { clerkUserId: "user_a", email: "other@example.com" } })).rejects.toMatchObject({ code: "P2002" })
    await expect(prisma.user.create({ data: { clerkUserId: "user_b", email: "ada@example.com" } })).rejects.toMatchObject({ code: "P2002" })
  })
})
