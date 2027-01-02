import { Router } from "express"
import { metric } from "@vercel/functions"

import { readAuthUserId } from "../lib/clerk.js"
import { BadRequestError, handleError, ServiceUnavailableError } from "../lib/errors.js"
import { isCheckoutPaused } from "../lib/feature-flags.js"
import { paymentCreateLimiter } from "../lib/rate-limit.js"
import { requireAuth } from "../auth/middleware/require-auth.js"
import { createPurchaseOrder, getMyCourses, getPurchaseableItemDetails, processRazorpayWebhook, verifyPurchasePayment, type PurchaseItemType } from "./service.js"

export const paymentsRouter = Router()

paymentsRouter.get("/item", requireAuth, async (req, res) => {
  try {
    const itemId = typeof req.query.itemId === "string" ? req.query.itemId : ""
    if (!itemId || itemId.length > 128 || Object.keys(req.query).some((key) => key !== "itemId")) {
      throw new BadRequestError("itemId is invalid.")
    }
    res.json(await getPurchaseableItemDetails(itemId))
  } catch (err) {
    handleError(err, res, req)
  }
})

function requiredString(body: Record<string, unknown>, key: string, maxLength = 256): string {
  const value = body[key]
  if (typeof value !== "string" || value.length === 0 || value.length > maxLength) {
    throw new BadRequestError(`${key} is invalid.`)
  }
  return value
}

paymentsRouter.post("/orders", requireAuth, paymentCreateLimiter, async (req, res) => {
  const startedAt = performance.now()
  let outcome = "error"
  try {
    const body = (req.body ?? {}) as Record<string, unknown>
    for (const key of Object.keys(body)) {
      if (key !== "itemType" && key !== "itemId") throw new BadRequestError("Unknown checkout field.")
    }
    const itemType = requiredString(body, "itemType", 16)
    if (itemType !== "course" && itemType !== "webinar") throw new BadRequestError("itemType is invalid.")
    const itemId = requiredString(body, "itemId", 128)
    const clerkUserId = readAuthUserId(req)
    if (!clerkUserId) {
      outcome = "unauthorized"
      res.status(401).json({ error: "Unauthorized" })
      return
    }
    if (await isCheckoutPaused()) {
      outcome = "paused"
      throw new ServiceUnavailableError("Checkout is temporarily unavailable. Please try again shortly.")
    }
    const order = await createPurchaseOrder(clerkUserId, itemType as PurchaseItemType, itemId)
    outcome = order.free ? "free" : "created"
    res.status(order.free ? 200 : 201).json(order)
  } catch (err) {
    handleError(err, res, req)
  } finally {
    metric("checkout.order_request", 1, { outcome })
    metric("checkout.order_request.duration_ms", performance.now() - startedAt)
  }
})

paymentsRouter.post("/verify", requireAuth, paymentCreateLimiter, async (req, res) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>
    for (const key of Object.keys(body)) {
      if (!["orderId", "paymentId", "razorpayOrderId", "signature"].includes(key)) throw new BadRequestError("Unknown payment field.")
    }
    const orderId = requiredString(body, "orderId", 128)
    const paymentId = requiredString(body, "paymentId", 128)
    const razorpayOrderId = requiredString(body, "razorpayOrderId", 128)
    const signature = requiredString(body, "signature", 128)
    const clerkUserId = readAuthUserId(req)
    if (!clerkUserId) {
      res.status(401).json({ error: "Unauthorized" })
      return
    }
    const result = await verifyPurchasePayment(clerkUserId, orderId, paymentId, razorpayOrderId, signature)
    res.json(result)
  } catch (err) {
    handleError(err, res, req)
  }
})

paymentsRouter.get("/my-courses", requireAuth, async (req, res) => {
  try {
    const clerkUserId = readAuthUserId(req)
    if (!clerkUserId) {
      res.status(401).json({ error: "Unauthorized" })
      return
    }
    res.json({ items: await getMyCourses(clerkUserId) })
  } catch (err) {
    handleError(err, res, req)
  }
})

paymentsRouter.post("/webhooks/razorpay", async (req, res) => {
  try {
    const rawBody = (req as typeof req & { rawBody?: string }).rawBody
    const eventId = req.get("x-razorpay-event-id")
    const signature = req.get("x-razorpay-signature")
    if (!rawBody || !eventId || !signature || eventId.length > 256 || signature.length > 256) {
      res.status(400).json({ error: "Invalid payment notification." })
      return
    }
    await processRazorpayWebhook(rawBody, eventId, signature)
    res.status(200).json({ received: true })
  } catch (err) {
    handleError(err, res, req)
  }
})
