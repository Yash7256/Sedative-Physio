import express from "express"
import { describe, expect, it } from "vitest"

import { withServer } from "../../test/harness.js"
import { paymentsRouter } from "../router.js"

/**
 * The Razorpay webhook is signature-gated, but every delivery still costs a
 * raw-body read and an HMAC check. Like the Clerk webhook it needs a flood
 * ceiling ahead of verification; without one any caller can spend CPU for
 * free by posting junk. The ceiling is generous (300/min per IP) so real
 * Razorpay retries never approach it.
 */
function app() {
  const instance = express()
  instance.use(express.json())
  instance.use("/payments", paymentsRouter)
  return instance
}

describe("Razorpay webhook rate limiting", () => {
  it("rejects with 429 once the per-IP ceiling is exhausted", async () => {
    await withServer(app(), async (base) => {
      let lastStatus = 0
      // 300 allowed (each fails the missing-body/signature check with 400),
      // the 301st must be stopped by the limiter before the handler runs.
      for (let i = 0; i < 301; i++) {
        const res = await fetch(`${base}/payments/webhook`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ event: "payment.captured" }),
        })
        lastStatus = res.status
        if (i === 0) expect(lastStatus).toBe(400)
      }
      expect(lastStatus).toBe(429)
    })
  }, 60_000)
})
