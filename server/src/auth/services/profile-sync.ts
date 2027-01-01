import { prisma } from "../../lib/prisma.js"
import { currentRequestContext } from "../context.js"
import { AUDIT_EVENT, type AuditEvent } from "../constants.js"
import { recordAuditEventSafely } from "./audit.js"
import { readFallbackName, readPrimaryEmail } from "./webhook-verify.js"
import type { ClerkUserData } from "./webhook-verify.js"

/**
 * Keeps the local `User` row in step with Clerk. Clerk owns identity; this owns
 * the domain profile, and Clerk is the upstream source for it.
 *
 * All entry points are idempotent. Clerk retries webhooks and can deliver them
 * out of order, so "already synced" must be a success, not an error — an
 * endpoint that 500s on a duplicate gets retried forever.
 */

export type SyncOutcome =
  | { action: "created"; userId: string }
  | { action: "relinked"; userId: string }
  | { action: "synced"; userId: string }
  | { action: "noop" }
  /**
   * The event predates the last applied sync. The caller must re-read the
   * user from Clerk (the authoritative source) rather than apply this stale
   * payload, so an out-of-order delivery cannot regress profile state.
   */
  | { action: "stale" }

type ExistingProfile = {
  id: string
  fullName: string | null
  emailVerifiedAt: Date | null
  updatedAt: Date | null
  deletedAt?: Date | null
}

type SyncOptions = {
  allowCreate?: boolean
  /** Payload came from a fresh Clerk read; apply it even if its event-time looks old. */
  authoritative?: boolean
}

/**
 * Creates or updates the profile for a Clerk user.
 *
 * - Linked row: sync from Clerk.
 * - Unlinked/absent row: webhooks never create from payload (`allowCreate: false`);
 *   only a fresh Clerk API read may create (`allowCreate: true`).
 * - Adoption: only a Clerk-verified email may relink an unlinked, non-tombstoned row.
 * - Email stored locally is verified-only to prevent unverified squatting.
 */
export async function syncProfileFromClerk(
  user: ClerkUserData,
  options: SyncOptions = {},
): Promise<SyncOutcome> {
  const existing = await prisma.user.findFirst({
    where: { clerkUserId: user.id },
    select: { id: true, fullName: true, emailVerifiedAt: true, updatedAt: true, deletedAt: true },
  })

  if (existing) {
    // A tombstone retains its Clerk ID as a durable lifecycle marker. Never
    // let a webhook or delayed just-in-time provisioning read revive it.
    if (existing.deletedAt) return { action: "noop" }
    if (!options.authoritative && isStaleEvent(user.updated_at, existing.updatedAt)) {
      return { action: "stale" }
    }
    return applyClerkFields(existing, user)
  }

  if (!options.allowCreate) {
    return { action: "noop" }
  }

  const { email, verified } = readPrimaryEmail(user)
  const safeEmail = verified ? email : null
  const candidate = safeEmail ? await findAdoptableRow(safeEmail) : null

  if (candidate) {
    try {
      // Conditional on the row still being unlinked: an unconditional update
      // would let two racing Clerk identities overwrite each other's claim
      // instead of one of them conflicting.
      const { count } = await prisma.user.updateMany({
        where: { id: candidate.id, clerkUserId: null, deletedAt: null },
        data: {
          clerkUserId: user.id,
          deletedAt: null,
          email: safeEmail,
          emailVerifiedAt: candidate.emailVerifiedAt ?? new Date(),
          ...(candidate.fullName === null && readFallbackName(user) !== null
            ? { fullName: readFallbackName(user) }
            : {}),
        },
      })
      if (count === 0) {
        // Another identity claimed the row first (or a concurrent sync for
        // *this* identity did). If the winner is us, sync onto it; otherwise
        // fall through to creating this user's own fresh profile — a valid
        // Clerk session must never be left profile-less because it lost an
        // adoption race. `createProfile` handles the now-taken email via its
        // P2002 fallback (fresh row with `email = null`).
        const winner = await prisma.user.findFirst({
          where: { clerkUserId: user.id },
          select: { id: true, fullName: true, emailVerifiedAt: true, updatedAt: true, deletedAt: true },
        })
        if (winner) return applyClerkFields(winner, user)
        return createProfile(user)
      }
    } catch (err) {
      if (conflictsOn(err, "clerkUserId")) {
        const winner = await prisma.user.findFirst({
          where: { clerkUserId: user.id },
          select: { id: true, fullName: true, emailVerifiedAt: true, updatedAt: true, deletedAt: true },
        })
        return winner ? applyClerkFields(winner, user) : { action: "noop" }
      }
      if (conflictsOn(err, "email")) {
        return createProfile(user, { forceNullEmail: true })
      }
      throw err
    }

    await recordProfileEvent(candidate.id, AUDIT_EVENT.PROFILE_RELINKED, {
      clerkUserId: user.id,
      verified: true,
    })
    return { action: "relinked", userId: candidate.id }
  }

  return createProfile(user)
}

async function createProfile(
  user: ClerkUserData,
  options: { forceNullEmail?: boolean } = {},
): Promise<SyncOutcome> {
  const { email, verified } = readPrimaryEmail(user)
  const safeEmail = options.forceNullEmail ? null : verified ? email : null
  const emailVerifiedAt = !options.forceNullEmail && verified ? new Date() : null

  try {
    const created = await prisma.user.create({
      data: {
        clerkUserId: user.id,
        email: safeEmail,
        emailVerifiedAt,
        fullName: readFallbackName(user),
      },
      select: { id: true },
    })

    if (options.forceNullEmail) {
      await recordProfileEvent(created.id, AUDIT_EVENT.PROFILE_EMAIL_CONFLICT, {
        clerkUserId: user.id,
      })
    }
    await recordProfileEvent(created.id, AUDIT_EVENT.PROFILE_CREATED, {
      clerkUserId: user.id,
    })
    return { action: "created", userId: created.id }
  } catch (err) {
    if (conflictsOn(err, "clerkUserId")) {
      const winner = await prisma.user.findFirst({
        where: { clerkUserId: user.id },
        select: { id: true, fullName: true, emailVerifiedAt: true, updatedAt: true, deletedAt: true },
      })
      return winner ? applyClerkFields(winner, user) : { action: "noop" }
    }
    if (conflictsOn(err, "email") && !options.forceNullEmail) {
      return createProfile(user, { forceNullEmail: true })
    }
    throw err
  }
}

/**
 * Detaches a profile from a deleted Clerk user instead of deleting the row.
 *
 * `"Order".userId` is `ON DELETE RESTRICT`, so a hard delete would fail outright
 * once an order exists; `"Enrollment".userId` is `ON DELETE CASCADE`, so where
 * there are no orders it would succeed and quietly discard enrolments. Neither
 * outcome is acceptable for a record of what someone paid for.
 *
 * PII is cleared and the email freed for reuse. The Clerk ID remains attached
 * to the tombstone so PostgreSQL's unique index permanently arbitrates
 * provisioning-versus-deletion races, including across server processes.
 */
export async function anonymiseProfile(clerkUserId: string): Promise<SyncOutcome> {
  const user = await prisma.user.findFirst({
    where: { clerkUserId },
    select: { id: true, deletedAt: true },
  })

  if (!user) {
    // A delete event can beat first provisioning. Persist a minimal tombstone
    // so a Clerk read that was already in flight cannot create the identity
    // after this handler returns. The unique Clerk index arbitrates the race.
    try {
      const tombstone = await prisma.user.create({
        data: {
          clerkUserId,
          deletedAt: new Date(),
          email: null,
          emailVerifiedAt: null,
          fullName: null,
          collegeName: null,
        },
        select: { id: true },
      })
      return { action: "synced", userId: tombstone.id }
    } catch (err) {
      if (!conflictsOn(err, "clerkUserId")) throw err
      // A provisioner won the unique-index race. Continue below and anonymise
      // that exact row before reporting deletion as complete.
      const winner = await prisma.user.findFirst({
        where: { clerkUserId },
        select: { id: true, deletedAt: true },
      })
      if (!winner) throw err
      if (winner.deletedAt) return { action: "noop" }
      return anonymiseExistingProfile(clerkUserId, winner.id)
    }
  }

  if (user.deletedAt) return { action: "noop" }
  return anonymiseExistingProfile(clerkUserId, user.id)
}

async function anonymiseExistingProfile(clerkUserId: string, userId: string): Promise<SyncOutcome> {
  // Only the PII rewrite needs to be atomic. A separate audit write means a
  // logging outage cannot undo a deletion the user was told had succeeded.
  // The update is conditional on BOTH the internal id and the clerkUserId
  // found at lookup time, and only while active: if the association changed in between (relink,
  // reprovision), updateMany matches zero rows and nothing is anonymised —
  // anonymising by internal id alone could erase a different account.
  const { count } = await prisma.$transaction(async (tx) =>
    tx.user.updateMany({
      where: { id: userId, clerkUserId, deletedAt: null },
      data: {
        // Keep this ID as a tombstone key. The database unique constraint then
        // prevents any later provisioning request from recreating the mapping.
        clerkUserId,
        deletedAt: new Date(),
        email: null,
        emailVerifiedAt: null,
        fullName: null,
        collegeName: null,
      },
    }),
  )
  if (count === 0) return { action: "noop" }

  await recordProfileEvent(userId, AUDIT_EVENT.PROFILE_ANONYMISED, { clerkUserId })
  return { action: "synced", userId }
}

/**
 * Finds an unlinked profile this Clerk user may claim.
 *
 * Two exclusions, both deliberate:
 * - `clerkUserId: null` — a row still linked to another identity must never be
 *   stolen by a sign-in that happens to match its email.
 * - `deletedAt: null` — a tombstoned profile is not revived. Someone who
 *   deletes their account and later signs up again with the same address gets a
 *   clean profile rather than silently inheriting the previous person's
 *   enrollments.
 */
async function findAdoptableRow(
  email: string,
): Promise<{ id: string; fullName: string | null; emailVerifiedAt: Date | null } | null> {
  return prisma.user.findFirst({
    where: { email, clerkUserId: null, deletedAt: null },
    select: { id: true, fullName: true, emailVerifiedAt: true, updatedAt: true },
  })
}

/**
 * Applies Clerk's view of the user onto an existing row.
 *
 * `fullName` is only ever *filled in*, never overwritten: it is collected in
 * this app's own post-sign-up step, so letting a Clerk rename blank it out
 * would destroy something the user typed deliberately. A null placeholder
 * makes room for a rename to fill later, but never erases an existing value.
 */
async function applyClerkFields(
  existing: ExistingProfile,
  user: ClerkUserData,
): Promise<SyncOutcome> {
  const { email, verified } = readPrimaryEmail(user)
  const fallbackName = readFallbackName(user)

  const data = {
    email: verified ? email : null,
    emailVerifiedAt: verified ? (existing.emailVerifiedAt ?? new Date()) : null,
    ...(existing.fullName === null && fallbackName !== null ? { fullName: fallbackName } : {}),
  }

  const where = {
    id: existing.id,
    clerkUserId: user.id,
    deletedAt: null,
    ...(existing.updatedAt ? { updatedAt: existing.updatedAt } : {}),
  }

  try {
    const { count } = await prisma.user.updateMany({ where, data })
    if (count === 0) return outcomeAfterMiss(existing, user)
  } catch (err) {
    if (conflictsOn(err, "email")) {
      const { email: _email, emailVerifiedAt: _ev, ...rest } = data
      const { count } = await prisma.user.updateMany({
        where,
        data: { ...rest, email: null, emailVerifiedAt: null },
      })
      if (count === 0) return outcomeAfterMiss(existing, user)
      await recordProfileEvent(existing.id, AUDIT_EVENT.PROFILE_EMAIL_CONFLICT, {
        clerkUserId: user.id,
      })
      return { action: "synced", userId: existing.id }
    }
    if (conflictsOn(err, "clerkUserId")) {
      // Concurrent sync already applied for this identity.
      const winner = await prisma.user.findFirst({
        where: { id: existing.id, clerkUserId: user.id, deletedAt: null },
        select: { id: true },
      })
      return winner ? { action: "synced", userId: existing.id } : { action: "noop" }
    }
    throw err
  }

  return { action: "synced", userId: existing.id }
}

/**
 * Distinguishes a lifecycle change from a concurrent profile write. A deleted
 * or unlinked row is a safe no-op; an active row whose version moved needs the
 * webhook caller to fetch Clerk's latest state before trying again.
 */
async function outcomeAfterMiss(existing: ExistingProfile, user: ClerkUserData): Promise<SyncOutcome> {
  const current = await prisma.user.findFirst({
    where: { id: existing.id, clerkUserId: user.id },
    select: { id: true, deletedAt: true },
  })
  if (!current || current.deletedAt) return { action: "noop" }
  return { action: "stale" }
}

/**
 * An event is stale when Clerk stamped it before the row's last write. The
 * row's `updatedAt` is our wall-clock write time, so this can occasionally
 * flag a genuinely newer event that merely arrived very quickly; that is
 * safe because the caller then re-reads Clerk instead of applying payloads.
 */
function isStaleEvent(eventUpdatedAt: number | null | undefined, rowUpdatedAt: Date | null): boolean {
  return (
    typeof eventUpdatedAt === "number" &&
    rowUpdatedAt instanceof Date &&
    eventUpdatedAt < rowUpdatedAt.getTime()
  )
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: unknown }).code === "P2002"
}

export function conflictsOn(err: unknown, field: "email" | "clerkUserId"): boolean {
  if (!isUniqueViolation(err)) return false
  // Real PostgreSQL errors name the constraint ("User_email_key",
  // "User_clerkUserId_key") rather than the field. Depending on Prisma
  // version/driver it appears as `meta.target` (string or string[]) or,
  // with the driver-adapter error shape in Prisma 7, at
  // `meta.driverAdapterError.cause.constraint.index`. Match by substring
  // across all of those, never by exact equality.
  const meta = (err as { meta?: Record<string, unknown> }).meta
  const candidates: string[] = []

  const target = meta?.["target"]
  if (typeof target === "string") candidates.push(target)
  if (Array.isArray(target)) {
    for (const t of target) if (typeof t === "string") candidates.push(t)
  }

  const cause = (meta?.["driverAdapterError"] as { cause?: Record<string, unknown> } | undefined)?.cause
  const constraint = cause?.["constraint"] as { index?: unknown; fields?: unknown } | undefined
  if (typeof constraint?.index === "string") candidates.push(constraint.index)
  if (Array.isArray(constraint?.fields)) {
    for (const f of constraint.fields) if (typeof f === "string") candidates.push(f)
  }

  return candidates.some((c) => c.includes(field))
}

async function recordProfileEvent(
  userId: string,
  event: AuditEvent,
  metadata?: Record<string, string | number | boolean | null>,
): Promise<void> {
  await recordAuditEventSafely({
    userId,
    event,
    context: currentRequestContext(),
    metadata,
  })
}

