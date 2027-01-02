import { useEffect, useState, type FormEvent } from "react"
import { SignInButton, useAuth } from "@clerk/clerk-react"
import { useSearchParams, Link } from "react-router-dom"
import { useQuery } from "@tanstack/react-query"
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Check,
  CircleUserRound,
  GraduationCap,
  LoaderCircle,
  LogOut,
  Mail,
  PencilLine,
  Save,
  ShieldCheck,
  X,
} from "lucide-react"
import posthog from "posthog-js"

import { apiJson } from "@/lib/api"
import { useAuthProfile, useLogout } from "@/lib/auth"

type OwnedCourse = {
  id: string
  startsAt: string
  expiresAt: string | null
  course: {
    id: string
    slug: string
    title: string
    thumbnail: string | null
    shortDescription: string | null
  }
}

function displayName(value: string | null | undefined): string {
  const name = value?.trim()
  return name ? name.split(/\s+/)[0] : "there"
}

function initials(value: string | null | undefined): string {
  const parts = value?.trim().split(/\s+/).filter(Boolean) ?? []
  if (parts.length === 0) return "U"
  return parts.slice(0, 2).map((part) => part[0]?.toUpperCase()).join("")
}

export function Account() {
  const { isLoaded, isSignedIn } = useAuth()
  const [searchParams] = useSearchParams()
  const { profile, isProfilePending, error, updateProfile } = useAuthProfile()
  const { signOutAndLeave, logoutError } = useLogout()
  const [isEditingProfile, setIsEditingProfile] = useState(false)
  const [fullName, setFullName] = useState("")
  const [collegeName, setCollegeName] = useState("")
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const myCourses = useQuery({
    queryKey: ["user", "my-courses"],
    queryFn: () => apiJson<{ items: OwnedCourse[] }>("/api/payments/my-courses"),
    enabled: isSignedIn,
  })

  useEffect(() => {
    setFullName(profile?.fullName ?? "")
    setCollegeName(profile?.collegeName ?? "")
  }, [profile?.fullName, profile?.collegeName])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaveError(null)
    setSaving(true)
    try {
      await updateProfile({ fullName: fullName.trim(), collegeName: collegeName.trim() })
      setIsEditingProfile(false)
      posthog.capture("profile_updated")
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Could not save your profile.")
    } finally {
      setSaving(false)
    }
  }

  function cancelEdit() {
    setFullName(profile?.fullName ?? "")
    setCollegeName(profile?.collegeName ?? "")
    setSaveError(null)
    setIsEditingProfile(false)
  }

  if (!isLoaded) return null

  if (!isSignedIn) {
    return (
      <section className="mx-auto flex min-h-[65vh] max-w-xl flex-col items-center justify-center gap-5 px-6 text-center">
        <div className="grid size-14 place-items-center rounded-2xl bg-[#eef0ed] text-[#313734]">
          <ShieldCheck className="size-7" aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">Your learning dashboard</h1>
        <p className="max-w-sm text-sm leading-6 text-[#686a6b]">Sign in to manage your profile and see the courses assigned to your account.</p>
        <SignInButton mode="modal">
          <button type="button" className="rounded-full bg-[#111214] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#303234] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1683f6] focus-visible:ring-offset-2">
            Sign in to continue
          </button>
        </SignInButton>
      </section>
    )
  }

  if (isProfilePending && !profile) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center gap-3 text-sm text-[#686a6b]" role="status">
        <LoaderCircle className="size-5 animate-spin" aria-hidden="true" /> Loading your dashboard…
      </div>
    )
  }

  const courses = myCourses.data?.items ?? []
  const profileComplete = Boolean(profile?.fullName?.trim() && profile?.collegeName?.trim())
  const firstName = displayName(profile?.fullName)
  const purchaseType = searchParams.get("type")

  return (
    <main className="account-page min-h-[75vh] bg-[#f7f8f6] px-4 py-8 text-[#171918] sm:px-6 sm:py-12 lg:px-8">
      <div className="mx-auto max-w-6xl">
        <header className="flex flex-col justify-between gap-5 sm:flex-row sm:items-center">
          <div className="flex items-center gap-4">
            <div className="grid size-14 shrink-0 place-items-center rounded-2xl bg-[#e5e9e4] text-lg font-semibold text-[#344239]" aria-hidden="true">
              {initials(profile?.fullName)}
            </div>
            <div>
              <p className="text-sm font-medium text-[#68716b]">Your account</p>
              <h1 className="mt-0.5 text-2xl font-semibold tracking-[-.035em] sm:text-3xl">Welcome back, {firstName}</h1>
              <p className="mt-1 text-sm text-[#747a75]">Your courses and account details, all in one place.</p>
            </div>
          </div>
          <Link to="/resources" className="inline-flex min-h-11 items-center justify-center gap-2 self-start rounded-full bg-[#171918] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#343735] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1683f6] focus-visible:ring-offset-2 sm:self-auto">
            Explore resources <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </header>

        {(error || logoutError) && (
          <p role="alert" className="mt-6 flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> {error ?? logoutError}
          </p>
        )}

        {searchParams.get("purchase") === "success" && (
          <p role="status" className="mt-6 flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            <Check className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {purchaseType === "webinar"
              ? "Registration confirmed. Your webinar registration has been added to this account."
              : "Purchase confirmed. Your course access has been added to this account."}
          </p>
        )}

        <section aria-label="Account summary" className="mt-8 grid gap-3 sm:grid-cols-3">
          <article className="rounded-2xl border border-[#e5e8e4] bg-white p-5 shadow-[0_2px_12px_rgba(20,30,22,.025)]">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-medium text-[#69716b]">My courses</p>
              <span className="grid size-9 place-items-center rounded-xl bg-[#eef3ee] text-[#42614b]"><BookOpen className="size-4" aria-hidden="true" /></span>
            </div>
            <p className="mt-4 text-3xl font-semibold tabular-nums tracking-tight">{myCourses.isLoading ? "—" : courses.length}</p>
            <p className="mt-1 text-xs text-[#7b817c]">Active course access</p>
          </article>
          <article className="rounded-2xl border border-[#e5e8e4] bg-white p-5 shadow-[0_2px_12px_rgba(20,30,22,.025)]">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-medium text-[#69716b]">Profile</p>
              <span className="grid size-9 place-items-center rounded-xl bg-[#f1f0eb] text-[#71674b]"><CircleUserRound className="size-4" aria-hidden="true" /></span>
            </div>
            <p className="mt-4 text-xl font-semibold">{profileComplete ? "Complete" : "Needs details"}</p>
            <p className="mt-1 text-xs text-[#7b817c]">Name and college information</p>
          </article>
          <article className="rounded-2xl border border-[#e5e8e4] bg-white p-5 shadow-[0_2px_12px_rgba(20,30,22,.025)]">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-medium text-[#69716b]">Email status</p>
              <span className="grid size-9 place-items-center rounded-xl bg-[#eef1f7] text-[#4e5f82]"><Mail className="size-4" aria-hidden="true" /></span>
            </div>
            <p className="mt-4 text-xl font-semibold">{profile?.emailVerified ? "Verified" : "Not verified"}</p>
            <p className="mt-1 truncate text-xs text-[#7b817c]">{profile?.email || "No email on file"}</p>
          </article>
        </section>

        <div className="mt-8 grid items-start gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(300px,.9fr)]">
          <section aria-labelledby="my-courses-title" className="rounded-3xl border border-[#e5e8e4] bg-white p-5 shadow-[0_2px_16px_rgba(20,30,22,.03)] sm:p-7">
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#edf0ec] pb-5">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[.13em] text-[#788079]">Learning</p>
                <h2 id="my-courses-title" className="mt-1 text-xl font-semibold tracking-tight">My courses</h2>
              </div>
              <Link to="/resources" className="inline-flex items-center gap-1 text-sm font-medium text-[#526b59] hover:text-[#26392b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1683f6]">
                Browse courses <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </div>

            {myCourses.isLoading ? (
              <p className="flex items-center gap-2 py-10 text-sm text-[#737a74]" role="status"><LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> Loading your courses…</p>
            ) : myCourses.isError ? (
              <p role="alert" className="mt-5 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">We couldn’t load your courses right now. Please try again shortly.</p>
            ) : courses.length ? (
              <div className="mt-4 divide-y divide-[#edf0ec]">
                {courses.map(({ id, startsAt, expiresAt, course }) => (
                  <article key={id} className="flex gap-4 py-4 first:pt-1 last:pb-1">
                    <div className="grid size-[72px] shrink-0 place-items-center overflow-hidden rounded-2xl bg-[#edf0ec] text-[#5e6e61]">
                      {course.thumbnail
                        ? <img src={course.thumbnail} alt="" width="72" height="72" loading="lazy" className="size-full object-cover" />
                        : <GraduationCap className="size-7" aria-hidden="true" />}
                    </div>
                    <div className="min-w-0 flex-1 py-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="min-w-0 text-sm font-semibold leading-5 text-[#202421]">{course.title}</h3>
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#edf5ee] px-2 py-0.5 text-[10px] font-semibold text-[#426b4b]"><Check className="size-3" aria-hidden="true" /> Access active</span>
                      </div>
                      {course.shortDescription && <p className="mt-1 line-clamp-2 text-xs leading-5 text-[#737a74]">{course.shortDescription}</p>}
                      <p className="mt-2 text-[11px] text-[#858b85]">
                        Added {new Date(startsAt).toLocaleDateString()}
                        {expiresAt ? ` · Access until ${new Date(expiresAt).toLocaleDateString()}` : " · No expiration"}
                      </p>
                      <Link to={`/course-quizzes/${course.id}`} className="mt-2 inline-block text-xs font-semibold underline">
                        Quizzes
                      </Link>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="flex flex-col items-start py-8">
                <span className="grid size-11 place-items-center rounded-2xl bg-[#f1f3f0] text-[#68736a]"><BookOpen className="size-5" aria-hidden="true" /></span>
                <h3 className="mt-4 text-sm font-semibold">Your learning starts here</h3>
                <p className="mt-1 max-w-md text-sm leading-6 text-[#737a74]">Courses you purchase will appear here with their access status.</p>
                <Link to="/resources" className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-full border border-[#d9ded9] px-4 text-sm font-semibold text-[#34483a] transition-colors hover:bg-[#f5f7f4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1683f6]">
                  Explore courses <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              </div>
            )}
          </section>

          <div className="space-y-5">
            <section aria-labelledby="profile-title" className="rounded-3xl border border-[#e5e8e4] bg-white p-5 shadow-[0_2px_16px_rgba(20,30,22,.03)] sm:p-6">
              <div className="flex items-start justify-between gap-4 border-b border-[#edf0ec] pb-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[.13em] text-[#788079]">Personal details</p>
                  <h2 id="profile-title" className="mt-1 text-lg font-semibold tracking-tight">Your profile</h2>
                </div>
                {!isEditingProfile ? (
                  <button type="button" onClick={() => { setSaveError(null); setIsEditingProfile(true) }} className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[#dfe3df] px-3 text-xs font-semibold text-[#465349] transition-colors hover:bg-[#f5f7f4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1683f6]">
                    <PencilLine className="size-3.5" aria-hidden="true" /> Edit profile
                  </button>
                ) : null}
              </div>

              {isEditingProfile ? (
                <form onSubmit={submit} className="mt-4 space-y-4">
                  {saveError && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{saveError}</p>}
                  <label htmlFor="account-email" className="block text-xs font-medium text-[#69716b]">Email
                    <input id="account-email" name="email" type="email" autoComplete="email" spellCheck={false} readOnly value={profile?.email ?? ""} className="mt-1.5 min-h-11 w-full rounded-xl border border-[#e0e4e0] bg-[#f6f7f5] px-3 text-sm font-normal text-[#626a64]" />
                  </label>
                  <label htmlFor="account-full-name" className="block text-xs font-medium text-[#69716b]">Full name
                    <input id="account-full-name" name="fullName" type="text" autoComplete="name" value={fullName} onChange={(event) => setFullName(event.target.value)} className="mt-1.5 min-h-11 w-full rounded-xl border border-[#dfe3df] bg-white px-3 text-sm font-normal text-[#202421] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1683f6]" />
                  </label>
                  <label htmlFor="account-college" className="block text-xs font-medium text-[#69716b]">College
                    <input id="account-college" name="collegeName" type="text" autoComplete="organization" value={collegeName} onChange={(event) => setCollegeName(event.target.value)} className="mt-1.5 min-h-11 w-full rounded-xl border border-[#dfe3df] bg-white px-3 text-sm font-normal text-[#202421] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1683f6]" />
                  </label>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button type="submit" disabled={saving || !profile} className="inline-flex min-h-10 items-center gap-2 rounded-full bg-[#171918] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#343735] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1683f6] focus-visible:ring-offset-2">
                      {saving ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <Save className="size-4" aria-hidden="true" />}
                      {saving ? "Saving…" : "Save changes"}
                    </button>
                    <button type="button" onClick={cancelEdit} disabled={saving} className="inline-flex min-h-10 items-center gap-2 rounded-full border border-[#dfe3df] px-4 text-sm font-medium text-[#4e5750] transition-colors hover:bg-[#f5f7f4] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1683f6]">
                      <X className="size-4" aria-hidden="true" /> Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <dl className="mt-1 divide-y divide-[#edf0ec]">
                  <div className="py-3"><dt className="text-xs text-[#858b85]">Full name</dt><dd className="mt-1 break-words text-sm font-medium text-[#252a26]">{profile?.fullName || "Add your name"}</dd></div>
                  <div className="py-3"><dt className="text-xs text-[#858b85]">Email</dt><dd className="mt-1 break-all text-sm font-medium text-[#252a26]">{profile?.email || "No email on file"}</dd></div>
                  <div className="py-3"><dt className="text-xs text-[#858b85]">College</dt><dd className="mt-1 break-words text-sm font-medium text-[#252a26]">{profile?.collegeName || "Add your college"}</dd></div>
                </dl>
              )}
            </section>

            <section aria-label="Account security" className="rounded-3xl border border-[#e5e8e4] bg-white p-5 shadow-[0_2px_16px_rgba(20,30,22,.03)] sm:p-6">
              <div className="flex items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#eef3ee] text-[#42614b]"><ShieldCheck className="size-5" aria-hidden="true" /></span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-sm font-semibold">Account security</h2>
                  <p className="mt-1 text-xs leading-5 text-[#737a74]">Your sign-in and security are managed securely through Clerk.</p>
                </div>
              </div>
              <button type="button" onClick={() => void signOutAndLeave()} className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-full border border-[#dfe3df] px-4 text-sm font-medium text-[#4e5750] transition-colors hover:bg-[#f5f7f4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1683f6]">
                <LogOut className="size-4" aria-hidden="true" /> Sign out
              </button>
            </section>
          </div>
        </div>
      </div>
    </main>
  )
}
