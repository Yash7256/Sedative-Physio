import posthog from "posthog-js"

// Imported once by main.tsx. Call sites import `posthog` from "posthog-js"
// directly; it is the same instance initialised here.
const token = import.meta.env.VITE_POSTHOG_PROJECT_TOKEN
const host = import.meta.env.VITE_POSTHOG_HOST

if (token && host) {
  posthog.init(token, {
    api_host: host,
    defaults: "2026-08-30",
    // Uncaught errors and unhandled rejections. This includes React render
    // errors, which React 19 reports to window.onerror when no boundary exists.
    capture_exceptions: true,
    // Only explicit posthog.logger calls are sent as logs from this config.
    logs: {
      serviceName: "sedative-physio-web",
      environment: import.meta.env.MODE,
    },
  })
} else if (import.meta.env.DEV) {
  // Logged rather than thrown so a missing key never stops the app rendering.
  const missing = token ? "VITE_POSTHOG_HOST" : "VITE_POSTHOG_PROJECT_TOKEN"
  console.error(
    new Error(
      `${missing} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missing} is configured`,
    ),
  )
}
