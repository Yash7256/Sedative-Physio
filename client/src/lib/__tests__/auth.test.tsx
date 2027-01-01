import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, render, renderHook, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"

import { apiJson } from "../api"
import { AuthProvider, useAuthProfile, type AuthProfile } from "../auth"
import { createQueryClient } from "../queryClient"

/**
 * Clerk is mocked because the unit under test is what this app does with a
 * session, not Clerk's. The real integration is covered by the smoke test
 * against a live server.
 */

// `vi.mock` factories are hoisted above the module body, so they cannot close
// over a `const` declared here — the factory would run while these are still in
// the temporal dead zone. `vi.hoisted` lifts the mocks above the hoisted
// `vi.mock` call so the factory can actually see them.
const { useAuth } = vi.hoisted(() => ({ useAuth: vi.fn() }))

vi.mock("@clerk/clerk-react", () => ({ useAuth }))

const fetchMock = vi.fn()

const PROFILE: AuthProfile = {
  clerkUserId: "user_2abc",
  userId: "clyabc123",
  email: "ada@example.com",
  fullName: "Ada Lovelace",
  collegeName: null,
  emailVerified: true,
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function signedIn(clerkUserId: string | null) {
  useAuth.mockReturnValue({
    isLoaded: true,
    isSignedIn: clerkUserId !== null,
    userId: clerkUserId ?? undefined,
  })
}

const wrapper = ({ children }: { children: React.ReactNode }) => <AuthProvider>{children}</AuthProvider>

/** Lets the effect's promise chain settle without advancing any timer. */
async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
  })
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
  signedIn(null)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("signed out", () => {
  it("does not call the API at all", async () => {
    const { result } = renderHook(() => useAuthProfile(), { wrapper })

    await waitFor(() => expect(result.current.isLoaded).toBe(true))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.current.profile).toBeNull()
    expect(result.current.isSignedIn).toBe(false)
  })

  it("does not fetch while Clerk is still restoring the session", async () => {
    useAuth.mockReturnValue({ isSignedIn: false, isLoaded: false })
    const { result } = renderHook(() => useAuthProfile(), { wrapper })

    await waitFor(() => expect(result.current.isLoaded).toBe(false))
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("signed in", () => {
  it("loads the app's own profile from /api/auth/me", async () => {
    signedIn("user_2abc")
    fetchMock.mockResolvedValue(jsonResponse(PROFILE))

    const { result } = renderHook(() => useAuthProfile(), { wrapper })

    await waitFor(() => expect(result.current.profile).not.toBeNull())
    expect(result.current.profile).toEqual(PROFILE)
    expect(result.current.error).toBeNull()
    // Exactly one request: a successful load never retries.
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/me", expect.objectContaining({ credentials: "include" }))
  })

  it("does not retry a 401: an unauthenticated response is terminal, not transient", async () => {
    // A 401 means Clerk no longer backs this session (expired/revoked/absent
    // user); repeating the identical request cannot fix that. The server
    // provisions a missing profile on the spot, so a 401 is never the
    // "webhook has not landed" transient it once signalled.
    vi.useFakeTimers()
    signedIn("user_2abc")
    fetchMock.mockResolvedValue(jsonResponse({ error: "Unauthorized" }, 401))

    const { result } = renderHook(() => useAuthProfile(), { wrapper })
    await flush()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    // Deterministic terminal state, not a pending loop and not a stale profile.
    // Clerk still reports signed-in, so a backend 401 is surfaced deliberately
    // as an explicit session-expired state (never an automatic sign-out).
    expect(result.current.isProfilePending).toBe(false)
    expect(result.current.profile).toBeNull()
    expect(result.current.sessionExpired).toBe(true)
    expect(result.current.error).toMatch(/session has expired/i)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    await flush()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result.current.profile).toBeNull()
    expect(result.current.isProfilePending).toBe(false)
  })

  it("does not mark the session expired on a 403 (authorization is not authentication)", async () => {
    signedIn("user_2abc")
    fetchMock.mockResolvedValue(jsonResponse({ error: "Forbidden" }, 403))

    const { result } = renderHook(() => useAuthProfile(), { wrapper })

    await waitFor(() => expect(result.current.isProfilePending).toBe(false))
    expect(result.current.sessionExpired).toBe(false)
    expect(result.current.error).toBe("Forbidden")
    expect(result.current.profile).toBeNull()
  })

  it("clears profile and expired state when Clerk transitions to signed-out (expiration)", async () => {
    signedIn("user_2abc")
    fetchMock.mockResolvedValue(jsonResponse(PROFILE))
    const { result, rerender } = renderHook(() => useAuthProfile(), { wrapper })

    await waitFor(() => expect(result.current.profile).toEqual(PROFILE))
    const callsBefore = fetchMock.mock.calls.length

    // Session ends: Clerk reports signed-out. No stale profile may remain
    // visible, no new profile fetch may fire, and the expired flag resets.
    signedIn(null)
    rerender()

    await waitFor(() => expect(result.current.isSignedIn).toBe(false))
    expect(result.current.profile).toBeNull()
    expect(result.current.sessionExpired).toBe(false)
    expect(result.current.isProfilePending).toBe(false)
    expect(fetchMock.mock.calls.length).toBe(callsBefore)
  })

  it("retries a transient 503 a bounded number of times, then surfaces the error", async () => {
    vi.useFakeTimers()
    signedIn("user_2abc")
    // Fresh Response per attempt: a reused body's stream is consumed by the
    // first read, which is not how real fetches behave.
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse({ error: "Service unavailable" }, 503)))

    const { result } = renderHook(() => useAuthProfile(), { wrapper })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    await flush()

    // One initial attempt plus each backoff step (400+800+1600+3200ms), and no
    // more: bounded, never polling forever.
    expect(fetchMock.mock.calls.length).toBe(5)
    expect(result.current.isProfilePending).toBe(false)
    expect(result.current.error).toBe("Service unavailable")
    expect(result.current.sessionExpired).toBe(false)
    expect(result.current.profile).toBeNull()
  })

  it("retries a network failure a bounded number of times, then surfaces the error", async () => {
    vi.useFakeTimers()
    signedIn("user_2abc")
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))

    const { result } = renderHook(() => useAuthProfile(), { wrapper })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    await flush()

    expect(fetchMock.mock.calls.length).toBe(5)
    expect(result.current.isProfilePending).toBe(false)
    expect(result.current.error).toBe("Failed to fetch")
    expect(result.current.sessionExpired).toBe(false)
    expect(result.current.profile).toBeNull()
  })

  it("surfaces a real failure as an error once bounded retries are exhausted", async () => {
    vi.useFakeTimers()
    signedIn("user_2abc")
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse({ error: "Database unavailable" }, 500)))

    const { result } = renderHook(() => useAuthProfile(), { wrapper })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    await flush()

    expect(fetchMock.mock.calls.length).toBe(5)
    expect(result.current.error).toBe("Database unavailable")
    expect(result.current.profile).toBeNull()
    expect(result.current.isProfilePending).toBe(false)
  })

  it("re-reads on demand", async () => {
    signedIn("user_2abc")
    fetchMock.mockResolvedValue(jsonResponse(PROFILE))

    const { result } = renderHook(() => useAuthProfile(), { wrapper })
    await waitFor(() => expect(result.current.profile).not.toBeNull())
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await act(async () => {
      result.current.refresh()
    })

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
  })
})

describe("updateProfile", () => {
  it("sends a PATCH to /api/auth/me and adopts the stored result", async () => {
    signedIn("user_2abc")
    fetchMock.mockResolvedValueOnce(jsonResponse(PROFILE))

    const { result } = renderHook(() => useAuthProfile(), { wrapper })
    await waitFor(() => expect(result.current.profile).not.toBeNull())

    const updated: AuthProfile = { ...PROFILE, fullName: "Ada King", collegeName: "King's College" }
    fetchMock.mockResolvedValueOnce(jsonResponse(updated))

    let saved: AuthProfile | undefined
    await act(async () => {
      saved = await result.current.updateProfile({
        fullName: "Ada King",
        collegeName: "King's College",
      })
    })

    const [, init] = fetchMock.mock.calls[1]
    expect(init.method).toBe("PATCH")
    expect(JSON.parse(init.body)).toEqual({ fullName: "Ada King", collegeName: "King's College" })
    // What the server kept, not what was submitted: a rejected edit must not
    // leave the UI showing a value the database never accepted.
    expect(saved).toEqual(updated)
    expect(result.current.profile).toEqual(updated)
  })

  it("keeps the old profile when the write fails, and surfaces the error", async () => {
    signedIn("user_2abc")
    fetchMock.mockResolvedValueOnce(jsonResponse(PROFILE))

    const { result } = renderHook(() => useAuthProfile(), { wrapper })
    await waitFor(() => expect(result.current.profile).not.toBeNull())

    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "Name must be 120 characters or fewer" }, 400))

    await act(async () => {
      await expect(
        result.current.updateProfile({ fullName: "x".repeat(200) }),
      ).rejects.toThrow(/120 characters/)
    })

    // Losing the edit on failure would silently revert what the user just typed.
    expect(result.current.profile).toEqual(PROFILE)
  })
})

describe("account switching", () => {
  const PROFILE_B: AuthProfile = { ...PROFILE, clerkUserId: "user_9xyz", userId: "clyxyz789", fullName: "Ben Bitdiddle" }

  it("clears the previous profile immediately when the Clerk user changes", async () => {
    signedIn("user_2abc")
    fetchMock.mockResolvedValueOnce(jsonResponse(PROFILE))
    const { result, rerender } = renderHook(() => useAuthProfile(), { wrapper })
    await waitFor(() => expect(result.current.profile).toEqual(PROFILE))

    // B's fetch stays in flight; A's profile must not remain visible meanwhile.
    let resolveB: (r: Response) => void = () => {}
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => { resolveB = resolve }))
    signedIn("user_9xyz")
    rerender()

    await waitFor(() => expect(result.current.profile).toBeNull())
    expect(result.current.isProfilePending).toBe(true)

    await act(async () => { resolveB(jsonResponse(PROFILE_B)) })
    await waitFor(() => expect(result.current.profile).toEqual(PROFILE_B))
  })

  it("ignores a PATCH response that resolves after an account switch", async () => {
    signedIn("user_2abc")
    fetchMock.mockResolvedValueOnce(jsonResponse(PROFILE))
    const { result, rerender } = renderHook(() => useAuthProfile(), { wrapper })
    await waitFor(() => expect(result.current.profile).toEqual(PROFILE))

    let resolvePatch: (r: Response) => void = () => {}
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => { resolvePatch = resolve }))
    let patchPromise!: Promise<AuthProfile>
    act(() => { patchPromise = result.current.updateProfile({ fullName: "Ada King" }) })

    fetchMock.mockResolvedValueOnce(jsonResponse(PROFILE_B))
    signedIn("user_9xyz")
    rerender()
    await waitFor(() => expect(result.current.profile).toEqual(PROFILE_B))

    await act(async () => { resolvePatch(jsonResponse({ ...PROFILE, fullName: "Ada King" })) })
    await patchPromise
    // The stale PATCH result for A must not overwrite B's profile.
    expect(result.current.profile).toEqual(PROFILE_B)
  })

  it("removes user-specific cached queries on sign-out but keeps public ones", async () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(["public", "resources", "courses", {}], ["catalog"])
    queryClient.setQueryData(["user", "orders"], ["order-1"])
    const qcWrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <AuthProvider>{children}</AuthProvider>
      </QueryClientProvider>
    )
    signedIn("user_2abc")
    fetchMock.mockResolvedValueOnce(jsonResponse(PROFILE))
    const { result, rerender } = renderHook(() => useAuthProfile(), { wrapper: qcWrapper })
    await waitFor(() => expect(result.current.profile).toEqual(PROFILE))

    signedIn(null)
    rerender()
    await waitFor(() => expect(result.current.profile).toBeNull())

    expect(queryClient.getQueryData(["user", "orders"])).toBeUndefined()
    expect(queryClient.getQueryData(["public", "resources", "courses", {}])).toEqual(["catalog"])
    queryClient.clear()
  })
})

describe("backend 401s from queries while Clerk reports signed-in", () => {
  function Probe() {
    const { sessionExpired } = useAuthProfile()
    const qa = useQuery({ queryKey: ["user", "a"], queryFn: () => apiJson("/user-a") })
    useQuery({ queryKey: ["user", "b"], queryFn: () => apiJson("/user-b") })
    return (
      <p>
        {sessionExpired ? "SESSION_EXPIRED" : "SESSION_OK"}:{qa.isError ? "QUERY_ERROR" : "QUERY_PENDING"}
      </p>
    )
  }

  function renderProbe() {
    return render(
      <QueryClientProvider client={createQueryClient()}>
        <AuthProvider>
          <Probe />
        </AuthProvider>
      </QueryClientProvider>,
    )
  }

  it("marks the session expired exactly once for simultaneous query 401s, without signing out or reloading", async () => {
    signedIn("user_2abc")
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/api/auth/me")) return Promise.resolve(jsonResponse(PROFILE))
      return Promise.resolve(jsonResponse({ error: "Unauthorized" }, 401))
    })
    renderProbe()

    await waitFor(() => expect(screen.getByText(/SESSION_EXPIRED:QUERY_ERROR/)).toBeInTheDocument())
    // The identity probe ran once: recovery is a state, not a reload loop,
    // and no sign-out was attempted (the Clerk mock has no signOut at all —
    // calling it would have thrown).
    const meCalls = fetchMock.mock.calls.filter(([url]) => String(url).includes("/api/auth/me"))
    expect(meCalls).toHaveLength(1)
  })

  it("does not mark the session expired when queries fail with 403", async () => {
    signedIn("user_2abc")
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/api/auth/me")) return Promise.resolve(jsonResponse(PROFILE))
      return Promise.resolve(jsonResponse({ error: "Forbidden" }, 403))
    })
    renderProbe()

    await waitFor(() => expect(screen.getByText(/SESSION_OK:QUERY_ERROR/)).toBeInTheDocument())
  })
})

describe("provider contract", () => {
  it("refuses to be used outside the provider", () => {
    expect(() => renderHook(() => useAuthProfile())).toThrow(/inside <AuthProvider>/)
  })
})
