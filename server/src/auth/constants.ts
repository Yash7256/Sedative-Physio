/**
 * Tunables for the profile layer that remains after Clerk took over identity.
 *
 * Everything auth-adjacent that is *not* Clerk's responsibility lives here:
 * profile field limits. Token TTLs, password policy,
 * lockout thresholds and rate-limit windows are gone — Clerk owns them, and
 * duplicating those values locally is how two systems start disagreeing about
 * the same rule.
 */

/** Caps for the student profile fields the client collects after Clerk sign-up. */
export const FULL_NAME_MAX_LENGTH = 120
export const COLLEGE_NAME_MAX_LENGTH = 160

export const AUDIT_EVENT = {
  PROFILE_CREATED: "profile_created",
  PROFILE_RELINKED: "profile_relinked",
  PROFILE_ANONYMISED: "profile_anonymised",
  PROFILE_ROLE_CHANGED: "profile_role_changed",
  PROFILE_EMAIL_CONFLICT: "profile_email_conflict",
  PROFILE_UPDATED: "profile_updated",
  CACHE_PURGED: "cache_purged",
  WEBHOOK_VERIFICATION_FAILED: "webhook_verification_failed",
} as const

export type AuditEvent = (typeof AUDIT_EVENT)[keyof typeof AUDIT_EVENT]
