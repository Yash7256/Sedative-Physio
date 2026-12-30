import { PrismaPg } from "@prisma/adapter-pg"
import { Pool, type PoolClient } from "pg"

import { PrismaClient } from "../../generated/prisma/client.js"

/**
 * Integration-project setup: the embedded PGlite socket server closes a
 * connection after it returns a query error (e.g. a unique violation), but
 * pg's pool will happily hand that dead client to the next query if the
 * adapter releases it without an error. This pool subclass marks a client
 * doomed when any of its queries throw and destroys it on release instead
 * of returning it to the pool, so the next checkout is a fresh connection.
 * Test-only: production `lib/prisma.ts` keeps the default pool.
 * The client is published through the same `globalThis.prisma` seam
 * `lib/prisma.ts` already honours, so services pick it up verbatim.
 */

function wrapClient(client: PoolClient): PoolClient {
  const originalQuery = client.query.bind(client) as typeof client.query
  const originalRelease = client.release.bind(client)
  let doomed = false

  client.query = ((...args: unknown[]) => {
    // adapter-pg uses both promise and callback query styles; preserve
    // whichever the caller used while still marking the client doomed
    // on error so release() destroys it instead of pooling it.
    const last = args[args.length - 1]
    if (typeof last === "function") {
      const cb = last as (err: unknown, res?: unknown) => void
      args[args.length - 1] = (err: unknown, res?: unknown) => {
        if (err) doomed = true
        cb(err, res)
      }
      return (originalQuery as (...a: unknown[]) => unknown)(...args)
    }
    return (originalQuery as (...a: unknown[]) => Promise<unknown>)(...args).catch((err: unknown) => {
      doomed = true
      throw err
    })
  }) as typeof client.query

  client.release = ((err?: Error | boolean) => {
    originalRelease(err ?? (doomed ? new Error("PGlite socket closed this connection after a query error") : undefined))
  }) as typeof client.release

  return client
}

type ConnectCallback = (
  err: Error | undefined,
  client: PoolClient | undefined,
  done: (release?: Error | boolean) => void,
) => void

class ResilientPool extends Pool {
  // pg's pool internals call connect(callback) when pulsing its queue, and
  // adapter-pg calls connect() promise-style — support both, wrapping the
  // client either way. Dropping the callback would stall the pool forever.
  override connect(): Promise<PoolClient>
  override connect(callback: ConnectCallback): void
  override connect(callback?: ConnectCallback): Promise<PoolClient> | void {
    if (typeof callback === "function") {
      super.connect((err, client, done) => {
        if (err || !client) {
          callback(err ?? new Error("Pool connect failed"), undefined, done)
          return
        }
        callback(undefined, wrapClient(client), done)
      })
      return undefined
    }
    return super.connect().then(wrapClient)
  }
}

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient }

if (process.env.DATABASE_URL && !globalForPrisma.prisma) {
  // max: 1 serializes all queries onto one resilient connection (the
  // socket server queues anyway); concurrent app-level requests still
  // interleave at await points, so races remain exercised.
  const pool = new ResilientPool({ connectionString: process.env.DATABASE_URL, max: 1 })
  const client = new PrismaClient({ adapter: new PrismaPg(pool) })
  globalForPrisma.prisma = client
}
