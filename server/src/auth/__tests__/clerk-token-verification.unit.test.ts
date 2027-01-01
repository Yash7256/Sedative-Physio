import { createSign, generateKeyPairSync, type KeyObject } from "node:crypto"

import { clerkMiddleware } from "@clerk/express"
import cookieParser from "cookie-parser"
import express from "express"
import { describe, expect, it, vi } from "vitest"

import { readAuthUserId } from "../../lib/clerk.js"
import { withServer } from "../../test/harness.js"
import { requireAuth } from "../middleware/require-auth.js"

/**
 * Real Clerk token verification at the middleware boundary — the gap the
 * `fakeAuth` suites cannot cover, because they inject a session object and
 * never exercise signature/expiry/`azp` checks.
 *
 * Tokens are RS256 JWTs signed locally with a throwaway keypair and verified
 * networklessly through the supported `jwtKey` PEM option — the same code
 * path `clerkMiddleware` runs in production against Clerk's JWKS. The
 * `secretKey` below is a dummy string: `authenticateRequest` asserts one is
 * present, but with `jwtKey` set the JWKS fetch (the only network use) never
 * happens. No production credentials, no network, no Clerk instance.
 *
 * The `cat` header is required: Clerk's verifier rejects session tokens
 * whose category is not its session-token category.
 */

const AUTHORIZED_PARTY = "https://example.com"
const ISSUER = "https://example.clerk.accounts.dev"
const SESSION_CATEGORY = "cl_B7d4PD111AAA"

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
const otherPrivateKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey
const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString()

function b64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url")
}

function signToken(overrides: Record<string, unknown> = {}, key: KeyObject = privateKey): string {
  const now = Math.floor(Date.now() / 1000)
  const header = b64url({ alg: "RS256", typ: "JWT", cat: SESSION_CATEGORY })
  const payload = b64url({
    sub: "user_token_test",
    sid: "sess_token_test",
    azp: AUTHORIZED_PARTY,
    iss: ISSUER,
    iat: now - 10,
    nbf: now - 10,
    exp: now + 300,
    ...overrides,
  })
  const signer = createSign("RSA-SHA256")
  signer.update(`${header}.${payload}`)
  return `${header}.${payload}.${signer.sign(key).toString("base64url")}`
}

function verificationApp() {
  const app = express()
  app.use(cookieParser())
  app.use(
    clerkMiddleware({
      jwtKey: publicPem,
      secretKey:"sk_test_local_verification_dummy", // gitleaks:allow
      authorizedParties: [AUTHORIZED_PARTY],
      issuer: ISSUER,
      publishableKey:"pk_test_ZXhhbXBsZS5jbGVyay5hY2NvdW50cy5kZXYk", // gitleaks:allow
    }),
  )
  app.get("/probe", requireAuth, (req, res) => {
    res.status(200).json({ userId: readAuthUserId(req) })
  })
  return app
}

async function probe(headers: Record<string, string>) {
  return withServer(verificationApp(), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/probe`, { headers, redirect: "manual" })
    const bodyText = await response.text()
    return {
      status: response.status,
      bodyText,
      body: (() => { try { return JSON.parse(bodyText) as unknown } catch { return null } })(),
    }
  })
}

describe("clerkMiddleware real token verification", () => {
  it("accepts a validly signed session token (Bearer)", async () => {
    const { status, body } = await probe({ authorization: `Bearer ${signToken()}` })
    expect(status).toBe(200)
    expect(body).toEqual({ userId: "user_token_test" })
  })

  // Note: the browser `__session` cookie transport is intentionally not
  // simulated here — Clerk's middleware only honours it alongside the
  // handshake cookie set ClerkJS maintains, which cannot be faithfully
  // reproduced without Clerk internals. Both transports feed the same
  // `verifyToken` path inside `authenticateRequest`; the cookie/handshake
  // behaviour itself is covered by deferred real-browser verification.

  it("rejects an expired token", async () => {
    const now = Math.floor(Date.now() / 1000)
    const { status } = await probe({
      authorization: `Bearer ${signToken({ exp: now - 60, iat: now - 360, nbf: now - 360 })}`,
    })
    expect(status).toBe(401)
  })

  it("rejects a token signed with the wrong key", async () => {
    const { status } = await probe({ authorization: `Bearer ${signToken({}, otherPrivateKey)}` })
    expect(status).toBe(401)
  })

  it("rejects a token whose azp is not an authorized party", async () => {
    const { status } = await probe({
      authorization: `Bearer ${signToken({ azp: "https://evil.example.com" })}`,
    })
    expect(status).toBe(401)
  })

  it("rejects a token from an unexpected issuer", async () => {
    const { status } = await probe({
      authorization: `Bearer ${signToken({ iss: "https://attacker.example.com" })}`,
    })
    expect(status).toBe(401)
  })

  it("rejects a token before its nbf time", async () => {
    const now = Math.floor(Date.now() / 1000)
    const { status } = await probe({ authorization: `Bearer ${signToken({ nbf: now + 120 })}` })
    expect(status).toBe(401)
  })

  it("rejects a token missing its required subject claim", async () => {
    const { status } = await probe({ authorization: `Bearer ${signToken({ sub: undefined })}` })
    expect(status).toBe(401)
  })

  it("rejects a token missing its required expiration claim", async () => {
    const { status } = await probe({ authorization: `Bearer ${signToken({ exp: undefined })}` })
    expect(status).toBe(401)
  })

  it("rejects malformed expiration and not-before claim values", async () => {
    const malformedExpiry = await probe({ authorization: `Bearer ${signToken({ exp: "later" })}` })
    const malformedNotBefore = await probe({ authorization: `Bearer ${signToken({ nbf: "soon" })}` })
    expect(malformedExpiry.status).toBe(401)
    expect(malformedNotBefore.status).toBe(401)
  })

  it("rejects a request with no token", async () => {
    const { status } = await probe({})
    expect(status).toBe(401)
  })

  it("rejects a malformed token", async () => {
    const { status } = await probe({ authorization: "Bearer not-a-jwt" })
    expect(status).toBe(401)
  })

  it("returns a generic response and does not log a supplied invalid token", async () => {
    const token = "fake-access-token-F4-unit-redaction"
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined)
    try {
      const result = await probe({ authorization: `Bearer ${token}` })
      expect(result.status).toBe(401)
      expect(result.body).toEqual({ error: "Unauthorized" })
      expect(result.bodyText).not.toContain(token)
      expect(JSON.stringify(errorLog.mock.calls)).not.toContain(token)
    } finally {
      errorLog.mockRestore()
    }
  })

  it("returns a generic response and does not log an expired token", async () => {
    const now = Math.floor(Date.now() / 1000)
    const token = signToken({ exp: now - 60, iat: now - 360, nbf: now - 360 })
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined)
    try {
      const result = await probe({ authorization: `Bearer ${token}` })
      expect(result.status).toBe(401)
      expect(result.body).toEqual({ error: "Unauthorized" })
      expect(result.bodyText).not.toContain(token)
      expect(JSON.stringify(errorLog.mock.calls)).not.toContain(token)
    } finally {
      errorLog.mockRestore()
    }
  })

  it("returns the same generic response when authorization is missing", async () => {
    const result = await probe({})
    expect(result.status).toBe(401)
    expect(result.bodyText).toBe('{"error":"Unauthorized"}')
  })
})
