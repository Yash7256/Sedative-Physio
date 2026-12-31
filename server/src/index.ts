import "dotenv/config"
import path from "node:path"
import { readFile } from "node:fs"
import express from "express"
import { createApp } from "./app.js"
import service from "../service.js"

/**
 * Values only the user has arrive through the service's input: module.mjs
 * binds the platform variables, and the deploy carries the input document.
 * The Clerk SDK reads its keys from the environment, so the input values are
 * placed there before the app is built. Outside the service runtime — a
 * plain `npm start` or the test harness — the read is refused and the
 * shell/.env keeps supplying these as before.
 */
try {
  const input = service.input()
  if (input.clerkPublishableKey !== undefined) {
    process.env.CLERK_PUBLISHABLE_KEY = input.clerkPublishableKey
  }
  if (input.clerkSecretKey !== undefined) {
    process.env.CLERK_SECRET_KEY = input.clerkSecretKey.expose()
  }
  if (input.clerkWebhookSecret !== undefined) {
    process.env.CLERK_WEBHOOK_SECRET = input.clerkWebhookSecret.expose()
  }
} catch {
  // Not running as the service (local `npm start`, tests): .env supplies these.
}

const port = Number(process.env.PORT ?? 4000)
const app = createApp()

/**
 * The static client build. On Vercel the CDN serves client/dist and proxies
 * /api and /courses here; on Compute one service serves both, so the root
 * build script copies client/dist into the server build output at
 * dist/public and this serves it, with the headers vercel.json set.
 */
const publicDir = path.join(import.meta.dirname, "..", "public")
console.log(`[static] serving ${publicDir}`)

app.use((req, res, next) => {
  try {
    if (req.path.startsWith("/api/")) return next()
    if (req.path.startsWith("/assets/")) {
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable")
    } else if (/\.(png|webp|jpg|jpeg|svg)$/.test(req.path)) {
      res.setHeader("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800")
    }
    res.setHeader(
      "Content-Security-Policy-Report-Only",
      "default-src 'self'; script-src 'self' 'sha256-1zTADRzCc1CacVK11mCP3vaaNO/uzKGdoLT+VY6zqHg=' https://*.clerk.accounts.dev https://*.clerk.com https://checkout.razorpay.com; worker-src 'self' blob:; style-src 'self' 'unsafe-inline' https://*.clerk.com https://api.fontshare.com https://fonts.googleapis.com; img-src 'self' data: https://i.ibb.co https://images.unsplash.com https://res.cloudinary.com https://img.clerk.com https://images.clerk.com; connect-src 'self' https://*.clerk.accounts.dev https://*.clerk.com https://api.razorpay.com; frame-src 'self' https://*.clerk.com https://checkout.razorpay.com; font-src 'self' data: https://cdn.fontshare.com https://fonts.gstatic.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
    )
    res.setHeader("X-Frame-Options", "DENY")
    res.setHeader("X-Content-Type-Options", "nosniff")
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin")
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload")
  } catch (err) {
    console.error("[static] header middleware failed", err)
  }
  next()
})

// SPA and static files, one origin: any other GET serves the file under
// public/, falling back to the client entry, as the Vercel rewrites did.
// Paths are resolved inside publicDir only, so traversal cannot escape it.
app.use((req, res, next) => {
  if (req.method !== "GET") return next()
  let file: string
  try {
    const rel = req.path === "/" ? "/index.html" : req.path
    file = path.normalize(path.join(publicDir, decodeURIComponent(rel)))
  } catch {
    return next()
  }
  if (file !== publicDir && !file.startsWith(publicDir + path.sep)) return next()
  readFile(file, (err, data) => {
    if (err) {
      console.error("[static] read failed", file, err.message)
      // Unknown path: render the client entry (the SPA router takes over).
      readFile(path.join(publicDir, "index.html"), (indexErr, html) => {
        if (indexErr) return next()
        res.status(200).type("html").send(html)
      })
      return
    }
    const ext = path.extname(file)
    res.status(200).type(ext ? ext.slice(1) : "html").send(data)
  })
})

app.listen(port, () => {
  console.log(`Server listening on http://localhost:${port}`)
})
