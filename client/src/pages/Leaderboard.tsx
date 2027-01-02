import { useState, type FormEvent } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useSearchParams } from "react-router-dom"

import { getBoard, getBoardProfile, saveBoardProfile, type BoardProfile } from "@/lib/quizzes"

export function Leaderboard() {
  const [params] = useSearchParams()
  const quizId = params.get("quizId")
  const courseId = params.get("courseId")
  const [period, setPeriod] = useState<"week" | "all">("week")
  const path = quizId
    ? `/api/leaderboards/quiz/${encodeURIComponent(quizId)}`
    : courseId
      ? `/api/leaderboards/course/${encodeURIComponent(courseId)}`
      : `/api/leaderboards?period=${period}`

  const board = useQuery({ queryKey: ["user", "board", path], queryFn: () => getBoard(path) })
  const profile = useQuery({ queryKey: ["user", "board-profile"], queryFn: getBoardProfile })

  return (
    <main className="mx-auto min-h-[65vh] max-w-2xl px-4 py-10">
      <h1 className="text-2xl font-semibold">{quizId ? "Quiz" : courseId ? "Course" : "Global"} leaderboard</h1>
      {!quizId && !courseId && (
        <div className="mt-3 flex gap-3 text-sm">
          {(["week", "all"] as const).map((value) => (
            <button key={value} type="button" aria-pressed={period === value} className={period === value ? "font-semibold underline" : ""} onClick={() => setPeriod(value)}>
              {value === "week" ? "This week" : "All time"}
            </button>
          ))}
        </div>
      )}

      {board.isLoading && <p className="mt-6" role="status">Loading…</p>}
      {board.isError && <p className="mt-6 text-red-700" role="alert">{board.error.message}</p>}
      {board.data?.me && <p className="mt-4 text-sm">Your rank: {board.data.me.rank} ({board.data.me.points} pts)</p>}
      {board.data?.items.length === 0 && <p className="mt-6">No one is on this board yet.</p>}
      <ol className="mt-4 divide-y rounded-2xl border bg-white text-black">
        {board.data?.items.map((row) => (
          <li key={row.rank} className={`flex justify-between gap-3 p-3 text-sm ${row.isMe ? "font-semibold" : ""}`}>
            <span>{row.rank}. {row.displayName}</span>
            <span className="tabular-nums">{row.points} pts · {row.timeSeconds}s</span>
          </li>
        ))}
      </ol>

      {profile.isSuccess && <ProfileForm initial={profile.data.profile} />}
    </main>
  )
}

function ProfileForm({ initial }: { initial: BoardProfile | null }) {
  const client = useQueryClient()
  const [displayName, setDisplayName] = useState(initial?.displayName ?? "")
  const [isVisible, setIsVisible] = useState(initial?.isVisible ?? false)
  const [message, setMessage] = useState<string | null>(null)

  async function save(event: FormEvent) {
    event.preventDefault()
    setMessage(null)
    try {
      await saveBoardProfile({ displayName, isVisible })
      await client.invalidateQueries({ queryKey: ["user"] })
      setMessage("Saved.")
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not save.")
    }
  }

  return (
    <form onSubmit={(event) => void save(event)} className="mt-8 space-y-3 rounded-2xl border bg-white p-4 text-sm text-black">
      <label className="block">
        Display name
        <input className="mt-1 block w-full rounded-xl border px-3 py-2" value={displayName} minLength={3} maxLength={24} required onChange={(event) => setDisplayName(event.target.value)} />
      </label>
      <label className="flex gap-2">
        <input type="checkbox" checked={isVisible} onChange={(event) => setIsVisible(event.target.checked)} />
        Show me on leaderboards
      </label>
      <button type="submit" className="rounded-full bg-[#171918] px-4 py-2 font-semibold text-white">Save</button>
      {message && <p role="status">{message}</p>}
    </form>
  )
}
