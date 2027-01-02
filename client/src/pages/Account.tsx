import { useEffect, useState, type FormEvent } from "react"
import { SignInButton, useAuth } from "@clerk/clerk-react"
import { AlertCircle, LoaderCircle, LogOut, Save, UserRound } from "lucide-react"
import posthog from "posthog-js"

import { useAuthProfile, useLogout } from "@/lib/auth"

export function Account() {
  const { isLoaded, isSignedIn } = useAuth()
  const { profile, isProfilePending, error, updateProfile } = useAuthProfile()
  const { signOutAndLeave, logoutError } = useLogout()
  const [fullName, setFullName] = useState("")
  const [collegeName, setCollegeName] = useState("")
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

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
      posthog.capture("profile_updated")
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Could not save your profile.")
    } finally {
      setSaving(false)
    }
  }

  if (!isLoaded) return null

  if (!isSignedIn) {
    return (
      <section className="mx-auto flex min-h-[65vh] max-w-xl flex-col items-center justify-center gap-5 px-6 text-center">
        <UserRound className="size-10 text-[#686a6b]" />
        <h1 className="text-2xl font-semibold">Your account</h1>
        <p className="text-sm text-[#686a6b]">Sign in to view and update your profile.</p>
        <SignInButton mode="modal">
          <button className="rounded-full bg-[#0b0b0c] px-6 py-3 text-sm font-medium text-white">Sign in</button>
        </SignInButton>
      </section>
    )
  }

  if (isProfilePending && !profile) {
    return <div className="flex min-h-[50vh] items-center justify-center"><LoaderCircle className="animate-spin" /></div>
  }

  return (
    <main className="mx-auto min-h-[70vh] max-w-3xl px-5 py-16 sm:px-8">
      <div className="mb-8 flex items-center gap-3">
        <UserRound className="size-7" />
        <div>
          <h1 className="text-2xl font-semibold">Your profile</h1>
          <p className="text-sm text-[#686a6b]">Manage the profile details stored with your account.</p>
        </div>
      </div>
      {(error || saveError || logoutError) && (
        <p role="alert" className="mb-5 flex items-center gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-700">
          <AlertCircle className="size-4 shrink-0" /> {saveError ?? error ?? logoutError}
        </p>
      )}
      <form onSubmit={submit} className="space-y-5 rounded-3xl border border-black/10 bg-white p-6 sm:p-8">
        <label className="block space-y-2 text-sm font-medium">
          Email
          <input aria-label="Email" readOnly value={profile?.email ?? ""} className="w-full rounded-xl border border-black/10 bg-black/[0.03] px-4 py-3 font-normal" />
        </label>
        <label className="block space-y-2 text-sm font-medium">
          Full name
          <input aria-label="Full name" value={fullName} onChange={(event) => setFullName(event.target.value)} className="w-full rounded-xl border border-black/10 px-4 py-3 font-normal" />
        </label>
        <label className="block space-y-2 text-sm font-medium">
          College
          <input aria-label="College" value={collegeName} onChange={(event) => setCollegeName(event.target.value)} className="w-full rounded-xl border border-black/10 px-4 py-3 font-normal" />
        </label>
        <div className="flex flex-wrap gap-3 pt-2">
          <button type="submit" disabled={saving || !profile} className="inline-flex items-center gap-2 rounded-full bg-[#0b0b0c] px-5 py-3 text-sm font-medium text-white disabled:opacity-50">
            {saving ? <LoaderCircle className="size-4 animate-spin" /> : <Save className="size-4" />} Save profile
          </button>
          <button type="button" onClick={() => void signOutAndLeave()} className="inline-flex items-center gap-2 rounded-full border border-black/15 px-5 py-3 text-sm font-medium">
            <LogOut className="size-4" /> Sign out
          </button>
        </div>
      </form>
    </main>
  )
}
