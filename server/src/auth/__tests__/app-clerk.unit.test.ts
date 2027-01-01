import { describe, expect, it, vi } from "vitest"

describe("clerk middleware config (F-07)", () => {
  // Dynamic import builds the whole app; allow time when gates run in parallel.
  it("clerkMiddleware receives authorizedParties and the publishable key", async () => {
    const clerkMiddleware = vi.fn((_options: unknown) => (_req: unknown, _res: unknown, next: () => void) => next())
    vi.doMock("@clerk/express", () => ({ clerkMiddleware }))
    // @ts-ignore - module created in P4
    vi.doMock("../config.js", () => ({
      getAuthorizedParties: () => ["https://example.com"],
      getAllowedOrigins: () => ["https://example.com"],
      getClerkPublishableKey:() => "pk_test_ZXhhbXBsZS5jbGVyay5hY2NvdW50cy5kZXYk", // gitleaks:allow
      getClerkIssuer: () => "https://example.clerk.accounts.dev",
      assertProductionConfig: () => undefined,
    }))
    const { createApp } = await import("../../app.js")
    createApp()
    expect(clerkMiddleware).toHaveBeenCalledWith(
      expect.objectContaining({
        authorizedParties: ["https://example.com"],
        issuer: "https://example.clerk.accounts.dev",
        publishableKey:"pk_test_ZXhhbXBsZS5jbGVyay5hY2NvdW50cy5kZXYk", // gitleaks:allow
      }),
    )
    expect(clerkMiddleware.mock.calls[0]?.[0]).not.toHaveProperty("audience")
  }, 15_000)
})
