import { createSign, generateKeyPairSync } from "node:crypto"

import { clerkMiddleware } from "@clerk/express"
import cookieParser from "cookie-parser"
import express from "express"
import { beforeEach, describe, expect, it } from "vitest"

import { prisma } from "../../lib/prisma.js"
import { withServer } from "../../test/harness.js"
import { meRouter } from "../routes/me.js"

/**
 * Real-token verification against the actual protected routers, on the
 * embedded PostgreSQL harness. Companion to
 * `clerk-token-verification.unit.test.ts` (which proves the middleware
 * boundary accept/reject matrix): here the question is what an invalid
 * token can *do* — it must neither reach `/api/auth/me` (and thereby cause
 * JIT provisioning to create a local profile) nor create a payment order.
 *
 * Tokens are locally signed RS256 JWTs verified networklessly via the
 * supported `jwtKey` option; the `secretKey` is a dummy (see the unit
 * suite). Nothing here talks to Clerk or a production database.
 */

const AUTHORIZED_PARTY = "https://example.com"
const ISSUER = "https://example.clerk.accounts.dev"
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString()

function b64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url")
}

function signToken(overrides: Record<string, unknown> = {}): string {
  const now = Math.floor(Date.now() / 1000)
  const header = b64url({ alg: "RS256", typ: "JWT", cat: "cl_B7d4PD111AAA" })
  const payload = b64url({
    sub: "user_int_token_test",
    sid: "sess_int_token_test",
    azp: AUTHORIZED_PARTY,
    iss: ISSUER,
    iat: now - 10,
    nbf: now - 10,
    exp: now + 300,
    ...overrides,
  })
  const signer = createSign("RSA-SHA256")
  signer.update(`${header}.${payload}`)
  return `${header}.${payload}.${signer.sign(privateKey).toString("base64url")}`
}

function appWithRealMiddleware() {
  const app = express()
  app.use(cookieParser())
  app.use(express.json())
  app.use(
    clerkMiddleware({
      jwtKey: publicPem,
      secretKey:"sk_test_local_verification_dummy", // gitleaks:allow
      authorizedParties: [AUTHORIZED_PARTY],
      issuer: ISSUER,
      publishableKey:"pk_test_ZXhhbXBsZS5jbGVyay5hY2NvdW50cy5kZXYk", // gitleaks:allow
    }),
  )
  app.use("/api/auth/me", meRouter)
  return app
}

beforeEach(async () => {
  await prisma.$executeRaw`
    TRUNCATE TABLE "User" CASCADE
  `
})

describe("invalid Clerk tokens against protected routers (real DB)", () => {
  it("an expired token cannot read /api/auth/me and creates no local profile", async () => {
    const now = Math.floor(Date.now() / 1000)
    const token = signToken({ exp: now - 60, iat: now - 360, nbf: now - 360 })

    const status = await withServer(appWithRealMiddleware(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { authorization: `Bearer ${token}` },
        redirect: "manual",
      })
      return res.status
    })

    expect(status).toBe(401)
    expect(await prisma.user.count()).toBe(0)
  })

  it("a token with an unauthorized azp cannot read /api/auth/me and creates no profile", async () => {
    const token = signToken({ azp: "https://evil.example.com" })

    const status = await withServer(appWithRealMiddleware(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { authorization: `Bearer ${token}` },
        redirect: "manual",
      })
      return res.status
    })

    expect(status).toBe(401)
    expect(await prisma.user.count()).toBe(0)
  })

  it("a token with an invalid issuer cannot read /api/auth/me or create a profile", async () => {
    const token = signToken({ iss: "https://attacker.example.com" })

    const result = await withServer(appWithRealMiddleware(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { authorization: `Bearer ${token}` },
        redirect: "manual",
      })
      return { status: res.status, body: await res.json() }
    })

    expect(result).toEqual({ status: 401, body: { error: "Unauthorized" } })
    expect(await prisma.user.count()).toBe(0)
  })

})
