import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
          exclude: ["dist/**", "node_modules/**", "**/*.int.test.ts"],
        },
      },
      {
        test: {
          name: "integration",
          environment: "node",
          include: ["src/**/*.int.test.ts"],
          exclude: ["dist/**", "node_modules/**"],
          // Real-PostgreSQL harness (embedded PGlite). Files run
          // sequentially: they share one test database, so parallel
          // truncates would delete each other's rows mid-test.
          globalSetup: ["./src/test/pglite-global-setup.ts"],
          setupFiles: ["./src/test/pglite-retry-setup.ts"],
          fileParallelism: false,
        },
      },
    ],
  },
})
