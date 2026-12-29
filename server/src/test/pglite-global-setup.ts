import { execFile } from "node:child_process"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

import { PGlite } from "@electric-sql/pglite"
import { PGLiteSocketServer } from "@electric-sql/pglite-socket"

const execFileAsync = promisify(execFile)

/**
 * Vitest global setup: boots an ephemeral but *real* PostgreSQL database
 * (PGlite — the WASM build of PostgreSQL that Prisma's own dev tooling
 * uses), syncs the current Prisma schema into it with `prisma db push`,
 * exposes it over a local TCP socket, and points `DATABASE_URL` at it so
 * test workers use the real Prisma client against real
 * constraints/transactions.
 *
 * Why db push rather than replaying `prisma/migrations`: the historical
 * migration chain does not replay cleanly from an empty database (the
 * production DB was reconciled out-of-band; at least one migration drops
 * a constraint an earlier one never creates in sequence), so replay
 * diverges from the shipped schema. These tests verify current behaviour,
 * so they run against DDL generated from the current schema. The instance
 * is in-memory, created fresh per run and discarded on teardown — db push
 * here can only ever touch this ephemeral database. Mocked unit tests are
 * unaffected (they replace the Prisma module) but pay a few seconds of
 * startup per run.
 */
export default async function setup(): Promise<() => Promise<void>> {
  const here = dirname(fileURLToPath(import.meta.url))
  const serverDir = join(here, "..", "..")

  const db = new PGlite()
  // maxConnections defaults to 1 in pglite-socket, which rejects Prisma's
  // pooled connections; raise it above the pg pool size.
  const server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 })
  await server.start()

  // sslmode=disable: Prisma's engine opens with an SSLRequest that the
  // pglite-socket parser buffers without answering; disabling SSL for this
  // loopback-only ephemeral instance avoids the stall.
  const port = Number(server.getServerConn().split(":").pop())
  const databaseUrl = `postgresql://postgres@127.0.0.1:${port}/postgres?sslmode=disable`
  process.env.DATABASE_URL = databaseUrl

  const prismaCli = join(serverDir, "node_modules", "prisma", "build", "index.js")
  // NOTE: Prisma Migrate refuses AI-invoked `db push` unless
  // PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION is present in the
  // environment (the repo owner's consent text). It is passed through from
  // the parent env here — never hardcoded — and is unnecessary in CI or
  // for human developers, where no AI detection applies. The push can only
  // ever reach the ephemeral instance created above.
  await execFileAsync(
    process.execPath,
    [prismaCli, "db", "push", "--accept-data-loss"],
    { cwd: serverDir, env: { ...process.env, DATABASE_URL: databaseUrl } },
  )

  const required = ["User", "Order", "Enrollment", "AuthAuditLog", "ClerkWebhookEvent"]
  const present = await db.query<{ tablename: string }>(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public'",
  )
  const names = new Set(present.rows.map((r) => r.tablename))
  const missing = required.filter((t) => !names.has(t))
  if (missing.length > 0) {
    throw new Error(`[pglite-setup] missing required tables after db push: ${missing.join(", ")}`)
  }

  return async () => {
    await server.stop()
    await db.close()
  }
}
