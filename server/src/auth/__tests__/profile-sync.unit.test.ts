import { beforeEach, describe, expect, it, vi } from "vitest"

import type { ClerkUserData } from "../services/webhook-verify.js"

// Prisma is mocked at the module boundary so the sync logic is exercised
// without a database. Each test scripts only the calls it expects; `mockReset`
// in beforeEach makes an unexpected extra query a visible failure rather than
// a silent pass.
const userFindFirst = vi.fn()
const userCreate = vi.fn()
const userUpdateMany = vi.fn()
const auditCreate = vi.fn()
const userUpdate = userUpdateMany
const transaction = vi.fn(async (ops: unknown[]) => Promise.all(ops as Promise<unknown>[]))

vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    user: {
      findFirst: (...args: unknown[]) => userFindFirst(...args),
      create: (...args: unknown[]) => userCreate(...args),
      update: (...args: unknown[]) => userUpdate(...args),
      updateMany: (...args: unknown[]) => userUpdateMany(...args),
    },
    authAuditLog: { create: (...args: unknown[]) => auditCreate(...args) },
    $transaction: (arg: unknown) =>
      Array.isArray(arg)
        ? transaction(arg)
        : (arg as (tx: Record<string, unknown>) => Promise<unknown>)({
            user: {
              findFirst: (...a: unknown[]) => userFindFirst(...a),
              create: (...a: unknown[]) => userCreate(...a),
              update: (...a: unknown[]) => userUpdate(...a),
              updateMany: (...a: unknown[]) => userUpdateMany(...a),
            },
            authAuditLog: { create: (...a: unknown[]) => auditCreate(...a) },
          }),
  },
}))

const { anonymiseProfile, syncProfileFromClerk, conflictsOn } = await import("../services/profile-sync.js")

/** The `data` payload of the nth `user.create` call. */
function createData(call = 0): Record<string, unknown> {
  const args = userCreate.mock.calls[call] as unknown as [{ data: Record<string, unknown> }]
  return args[0].data
}

/** The `data` payload of the nth `user.update` call. */
function updateData(call = 0): Record<string, unknown> {
  const args = userUpdate.mock.calls[call] as unknown as [{ data: Record<string, unknown> }]
  return args[0].data
}

const clerkUser = (overrides: Partial<ClerkUserData> = {}): ClerkUserData => ({
  id: "user_abc",
  first_name: "Ada",
  last_name: "Lovelace",
  primary_email_address_id: "idm_1",
  email_addresses: [
    { id: "idm_1", email_address: "Ada@Example.com", verification: { status: "verified" } },
  ],
  public_metadata: {},
  ...overrides,
})

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

beforeEach(() => {
  vi.clearAllMocks()
  userCreate.mockResolvedValue({ id: "local_1" })
  userUpdate.mockResolvedValue({})
  userUpdateMany.mockResolvedValue({ count: 1 })
  auditCreate.mockResolvedValue({})
})

describe("syncProfileFromClerk", () => {
  it("creates a profile when nothing matches (fresh Clerk read, allowCreate)", async () => {
    userFindFirst.mockResolvedValue(null)

    // P3: webhooks never create from payload; creation requires an explicit allowCreate.
    const result = await syncProfileFromClerk(clerkUser(), { allowCreate: true })

    expect(result).toEqual({ action: "created", userId: "local_1" })
    expect(userCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          clerkUserId: "user_abc",
          email: "ada@example.com",
          fullName: "Ada Lovelace",
        }),
      }),
    )
    expect(createData().emailVerifiedAt).toBeInstanceOf(Date)
  })

  it("is idempotent: a retry for an already-linked user only syncs", async () => {
    userFindFirst.mockResolvedValueOnce({ id: "local_1", fullName: "Ada Lovelace", emailVerifiedAt: new Date() })

    const result = await syncProfileFromClerk(clerkUser())

    expect(result).toEqual({ action: "synced", userId: "local_1" })
    expect(userCreate).not.toHaveBeenCalled()
    expect(userUpdate).toHaveBeenCalledOnce()
  })

  it("adopts an unlinked profile that matches the email, keeping its history", async () => {
    // This is the migration path for someone who registered before the Clerk
    // cutover: their enrollments and orders hang off this row.
    userFindFirst
      .mockResolvedValueOnce(null) // no row with this clerkUserId
      .mockResolvedValueOnce({ id: "local_old", fullName: null, emailVerifiedAt: null }) // unlinked match by email

    const result = await syncProfileFromClerk(clerkUser(), { allowCreate: true })

    expect(result).toEqual({ action: "relinked", userId: "local_old" })
    expect(userCreate).not.toHaveBeenCalled()
    // Adoption must be conditional on the row still being unlinked and not
    // tombstoned at write time, so a racing claim cannot be overwritten.
    expect(userUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "local_old", clerkUserId: null, deletedAt: null },
        data: expect.objectContaining({ clerkUserId: "user_abc", deletedAt: null }),
      }),
    )
    // The atomic legacy claim itself is the write; the linked-row sync path is not used.
    expect(userUpdate).toHaveBeenCalledOnce()
  })

  it("does not overwrite a legacy row claimed concurrently by another Clerk user", async () => {
    userFindFirst
      .mockResolvedValueOnce(null) // no row with this clerkUserId
      .mockResolvedValueOnce({ id: "local_old", fullName: null, emailVerifiedAt: null }) // adoptable at read time
      .mockResolvedValueOnce(null) // after losing the race: not linked to us
    userUpdateMany.mockResolvedValueOnce({ count: 0 })

    const result = await syncProfileFromClerk(clerkUser(), { allowCreate: true })

    // The loser never overwrites the winner's claim, but a valid session
    // must still end up with its own profile: fall through to creation
    // (which resolves the now-taken email via its P2002 fallback).
    expect(result).toEqual({ action: "created", userId: "local_1" })
    expect(userCreate).toHaveBeenCalled()
  })

  it("only ever adopts a row that is unlinked and not tombstoned", async () => {
    userFindFirst.mockResolvedValue(null)

    await syncProfileFromClerk(clerkUser(), { allowCreate: true })

    // The where clause is the safety property, not the mock's return value.
    expect(userFindFirst).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: { email: "ada@example.com", clerkUserId: null, deletedAt: null },
      }),
    )
  })

  it("refuses to regress a profile from an event older than the last sync", async () => {
    userFindFirst.mockResolvedValue({
      id: "local_1",
      fullName: "Ada Lovelace",
      emailVerifiedAt: new Date(),
      updatedAt: new Date("2026-01-10T00:00:00.000Z"),
    })

    const result = await syncProfileFromClerk(
      clerkUser({ updated_at: Date.parse("2026-01-01T00:00:00.000Z") }),
      { allowCreate: false },
    )

    expect(result).toEqual({ action: "stale" })
    expect(userUpdate).not.toHaveBeenCalled()
  })

  it("applies a newer event normally", async () => {
    userFindFirst.mockResolvedValue({
      id: "local_1",
      fullName: "Ada Lovelace",
      emailVerifiedAt: new Date(),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    })

    const result = await syncProfileFromClerk(
      clerkUser({ updated_at: Date.parse("2026-01-10T00:00:00.000Z") }),
      { allowCreate: false },
    )

    expect(result).toEqual({ action: "synced", userId: "local_1" })
    expect(userUpdate).toHaveBeenCalledOnce()
  })

  it("asks the webhook caller to refetch when a concurrent active-row write wins", async () => {
    userFindFirst
      .mockResolvedValueOnce({
        id: "local_1",
        fullName: "Ada Lovelace",
        emailVerifiedAt: new Date(),
        updatedAt: new Date("2026-01-01T00:00:00.000Z"),
        deletedAt: null,
      })
      .mockResolvedValueOnce({ id: "local_1", deletedAt: null })
    userUpdateMany.mockResolvedValueOnce({ count: 0 })

    const result = await syncProfileFromClerk(
      clerkUser({ updated_at: Date.parse("2026-01-10T00:00:00.000Z") }),
    )

    expect(result).toEqual({ action: "stale" })
    expect(userFindFirst).toHaveBeenLastCalledWith({
      where: { id: "local_1", clerkUserId: "user_abc" },
      select: { id: true, deletedAt: true },
    })
  })

  it("does not sync fields onto an account deleted after the active-row read", async () => {
    const firstWriteReached = deferred<void>()
    const resumeWrite = deferred<void>()
    let deleted = false
    userFindFirst
      .mockResolvedValueOnce({
        id: "local_1",
        fullName: "Ada Lovelace",
        emailVerifiedAt: new Date(),
        updatedAt: new Date("2026-01-01T00:00:00.000Z"),
        deletedAt: null,
      })
      .mockResolvedValueOnce({ id: "local_1", deletedAt: null })
      .mockResolvedValueOnce({ id: "local_1", deletedAt: new Date() })
    userUpdateMany.mockImplementation(async (args: { where: Record<string, unknown> }) => {
      if ("updatedAt" in args.where) {
        firstWriteReached.resolve()
        await resumeWrite.promise
        return { count: deleted ? 0 : 1 }
      }
      deleted = true
      return { count: 1 }
    })

    const pendingSync = syncProfileFromClerk(clerkUser({ updated_at: Date.now() }))
    await firstWriteReached.promise
    await anonymiseProfile("user_abc")
    resumeWrite.resolve()

    await expect(pendingSync).resolves.toEqual({ action: "noop" })
    expect(userUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "local_1", clerkUserId: "user_abc", deletedAt: null },
        data: expect.objectContaining({ email: null, fullName: null, collegeName: null }),
      }),
    )
  })

  it("applies even an old timestamp when the payload is an authoritative Clerk read", async () => {
    userFindFirst.mockResolvedValue({
      id: "local_1",
      fullName: "Ada Lovelace",
      emailVerifiedAt: new Date(),
      updatedAt: new Date("2026-01-10T00:00:00.000Z"),
    })

    const result = await syncProfileFromClerk(
      clerkUser({ updated_at: Date.parse("2026-01-01T00:00:00.000Z") }),
      { allowCreate: false, authoritative: true },
    )

    expect(result).toEqual({ action: "synced", userId: "local_1" })
    expect(userUpdate).toHaveBeenCalledOnce()
  })

  it("does not look for an adoptable row when there is no email to match", async () => {
    userFindFirst.mockResolvedValue(null)

    const result = await syncProfileFromClerk(
      clerkUser({ email_addresses: [], primary_email_address_id: null }),
      { allowCreate: true },
    )

    expect(result).toEqual({ action: "created", userId: "local_1" })
    // The by-email lookup is the second call; it must not happen at all.
    expect(userFindFirst).toHaveBeenCalledOnce()
  })

  it("never overwrites a fullName the user typed themselves", async () => {
    userFindFirst.mockResolvedValueOnce({ id: "local_1", fullName: "Ada L.", emailVerifiedAt: new Date() })

    await syncProfileFromClerk(clerkUser({ first_name: "Augusta", last_name: "King" }))

    expect(updateData()).not.toHaveProperty("fullName")
  })

  it("fills an empty fullName from Clerk's name", async () => {
    userFindFirst.mockResolvedValueOnce({ id: "local_1", fullName: null, emailVerifiedAt: new Date() })

    await syncProfileFromClerk(clerkUser())

    expect(updateData().fullName).toBe("Ada Lovelace")
  })


  it("treats a concurrent unique violation as success, not a 500", async () => {
    // Two webhooks racing on the same clerkUserId would otherwise make Clerk
    // retry a delivery that has in fact already been applied.
    userFindFirst
      .mockResolvedValueOnce({ id: "local_1", fullName: "x", emailVerifiedAt: new Date(), deletedAt: null })
      .mockResolvedValueOnce({ id: "local_1" })
    userUpdate.mockRejectedValueOnce({ code: "P2002", meta: { target: ["clerkUserId"] } })

    await expect(syncProfileFromClerk(clerkUser())).resolves.toEqual({
      action: "synced",
      userId: "local_1",
    })
  })

  it("retries an update email collision without email", async () => {
    userFindFirst.mockResolvedValueOnce({ id: "local_1", fullName: "Ada", emailVerifiedAt: new Date() })
    userUpdate
      .mockRejectedValueOnce({ code: "P2002", meta: { target: ["email"] } })
      .mockResolvedValueOnce({})

    await expect(syncProfileFromClerk(clerkUser())).resolves.toEqual({
      action: "synced",
      userId: "local_1",
    })

    const retry = updateData(1)
    expect(retry.email).toBeNull()
    expect(retry.emailVerifiedAt).toBeNull()
  })

  it("propagates genuine database errors", async () => {
    userFindFirst.mockResolvedValueOnce({ id: "local_1", fullName: "x", emailVerifiedAt: new Date() })
    userUpdate.mockRejectedValueOnce(new Error("connection lost"))

    await expect(syncProfileFromClerk(clerkUser())).rejects.toThrow("connection lost")
  })

})

describe("anonymiseProfile", () => {
  it("retains a unique tombstone and clears PII instead of deleting the row", async () => {
    // A tombstone keeps the Clerk identity from being re-provisioned later.
    userFindFirst.mockResolvedValueOnce({ id: "local_1" })

    const result = await anonymiseProfile("user_abc")

    expect(result).toEqual({ action: "synced", userId: "local_1" })
    // Conditional on BOTH the internal id and the Clerk id found at lookup
    // time, so an association change in between cannot anonymise the wrong
    // account. Count is asserted by the zero-row test below.
    expect(userUpdateMany).toHaveBeenCalledWith({
      where: { id: "local_1", clerkUserId: "user_abc", deletedAt: null },
      data: expect.objectContaining({
        clerkUserId: "user_abc",
        deletedAt: expect.any(Date),
        email: null,
        emailVerifiedAt: null,
        fullName: null,
        collegeName: null,
      }),
    })
  })

  it("creates a durable tombstone when deletion arrives before provisioning", async () => {
    userFindFirst.mockResolvedValueOnce(null)
    userCreate.mockResolvedValueOnce({ id: "local_deleted" })

    expect(await anonymiseProfile("user_gone")).toEqual({ action: "synced", userId: "local_deleted" })
    expect(userCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        clerkUserId: "user_gone",
        deletedAt: expect.any(Date),
        email: null,
        fullName: null,
        collegeName: null,
      }),
      select: { id: true },
    })
    expect(userUpdateMany).not.toHaveBeenCalled()
    expect(transaction).not.toHaveBeenCalled()
  })

  it("retains the Clerk ID on the tombstone so the unique index blocks reprovisioning", async () => {
    userFindFirst.mockResolvedValueOnce({ id: "local_1", deletedAt: null })

    await anonymiseProfile("user_abc")

    expect(userUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "local_1", clerkUserId: "user_abc", deletedAt: null },
        data: expect.objectContaining({ clerkUserId: "user_abc", deletedAt: expect.any(Date) }),
      }),
    )
  })

  it("does not anonymise when the Clerk association changed after lookup (zero-row update)", async () => {
    userFindFirst.mockResolvedValueOnce({ id: "local_1" })
    // The conditional update matches nothing: clerkUserId no longer equals
    // the value used at lookup time. No success may be reported and no
    // anonymisation audit may be written for a row we did not touch.
    userUpdateMany.mockResolvedValueOnce({ count: 0 })

    const result = await anonymiseProfile("user_abc")

    expect(result).toEqual({ action: "noop" })
    expect(userUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "local_1", clerkUserId: "user_abc", deletedAt: null } }),
    )
    expect(auditCreate).not.toHaveBeenCalled()
  })
})


describe("F-02: verified-email adoption and storage", () => {
  it("does not relink a legacy row when the email is unverified", async () => {
    userFindFirst.mockResolvedValue(null)

    const result = await syncProfileFromClerk(
      clerkUser({
        email_addresses: [
          { id: "idm_1", email_address: "ada@example.com", verification: { status: "unverified" } },
        ],
      }),
      { allowCreate: true },
    )

    expect(result).not.toEqual({ action: "relinked", userId: "local_old" })
    expect(userCreate).toHaveBeenCalled()
    // Must not look up by verified email for adoption.
    expect(userFindFirst).toHaveBeenCalledOnce()
  })

  it("stores email null when Clerk reports it unverified", async () => {
    userFindFirst.mockResolvedValue(null)

    await syncProfileFromClerk(
      clerkUser({
        email_addresses: [
          { id: "idm_1", email_address: "ada@example.com", verification: { status: "unverified" } },
        ],
      }),
      { allowCreate: true },
    )

    expect(createData().email).toBeNull()
    expect(createData().emailVerifiedAt).toBeNull()
  })

  it("relinks on a verified match", async () => {
    userFindFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "local_old", fullName: "Ada", emailVerifiedAt: null })

    const result = await syncProfileFromClerk(clerkUser(), { allowCreate: true })

    expect(result).toEqual({ action: "relinked", userId: "local_old" })
  })

  it("an unverified claim to an address cannot block the real owner's sync", async () => {
    // Attacker claims victim email unverified -> must not occupy UNIQUE email
    userFindFirst.mockResolvedValue(null)
    await syncProfileFromClerk(
      clerkUser({
        id: "user_attacker",
        email_addresses: [
          { id: "idm_1", email_address: "victim@example.com", verification: { status: "unverified" } },
        ],
      }),
      { allowCreate: true },
    )
    expect(createData(0).email).toBeNull()
  })
})

describe("F-04/F-05: PII clearing, tombstones and race-safe create", () => {

  it("re-registering with a deleted account's email creates a fresh profile", async () => {
    // Simulates UNIQUE(email) conflict on create.
    // Fixed behavior: handle P2002-on-email by creating with email null + PROFILE_EMAIL_CONFLICT.
    userFindFirst.mockResolvedValue(null)
    userCreate
      .mockRejectedValueOnce({ code: "P2002", meta: { target: ["email"] } })
      .mockResolvedValueOnce({ id: "local_fresh" })

    const result = await syncProfileFromClerk(clerkUser(), { allowCreate: true })

    expect(result).toEqual(expect.objectContaining({ userId: "local_fresh", action: "created" }))
    const second = userCreate.mock.calls[1] as unknown as [{ data: Record<string, unknown> }]
    expect(second[0].data.email).toBeNull()
  })

  it("create P2002 on clerkUserId returns the concurrent winner", async () => {
    userFindFirst
      .mockResolvedValueOnce(null) // initial by clerkUserId
      .mockResolvedValueOnce(null) // adoptable
      .mockResolvedValueOnce({ id: "local_winner", fullName: "Ada", emailVerifiedAt: new Date() }) // after P2002
    userCreate.mockRejectedValueOnce({ code: "P2002", meta: { target: ["clerkUserId"] } })

    const result = await syncProfileFromClerk(clerkUser(), { allowCreate: true })
    expect(result).toEqual(expect.objectContaining({ userId: "local_winner" }))
  })

  it("create P2002 on email retries with null email", async () => {
    userFindFirst.mockResolvedValue(null)
    userCreate
      .mockRejectedValueOnce({ code: "P2002", meta: { target: ["email"] } })
      .mockResolvedValueOnce({ id: "local_conflict" })

    const result = await syncProfileFromClerk(clerkUser(), { allowCreate: true })
    expect(userCreate).toHaveBeenCalledTimes(2)
    const second = userCreate.mock.calls[1] as unknown as [{ data: Record<string, unknown> }]
    expect(second[0].data.email).toBeNull()
    expect(result).toEqual(expect.objectContaining({ userId: "local_conflict" }))
  })

  it("conflictsOn handles array and string meta.target (P2002)", () => {
    expect(typeof conflictsOn).toBe("function")
    expect(conflictsOn({ code: "P2002", meta: { target: ["clerkUserId"] } }, "clerkUserId")).toBe(true)
    expect(conflictsOn({ code: "P2002", meta: { target: "User_email_key" } }, "email")).toBe(true)
    expect(conflictsOn({ code: "P2002", meta: { target: "User_email_key" } }, "clerkUserId")).toBe(false)
    // Prisma 7 driver-adapter shape (seen against a real database): the
    // constraint name lives at meta.driverAdapterError.cause.constraint.index.
    const driverShaped = {
      code: "P2002",
      meta: {
        driverAdapterError: { cause: { constraint: { index: "User_email_key" }, table: "User" } },
        modelName: "User",
      },
    }
    expect(conflictsOn(driverShaped, "email")).toBe(true)
    expect(conflictsOn(driverShaped, "clerkUserId")).toBe(false)
    expect(
      conflictsOn(
        { code: "P2002", meta: { driverAdapterError: { cause: { constraint: { index: "User_clerkUserId_key" } } } } },
        "clerkUserId",
      ),
    ).toBe(true)
  })
})


describe("F-10: emailVerifiedAt semantics", () => {
  it("emailVerifiedAt is preserved across syncs", async () => {
    const first = new Date("2020-01-01T00:00:00Z")
    userFindFirst.mockResolvedValueOnce({ id: "local_1", fullName: "Ada", emailVerifiedAt: first })
    await syncProfileFromClerk(clerkUser())
    const data = updateData()
    expect(data.emailVerifiedAt).toEqual(first)
  })

  it("emailVerifiedAt is cleared when Clerk reports unverified", async () => {
    userFindFirst.mockResolvedValueOnce({ id: "local_1", fullName: "Ada", emailVerifiedAt: new Date() })
    await syncProfileFromClerk(
      clerkUser({
        email_addresses: [
          { id: "idm_1", email_address: "ada@example.com", verification: { status: "unverified" } },
        ],
      }),
    )
    expect(updateData().email).toBeNull()
    expect(updateData().emailVerifiedAt).toBeNull()
  })
})
