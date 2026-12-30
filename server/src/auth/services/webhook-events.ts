import { prisma } from "../../lib/prisma.js"

/**
 * Persistent deduplication ledger for Clerk webhook deliveries.
 *
 * Clerk (Svix) may deliver the same event more than once, and mocking
 * profile sync to be idempotent is not the same guarantee as remembering
 * which deliveries already ran. This ledger is the record: the handler
 * claims a delivery by inserting a `processing` row keyed by the Svix
 * delivery id, so the database unique constraint arbitrates concurrent
 * duplicates — exactly one caller claims, the rest are duplicates.
 *
 * State machine:
 * - (absent)  --create-->            processing
 * - processing --success-->          processed   (terminal; never re-runs)
 * - processing --failure-->          failed
 * - failed     --Clerk retry-->      processing  (conditional reclaim)
 * - processing --stale (>10 min)-->  processing  (crashed handler reclaim)
 *
 * A delivery without a Svix id cannot be ledgered; callers treat that as
 * "none" and process normally. In practice a *verified* delivery always
 * carries `svix-id` (Svix verification requires it), so "none" only occurs
 * for direct internal calls and test doubles.
 *
 * Retention: terminal rows carry `processedAt`/`receivedAt` indexes so old
 * `processed` rows can be pruned by operations (e.g. delete processed rows
 * older than 90 days); `failed` rows are kept until a retry resolves them.
 * Nothing here stores payloads, emails or any other personal data — the
 * failure column holds an error *name* only.
 */

export type WebhookClaim =
  | { state: "claimed" }
  | { state: "duplicate"; status: string }
  | { state: "none" }

/** A `processing` row this old is assumed abandoned by a crashed handler. */
const STALE_PROCESSING_MS = 10 * 60 * 1000

export async function claimWebhookEvent(
  svixId: string | null,
  eventType: string,
): Promise<WebhookClaim> {
  if (!svixId) return { state: "none" }
  // Bounded retries on transient connection failure anywhere in the claim
  // sequence (insert, read or reclaim): the whole operation is idempotent
  // under the unique constraint, so re-running it can only converge on the
  // same claimed/duplicate outcome.
  for (let attempt = 0; ; attempt++) {
    try {
      return await claimWebhookEventOnce(svixId, eventType)
    } catch (err) {
      if (!isTransientConnectionError(err) || attempt >= 2) throw err
      await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)))
    }
  }
}

async function claimWebhookEventOnce(
  svixId: string,
  eventType: string,
): Promise<WebhookClaim> {

  try {
    await prisma.clerkWebhookEvent.create({
      data: { svixId, eventType, status: "processing" },
    })
    return { state: "claimed" }
  } catch (err) {
    // Unique violation falls through to duplicate resolution below;
    // anything else (incl. transient connection errors, which the wrapper
    // retries once) propagates.
    if (!isUniqueViolation(err)) throw err
  }

  const existing = await prisma.clerkWebhookEvent.findUnique({
    where: { svixId },
    select: { status: true, updatedAt: true },
  })
  if (!existing) {
    // The row vanished between the constraint violation and the read
    // (pruned concurrently). Fail closed rather than guessing.
    throw new Error("Webhook delivery record disappeared during claim.")
  }

  if (existing.status === "failed") {
    // Clerk's retry of a failed delivery: reclaim it atomically. Only one
    // concurrent retry can win the conditional update.
    const { count } = await prisma.clerkWebhookEvent.updateMany({
      where: { svixId, status: "failed" },
      data: { status: "processing", errorName: null, processedAt: null, updatedAt: new Date() },
    })
    return count === 1 ? { state: "claimed" } : { state: "duplicate", status: "failed" }
  }

  if (
    existing.status === "processing" &&
    existing.updatedAt instanceof Date &&
    Date.now() - existing.updatedAt.getTime() > STALE_PROCESSING_MS
  ) {
    const cutoff = new Date(Date.now() - STALE_PROCESSING_MS)
    const { count } = await prisma.clerkWebhookEvent.updateMany({
      where: { svixId, status: "processing", updatedAt: { lt: cutoff } },
      data: { status: "processing", errorName: null, updatedAt: new Date() },
    })
    return count === 1 ? { state: "claimed" } : { state: "duplicate", status: "processing" }
  }

  return { state: "duplicate", status: existing.status }
}

export async function markWebhookEventProcessed(svixId: string | null): Promise<void> {
  if (!svixId) return
  await prisma.clerkWebhookEvent.updateMany({
    where: { svixId },
    data: { status: "processed", processedAt: new Date(), errorName: null },
  })
}

export async function markWebhookEventFailed(svixId: string | null, errorName: string): Promise<void> {
  if (!svixId) return
  await prisma.clerkWebhookEvent.updateMany({
    where: { svixId },
    data: { status: "failed", errorName: errorName.slice(0, 128) },
  })
}

function isTransientConnectionError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false
  const code = (err as { code?: unknown }).code
  if (code === "P1017" || code === "P1001" || code === "ECONNRESET") return true
  const message = err instanceof Error ? err.message : ""
  return message.includes("Connection terminated") || message.includes("Server has closed the connection")
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "P2002"
  )
}
