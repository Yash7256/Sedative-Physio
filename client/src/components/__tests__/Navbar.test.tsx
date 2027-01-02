import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, describe, expect, it, vi } from "vitest"

import { Navbar } from "../Navbar"

/**
 * Profile notifications and session controls depend on whether Clerk reports
 * an active session.
 */
const clerk = vi.hoisted(() => ({ isSignedIn: false, signOut: vi.fn(() => Promise.resolve()) }))

vi.mock("@clerk/clerk-react", () => ({
  useAuth: () => ({
    isLoaded: true,
    isSignedIn: clerk.isSignedIn,
    userId: clerk.isSignedIn ? "user_test" : undefined,
  }),
  // The user object is what supplies the avatar, so it has to be present in the
  // same shape as the real one — a partial mock here renders a fallback avatar
  // and the link assertion would pass for the wrong reason.
  useUser: () => ({
    isLoaded: true,
    isSignedIn: clerk.isSignedIn,
    user: clerk.isSignedIn
      ? {
          fullName: "Test User",
          imageUrl: "https://img.test/avatar.png",
          primaryEmailAddress: { emailAddress: "test@example.com" },
        }
      : null,
  }),
  useClerk: () => ({ signOut: clerk.signOut }),
  // Mirrors the real components: a conditional render with no DOM wrapper of
  // its own, so the navbar's flex gaps are unaffected.
  SignedIn: ({ children }: { children: React.ReactNode }) => (clerk.isSignedIn ? <>{children}</> : null),
  SignedOut: ({ children }: { children: React.ReactNode }) => (clerk.isSignedIn ? null : <>{children}</>),
  SignInButton: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SignUpButton: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

// The profile round trip has its own coverage in `auth.test.tsx`; stubbing it
// keeps this focused on which controls the navbar chooses to render. The
// real `useLogout` is kept (via importOriginal) so the shared logout policy
// is exercised against the mocked Clerk `signOut` above, not a stub of it.
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>()
  return {
    ...actual,
    useAuthProfile: () => ({
      profile: { fullName: "Test User", email: "test@example.com" },
      isProfilePending: false,
      error: null,
      sessionExpired: false,
    }),
  }
})

function renderNavbar() {
  return render(
    <MemoryRouter>
      <Navbar />
    </MemoryRouter>,
  )
}

/** Starts away from home so logout navigation is observable. */
function renderNavbarWithRoutes() {
  return render(
    <MemoryRouter initialEntries={["/account"]}>
      <Routes>
        <Route path="/" element={<p>Public home</p>} />
        <Route path="/account" element={<Navbar />} />
      </Routes>
    </MemoryRouter>,
  )
}

const notificationButton = () => screen.queryByRole("button", { name: "Notifications" })
const themeToggle = () => screen.queryByRole("button", { name: /switch to (dark|light) mode/i })

afterEach(() => {
  clerk.isSignedIn = false
  clerk.signOut.mockClear()
})

describe("navbar session-aware actions", () => {
  it("offers sign-in while signed out, but no account-only actions", () => {
    clerk.isSignedIn = false
    renderNavbar()

    expect(screen.getByRole("button", { name: /sign in/i })).toBeInTheDocument()
    expect(themeToggle()).toBeInTheDocument()

    expect(notificationButton()).not.toBeInTheDocument()
  })

  it("offers a sign-up button while signed out, and none while signed in", () => {
    clerk.isSignedIn = false
    const view = renderNavbar()

    expect(screen.getByRole("button", { name: /sign ?up/i })).toBeInTheDocument()

    view.unmount()
    clerk.isSignedIn = true
    renderNavbar()
    expect(screen.queryByRole("button", { name: /sign ?up/i })).not.toBeInTheDocument()
  })

  it("opens and closes the mobile menu from the menu button", async () => {
    clerk.isSignedIn = false
    renderNavbar()

    const menuButton = screen.getByRole("button", { name: /open menu/i })
    expect(menuButton).toHaveAttribute("aria-expanded", "false")

    await userEvent.click(menuButton)
    expect(screen.getByRole("button", { name: /close menu/i })).toHaveAttribute("aria-expanded", "true")
    // Panel links appear (in addition to the desktop centre links).
    expect(screen.getAllByRole("link", { name: "Courses" }).length).toBeGreaterThan(1)

    await userEvent.click(screen.getByRole("button", { name: /close menu/i }))
    expect(screen.getByRole("button", { name: /open menu/i })).toHaveAttribute("aria-expanded", "false")
  })

  it("adds the notification icon once signed in", () => {
    clerk.isSignedIn = true
    renderNavbar()

    expect(notificationButton()).toBeInTheDocument()
    expect(themeToggle()).toBeInTheDocument()

    expect(screen.queryByRole("button", { name: /sign in/i })).not.toBeInTheDocument()
  })

  it("links the signed-in avatar to the account page", () => {
    clerk.isSignedIn = true
    renderNavbar()

    // The avatar is the signed-in shortcut to the account page; if it silently
    // stops pointing at /account the shortcut breaks even though the URL is
    // reachable directly.
    expect(screen.getByRole("link", { name: /view your profile/i })).toHaveAttribute("href", "/account")
  })

  it("signs out on request", async () => {
    clerk.isSignedIn = true
    renderNavbar()

    await userEvent.click(screen.getByRole("button", { name: "Sign out" }))
    expect(clerk.signOut).toHaveBeenCalled()
  })

  it("shows exactly one sign-out control, visible at every breakpoint, while signed in", () => {
    clerk.isSignedIn = true
    renderNavbar()

    // One control for all widths: a `hidden`/`sm:hidden` variant pair would
    // duplicate the accessible name, and `hidden sm:block` (the old classes)
    // left mobile with no logout at all.
    const controls = screen.getAllByRole("button", { name: "Sign out" })
    expect(controls).toHaveLength(1)
    expect(controls[0]?.className).not.toMatch(/(^|\s)(sm:)?hidden(\s|$)/)
  })

  it("offers no sign-out control while signed out", () => {
    clerk.isSignedIn = false
    renderNavbar()

    expect(screen.queryByRole("button", { name: "Sign out" })).not.toBeInTheDocument()
  })

  it("navigates home after a successful sign-out", async () => {
    clerk.isSignedIn = true
    clerk.signOut.mockResolvedValue(undefined)
    renderNavbarWithRoutes()

    await userEvent.click(screen.getByRole("button", { name: "Sign out" }))

    await waitFor(() => expect(screen.getByText("Public home")).toBeInTheDocument())
    expect(clerk.signOut).toHaveBeenCalledTimes(1)
  })

  it("stays put and reports the failure when sign-out rejects", async () => {
    clerk.isSignedIn = true
    clerk.signOut.mockRejectedValueOnce(new Error("Clerk unavailable"))
    renderNavbarWithRoutes()

    await userEvent.click(screen.getByRole("button", { name: "Sign out" }))

    // Same policy as Account: a failed sign-out must not pretend the user
    // logged out — no navigation, an accessible error, still signed in.
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(/could not sign out/i),
    )
    expect(screen.queryByText("Public home")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument()
    expect(clerk.signOut).toHaveBeenCalledTimes(1)
  })
})
