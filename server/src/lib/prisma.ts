import { PrismaPg } from "@prisma/adapter-pg"
import { PrismaClient } from "../../generated/prisma/client.js"
import service from "../../service.js"

/**
 * The database URL comes from the service declaration: on Compute and under
 * `prisma dev` the deploy wires it (`service.load()` reads the binding, never
 * an env var). Outside the service runtime — a plain `npm start` or the test
 * harness, which still speak `DATABASE_URL` — the load is refused and the
 * process builds the client from `DATABASE_URL` as before.
 */
function connectionString(): string {
  try {
    const { db } = service.load()
    return db.url
  } catch {
    return process.env.DATABASE_URL ?? ""
  }
}

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient }

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString() }),
  })

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma
}
