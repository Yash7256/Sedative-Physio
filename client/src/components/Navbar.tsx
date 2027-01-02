import { useEffect, useState } from "react"
import { Bell, Menu, Moon, Sun, X } from "lucide-react"
import { SignedIn, SignedOut, SignUpButton } from "@clerk/clerk-react"
import { Link } from "react-router-dom"
import { UserNav } from "./UserNav"

const navItems = [
  { label: "Courses", to: "/resources" },
  { label: "Resources", to: "/resources" },
  { label: "About", to: "/about" },
  { label: "Resources", to: "/resources" },
  { label: "Contact", to: "/contact" },
]
const themeKey = "sedative-physio-theme"

export function Navbar() {
  const [isDark, setIsDark] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => {
    const savedTheme = localStorage.getItem(themeKey)
    const shouldUseDark = savedTheme ? savedTheme === "dark" : false
    document.documentElement.classList.toggle("dark", shouldUseDark)
    setIsDark(shouldUseDark)
  }, [])

  function toggleTheme() {
    const next = !isDark
    document.documentElement.classList.toggle("dark", next)
    localStorage.setItem(themeKey, next ? "dark" : "light")
    setIsDark(next)
  }

  return (
    <header className="site-header relative z-30 border-b border-border bg-background">
      <nav className="mx-auto flex h-16 w-full max-w-[1400px] items-center px-5 sm:h-20 min-[768px]:px-12">
        {/* Left – wordmark */}
        <Link
          to="/"
          className="site-nav-link font-display shrink-0 text-left text-[13px] font-bold tracking-[-.04em] sm:text-lg"
        >
          Sedative Physio
        </Link>

        <div className="flex-1" aria-hidden="true" />

        {/* Centre – nav links */}
        <div className="hidden items-center gap-7 md:flex">
          {navItems.map((item) => (
            <Link
              key={item.label}
              to={item.to}
              className="site-nav-link text-sm transition-opacity hover:opacity-55"
            >
              {item.label}
            </Link>
          ))}
        </div>

        <div className="flex-1" aria-hidden="true" />

        {/* Right – actions */}
        <div className="flex items-center gap-3 sm:gap-4">
          <UserNav />
          <SignedOut>
            <SignUpButton mode="modal">
              <button
                type="button"
                className="inline-flex h-9 items-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF] focus-visible:ring-offset-2"
              >
                Sign up
              </button>
            </SignUpButton>
          </SignedOut>

          <SignedIn>
            <button type="button" aria-label="Notifications" title="Notifications" className="site-nav-link">
              <Bell className="size-[18px]" />
            </button>
          </SignedIn>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={`Switch to ${isDark ? "light" : "dark"} mode`}
            title={`Switch to ${isDark ? "light" : "dark"} mode`}
            className="theme-toggle hidden size-9 place-items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF] md:grid"
          >
            {isDark ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
          </button>

          <button
            type="button"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            onClick={() => setMenuOpen((open) => !open)}
            className="site-nav-link grid size-9 place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF] md:hidden"
          >
            {menuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>
      </nav>

      {menuOpen && (
        <div id="mobile-menu" className="border-t border-border bg-background md:hidden">
          <nav aria-label="Mobile" className="mx-auto flex max-w-[1400px] flex-col gap-1 px-5 py-4">
            {navItems.map((item) => (
              <Link
                key={item.label}
                to={item.to}
                onClick={() => setMenuOpen(false)}
                className="site-nav-link rounded-lg px-3 py-2.5 text-base font-medium transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF]"
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
      )}
    </header>
  )
}
