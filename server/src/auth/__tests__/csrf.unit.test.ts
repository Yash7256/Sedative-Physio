import { describe, expect, it } from "vitest"
import cookieParser from "cookie-parser"
import express from "express"

import { createCookieOriginGuard } from "../csrf.js"
import { withServer } from "../../test/harness.js"

const allowed = "https://app.example"

function app() {
  const instance = express()
  instance.use(cookieParser())
  instance.use(createCookieOriginGuard([allowed]))
  instance.post("/write", (_req, res) => res.sendStatus(204))
  instance.post("/api/auth/webhooks/clerk", (_req, res) => res.sendStatus(204))
  return instance
}

describe("cookie-authenticated state-changing request origin guard", () => {
  it("accepts an approved origin for cookie-authenticated writes", async () => {
    const res = await withServer(app(), (baseUrl) =>
      fetch(`${baseUrl}/write`, {
        method: "POST",
        headers: { origin: allowed, cookie: "__session=session-token" },
      }),
    )
    expect(res.status).toBe(204)
  })

  it("rejects an unapproved origin for cookie-authenticated writes", async () => {
    const res = await withServer(app(), (baseUrl) =>
      fetch(`${baseUrl}/write`, {
        method: "POST",
        headers: { origin: "https://attacker.example", cookie: "__session=session-token" },
      }),
    )
    expect(res.status).toBe(403)
  })

  it("rejects a missing origin when a Clerk session cookie is present", async () => {
    const res = await withServer(app(), (baseUrl) =>
      fetch(`${baseUrl}/write`, {
        method: "POST",
        headers: { cookie: "__session=session-token" },
      }),
    )
    expect(res.status).toBe(403)
  })

  it("does not block bearer-only or public requests", async () => {
    const bearer = await withServer(app(), (baseUrl) =>
      fetch(`${baseUrl}/write`, {
        method: "POST",
        headers: { authorization: "Bearer test-token" },
      }),
    )
    const publicRead = await withServer(app(), (baseUrl) => fetch(`${baseUrl}/write`))
    expect(bearer.status).toBe(204)
    expect(publicRead.status).toBe(404)
  })

  it("leaves the Clerk server-to-server webhook outside browser origin checks", async () => {
    const clerk = await withServer(app(), (baseUrl) =>
      fetch(`${baseUrl}/api/auth/webhooks/clerk`, {
        method: "POST",
        headers: { cookie: "__session=session-token" },
      }),
    )
    expect(clerk.status).toBe(204)
  })
})
