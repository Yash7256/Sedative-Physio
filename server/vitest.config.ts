import { defineConfig } from "vitest/config"
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.{test,spec}.ts"],
    exclude: ["dist/**", "node_modules/**"],
    // Real-PostgreSQL harness for the integration tests; mocked unit tests
    // run against the same process env but never open a connection.
    globalSetup: ["./src/test/pglite-global-setup.ts"],
  },
})
