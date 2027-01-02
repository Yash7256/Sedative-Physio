import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { useAuth, useClerk } from "@clerk/clerk-react"
import { QueryClientContext } from "@tanstack/react-query"
import posthog from "posthog-js"
import { useNavigate } from "react-router-dom"

import { ApiError, apiJson, isRetryableApiError } from "./api"

/**
 * The app's own profile, as returned by `GET /api/auth/me`.
 *
 * Deliberately not Clerk's `User` object. Clerk owns identity; this row is what
 * the app actually reads (name, college, verified state) and it only exists once
 * the `user.created` webhook has created it. The two can disagree, and when they
 * do the app's copy is the one that counts.
 */
export interface AuthProfile {
  clerkUserId: string
  userId: string
  email: string | null
  fullName: string | null
  collegeName: string | null
  emailVerified: boolean
}

interface AuthContextValue {
  /** Clerk's session state. */
  isSignedIn: boolean
  /** Clerk has finished restoring the session; safe to branch on `isSignedIn`. */
  isLoaded: boolean
  profile: AuthProfile | null
  /**
   * True while the profile is being fetched, and also while it is being waited
   * on. A brand-new signup sits here until the Clerk webhook creates the row,
   * which is a transient state rather than a failure.
   */
  isProfilePending: boolean
  /** Set only when the session is valid but the profile could not be read. */
  error: string | null
  /**
   * The backend rejected the session with 401 while Clerk still reports a
   * sign-in (expired/revoked token, or a backend sync issue). This is a
   * deliberate, visible state — never an automatic sign-out: Clerk remains
   * the authority for frontend identity, and sign-out stays a user action.
   * Only 401 sets it; 403/5xx/network failures never do.
   */
  sessionExpired: boolean
  refresh: () => void
  /**
   * Saves an edit to the caller's own profile and returns the stored result.
   *
   * The response body replaces local state outright rather than merging, so the
   * UI reflects what the server actually kept — including a field the server
   * declined to change, which a merge would quietly hide.
   */
  updateProfile: (patch: ProfileUpdate) => Promise<AuthProfile>
}

/** The fields this app owns and lets the user edit. Clerk owns the rest. */
export interface ProfileUpdate {
  fullName?: string
  collegeName?: string
}

const AuthContext = createContext<AuthContextValue | null>(null)

/**
 * Backoff for transient profile-load failures only.
 *
 * A 401 is never retried: it means Clerk no longer backs this session
 * (expired, revoked or deleted user), and the server provisions a missing
 * profile on the spot, so a 401 cannot be the transient "webhook has not
 * landed" case. Repeating the identical request only delays the terminal
 * state. Retryable failures (5xx, 408/429, network, timeout — classified by
 * `isRetryableApiError`, the same policy React Query uses) get this short
 * bounded window; past a few seconds the answer is not going to change.
 */
const PROFILE_RETRY_DELAYS_MS = [400, 800, 1600, 3200]

export function AuthProvider({ children }: { children: React.ReactNode }) {
  // `useAuth()` alone, deliberately. It already carries the Clerk user id, which
  // is the only thing needed to decide when to re-read the profile — this app
  // never reads Clerk's user resource, because the name it displays comes from
  // its own profile row. Pairing it with `useUser()` would mean two
  // independently-updating subscriptions to sign-in state, which can disagree
  // for a render or two around a session change.
  const { isSignedIn, isLoaded, userId } = useAuth()
  const [profile, setProfile] = useState<AuthProfile | null>(null)
  const [isProfilePending, setIsProfilePending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sessionExpired, setSessionExpired] = useState(false)
  const [reloadNonce, setReloadNonce] = useState(0)
  // Nullable: the provider also mounts in tests without a QueryClient.
  const queryClient = useContext(QueryClientContext)

  // Keyed on the Clerk user id rather than `isSignedIn`, so a token refresh or
  // a re-render on the same account does not re-fetch the profile.
  const clerkUserId = userId ?? null
  // Identity at the moment a write resolves can differ from identity at call
  // time (account switch mid-request); the ref always holds the current one.
  const clerkUserIdRef = useRef(clerkUserId)
  clerkUserIdRef.current = clerkUserId

  const refresh = useCallback(() => setReloadNonce((n) => n + 1), [])

  const updateProfile = useCallback(async (patch: ProfileUpdate) => {
    const updated = await apiJson<AuthProfile>("/api/auth/me", {
      method: "PATCH",
      body: JSON.stringify(patch),
    })
    // A PATCH that resolves after an account switch must not write the
    // previous user's profile into the new session's state.
    if (updated.clerkUserId === clerkUserIdRef.current) {
      setProfile(updated)
      setError(null)
    }
    return updated
  }, [])

  useEffect(() => {
    if (!isLoaded) return

    if (!isSignedIn || !clerkUserId) {
      setProfile(null)
      setError(null)
      setSessionExpired(false)
      setIsProfilePending(false)
      return
    }

    // On an account switch the previous user's profile must disappear now,
    // not when this user's fetch resolves.
    setProfile((prev) => (prev && prev.clerkUserId !== clerkUserId ? null : prev))

    // Guards every setState below: StrictMode runs effects twice in dev, and an
    // in-flight retry chain must not write into an unmounted tree.
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const attempt = async (delays: number[]) => {
      setIsProfilePending(true)
      setSessionExpired(false)
      try {
        const next = await apiJson<AuthProfile>("/api/auth/me")
        if (cancelled) return
        setProfile(next)
        setError(null)
        setSessionExpired(false)
        setIsProfilePending(false)
      } catch (err) {
        if (cancelled) return

        if (isRetryableApiError(err) && delays.length > 0) {
          const [delay, ...rest] = delays
          timer = setTimeout(() => void attempt(rest), delay)
          return
        }

        setProfile(null)
        // A terminal 401 while Clerk reports signed-in means the backend no
        // longer accepts this session (expired/revoked token or sync issue).
        // Surface it as an explicit session-expired state — visible and
        // actionable — rather than silently blanking the profile. Clerk is
        // still the identity authority, so this never signs the user out by
        // itself; every other failure (403/5xx/network) is an ordinary error.
        if (err instanceof ApiError && err.isUnauthorized) {
          setSessionExpired(true)
          setError("Your session has expired. Please sign in again.")
        } else {
          setSessionExpired(false)
          setError(err instanceof Error ? err.message : "Could not load your profile.")
        }
        setIsProfilePending(false)
      }
    }

    void attempt(PROFILE_RETRY_DELAYS_MS)

    return () => {
      cancelled = true
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [isLoaded, isSignedIn, clerkUserId, reloadNonce])

  // Drop any user-specific cached queries whenever the identity changes
  // (sign-out or A→B switch) while preserving the public catalog caches,
  // whose keys are all prefixed "public". Runs on mount too, which clears
  // anything a previous session left behind.
  useEffect(() => {
    if (!isLoaded || !queryClient) return
    const notPublic = ({ queryKey }: { queryKey: readonly unknown[] }) => queryKey[0] !== "public"
    void queryClient.cancelQueries({ predicate: notPublic })
    queryClient.removeQueries({ predicate: notPublic })
  }, [isLoaded, clerkUserId, queryClient])

  // Centralized backend-401 reaction for app queries/mutations: while Clerk
  // reports a sign-in, a 401 from *any* protected call means the backend no
  // longer accepts the session, so raise the same session-expired state the
  // profile probe raises. This is deliberately only a state transition —
  // setting an already-true boolean is a no-op, so simultaneous 401s cannot
  // stack up duplicate recovery work, trigger sign-outs, or loop (nothing
  // here refetches). 403 (authorization), 5xx and network errors never set
  // it, and a 401 while signed-out is ordinary data, not an expiry.
  useEffect(() => {
    if (!queryClient) return
    const onCacheError = (error: unknown) => {
      if (error instanceof ApiError && error.isUnauthorized && clerkUserIdRef.current) {
        setSessionExpired(true)
      }
    }
    const unsubscribeQueries = queryClient.getQueryCache().subscribe((event) => {
      if (event.type === "updated" && event.query.state.status === "error") {
        onCacheError(event.query.state.error)
      }
    })
    const unsubscribeMutations = queryClient.getMutationCache().subscribe((event) => {
      if (event.type === "updated" && event.mutation.state.status === "error") {
        onCacheError(event.mutation.state.error)
      }
    })
    return () => {
      unsubscribeQueries()
      unsubscribeMutations()
    }
  }, [queryClient])

  // Defence in depth alongside the effect cleanup: never expose a profile
  // whose owner is not the currently signed-in Clerk user.
  const visibleProfile = profile && clerkUserId && profile.clerkUserId === clerkUserId ? profile : null

  // Keeps PostHog on the same person as Clerk. Driven by auth state rather than
  // the logout button, so sign-outs from Clerk's own UI, another tab or an
  // expired session are covered too.
  useEffect(() => {
    if (!isLoaded) return

    const isIdentified = posthog.get_property("$user_state") === "identified"

    if (!clerkUserId) {
      // Never reset an anonymous visitor: that would discard their history.
      if (isIdentified) posthog.reset()
      return
    }

    if (isIdentified && posthog.get_distinct_id() !== clerkUserId) posthog.reset()

    // Runs again once the profile arrives, to attach the person properties.
    posthog.identify(
      clerkUserId,
      visibleProfile
        ? {
            email: visibleProfile.email ?? undefined,
            name: visibleProfile.fullName ?? undefined,
            app_user_id: visibleProfile.userId,
          }
        : undefined,
    )
  }, [isLoaded, clerkUserId, visibleProfile])

  const value = useMemo<AuthContextValue>(
    () => ({
      isSignedIn: isSignedIn ?? false,
      isLoaded,
      profile: visibleProfile,
      isProfilePending,
      error,
      sessionExpired,
      refresh,
      updateProfile,
    }),
    [isSignedIn, isLoaded, visibleProfile, isProfilePending, error, sessionExpired, refresh, updateProfile],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuthProfile(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error("useAuthProfile must be used inside <AuthProvider>")
  return ctx
}

/**
 * The one logout policy, shared by the navbar and the Account page:
 *
 * - successful `signOut()` → navigate to the public home page;
 * - failed `signOut()` → stay exactly where the user is, surface
 *   `logoutError`, and change nothing else. Clerk's own state remains the
 *   authority, so a rejected sign-out never falsely renders a signed-out UI
 *   and never leaks an unhandled rejection.
 */
export function useLogout(): { signOutAndLeave: () => Promise<void>; logoutError: string | null } {
  const { signOut } = useClerk()
  const navigate = useNavigate()
  const [logoutError, setLogoutError] = useState<string | null>(null)

  const signOutAndLeave = useCallback(async () => {
    setLogoutError(null)
    try {
      await signOut()
    } catch {
      setLogoutError("Could not sign out. Please try again.")
      return
    }
    navigate("/")
  }, [navigate, signOut])

  return { signOutAndLeave, logoutError }
}
