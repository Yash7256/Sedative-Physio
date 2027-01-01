import type { PrismaClient } from "../../generated/prisma/client.js"
import { and as allOf } from "@prisma/orm-postgres/orm-client"
import service from "../service.mjs"

/**
 * The database client, obtained once from the service declaration:
 * `service.load().db.client` is the Prisma ORM 8 client built over the
 * database the app is wired to (on Compute, the provisioned one). There is
 * deliberately no `DATABASE_URL` fallback — on Compute that variable cannot
 * connect; the service binding is the only source.
 *
 * The exported `prisma` keeps the shape the services already call
 * (`prisma.user.updateMany(...)`, `prisma.$queryRaw`, `prisma.$transaction`),
 * translated onto the ORM 8 client below. The test harness may inject its own
 * client through `globalThis.prisma` (src/test/pglite-retry-setup.ts); when it
 * does, that client already speaks the legacy shape and is used directly.
 */

type WhereInput = Record<string, unknown>

const globalForPrisma = globalThis as unknown as { prisma?: unknown }

function resolveClient(): unknown {
  const injected = globalForPrisma.prisma
  if (injected) return injected
  return service.load().db.client
}

function isNewClient(client: unknown): boolean {
  return typeof client === "object" && client !== null && "orm" in (client as object)
}

function isOperatorValue(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    !(value instanceof Date) &&
    !Array.isArray(value)
  )
}

/** Strips `undefined` fields, which Prisma 7 ignored; the ORM 8 write refuses them. */
function stripUndefined(data: WhereInput | undefined): WhereInput {
  const out: WhereInput = {}
  for (const [key, value] of Object.entries(data ?? {})) {
    if (value === undefined) continue
    out[key] = value
  }
  return out
}

function selectKeys(select: WhereInput | undefined): string[] {
  return Object.entries(select ?? {})
    .filter(([, value]) => value)
    .map(([key]) => key)
}

/** Translates a Prisma 7 `where` object into an ORM 8 predicate over the field proxy. */
function wherePredicate(
  where: WhereInput | undefined,
): ((row: never, fns: never) => unknown) | undefined {
  if (!where) return undefined
  return ((row: Record<string, any>, fns: { eq: (f: unknown, v: unknown) => unknown }) => {
    const parts: any[] = []
    for (const [key, value] of Object.entries(where)) {
      if (value === undefined) continue
      if (isOperatorValue(value)) {
        const ops = value as Record<string, unknown>
        if ("lt" in ops) parts.push(row[key]!.lt(ops.lt))
        if ("lte" in ops) parts.push(row[key]!.lte(ops.lte))
        if ("gt" in ops) parts.push(row[key]!.gt(ops.gt))
        if ("gte" in ops) parts.push(row[key]!.gte(ops.gte))
        if ("not" in ops) parts.push(row[key]!.neq(ops.not))
        if ("in" in ops) parts.push(row[key]!.in(ops.in))
        if ("notIn" in ops) parts.push(row[key]!.notIn(ops.notIn))
        continue
      }
      parts.push(fns.eq(row[key], value))
    }
    return allOf(...parts)
  }) as never
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyCollection = any

/** The legacy-shaped surface of one model over the ORM 8 client. */
function facadeForModel(client: any, model: string) {
  const collection = (): AnyCollection => client.orm.public[model]

  const filtered = (args: { where?: WhereInput } | undefined): AnyCollection => {
    const query = collection()
    const predicate = wherePredicate(args?.where)
    return predicate ? query.where(predicate) : query
  }

  return {
    async findFirst(args: { where?: WhereInput; select?: WhereInput } | undefined) {
      let query = filtered(args)
      const keys = selectKeys(args?.select)
      if (keys.length > 0) query = query.select(...keys)
      return query.first()
    },

    async findUnique(args: { where: WhereInput; select?: WhereInput }) {
      return this.findFirst(args)
    },

    async create(args: { data: WhereInput; select?: WhereInput }) {
      let query = collection()
      const keys = selectKeys(args?.select)
      if (keys.length > 0) query = query.select(...keys)
      return query.create(stripUndefined(args?.data))
    },

    async updateMany(args: { where?: WhereInput; data: WhereInput }) {
      const count = await filtered(args).updateAll(stripUndefined(args?.data))
      return { count }
    },
  }
}

const MODEL_NAMES: Record<string, string> = {
  user: "User",
  authAuditLog: "AuthAuditLog",
  clerkWebhookEvent: "ClerkWebhookEvent",
}

function legacySurface(client: any): unknown {
  return new Proxy(
    {},
    {
      get(_target, prop: string) {
        const model = MODEL_NAMES[prop]
        if (model) return facadeForModel(client, model)

        if (prop === "$transaction") {
          return (callback: (tx: unknown) => unknown) =>
            client.transaction((tx: any) => callback(legacySurface(tx)))
        }

        if (prop === "$queryRaw") {
          // Connectivity probe for the readiness check: one bounded read
          // through the wired client.
          return async () => {
            await client.orm.public.User.select("id").limit(1).all()
            return [{ ok: 1 }]
          }
        }

        return undefined
      },
    },
  )
}

export const prisma: PrismaClient = new Proxy({} as unknown as PrismaClient, {
  get(_target, prop: string) {
    const client = resolveClient()
    if (!isNewClient(client)) {
      // The injected test client already speaks the legacy shape.
      const value = Reflect.get(client as object, prop)
      return typeof value === "function" ? value.bind(client) : value
    }
    return Reflect.get(legacySurface(client) as object, prop)
  },
}) as PrismaClient
