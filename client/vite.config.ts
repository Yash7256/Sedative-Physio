import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { createHash } from "node:crypto"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { IndexHtmlTransformContext, Plugin } from "vite"
import { defineConfig } from "vitest/config"

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// Built asset names are fixed (main.js / index.css), so add a content-based
// query to bypass immutable browser caches of older deployments.
const versionBuiltAssets: Plugin = {
  name: "version-built-assets",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler(html, ctx: IndexHtmlTransformContext) {
      const hash = createHash("sha256")
      for (const [name, output] of Object.entries(ctx.bundle ?? {})) {
        const content = output.type === "chunk" ? output.code : output.source
        hash.update(name).update(content)
      }
      const version = hash.digest("hex").slice(0, 8)
      return html.replace(/((?:src|href)="\/assets\/[^"?]+)"/g, `$1?v=${version}"`)
    },
  },
}

export default defineConfig({
  plugins: [react(), tailwindcss(), versionBuiltAssets],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  // The Express SEO shell has no access to the client build manifest (the two
  // are separate Vercel services), so its entry points need stable names.
  build: {
    rollupOptions: {
      output: {
        entryFileNames: "assets/main.js",
        assetFileNames: "assets/[name][extname]",
      },
    },
  },
  server: {
    allowedHosts: ['issues-vault-garlic-versions.trycloudflare.com'],
    proxy: {
      "/api": {
        target: process.env.VITE_API_PROXY_TARGET || "http://localhost:4000",
        changeOrigin: true,
      },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
  },
})
