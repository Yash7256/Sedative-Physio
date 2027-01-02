import { useCallback, useEffect, useRef, useState } from "react"
import { Link, useParams } from "react-router-dom"

import { startAttempt, submitAttempt, type AttemptResult, type StartedAttempt } from "@/lib/quizzes"

const button = "rounded-full bg-[#171918] px-5 py-3 text-sm font-semibold text-white disabled:opacity-60"

export function Quiz() {
  const { quizId = "" } = useParams()
  const [attempt, setAttempt] = useState<StartedAttempt | null>(null)
  const [result, setResult] = useState<AttemptResult | null>(null)
  const [selected, setSelected] = useState<Record<string, string[]>>({})
  const [secondsLeft, setSecondsLeft] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const selectedRef = useRef(selected)
  selectedRef.current = selected

  async function start() {
    setBusy(true)
    setError(null)
    try {
      const started = await startAttempt(quizId)
      setSelected({})
      setResult(null)
      setSecondsLeft(started.secondsLeft)
      setAttempt(started)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the quiz.")
    } finally {
      setBusy(false)
    }
  }

  const submit = useCallback(async () => {
    if (!attempt) return
    setBusy(true)
    setError(null)
    try {
      const answers = Object.entries(selectedRef.current)
        .filter(([, optionIds]) => optionIds.length > 0)
        .map(([questionId, optionIds]) => ({ questionId, optionIds }))
      setResult(await submitAttempt(attempt.attemptId, answers))
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit. Please try again.")
    } finally {
      setBusy(false)
    }
  }, [attempt])

  useEffect(() => {
    if (!attempt || result) return
    const endsAt = Date.now() + attempt.secondsLeft * 1000
    const timer = setInterval(() => {
      const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000))
      setSecondsLeft(left)
      if (left === 0) {
        clearInterval(timer)
        void submit()
      }
    }, 500)
    return () => clearInterval(timer)
  }, [attempt, result, submit])

  function choose(questionId: string, optionId: string, multiple: boolean) {
    setSelected((current) => {
      const picked = current[questionId] ?? []
      const next = !multiple
        ? [optionId]
        : picked.includes(optionId)
          ? picked.filter((id) => id !== optionId)
          : [...picked, optionId]
      return { ...current, [questionId]: next }
    })
  }

  return (
    <main className="mx-auto min-h-[65vh] max-w-2xl px-4 py-10">
      {error && <p role="alert" className="mb-4 text-red-700">{error}</p>}

      {!attempt && (
        <>
          <h1 className="text-2xl font-semibold">Ready?</h1>
          <p className="mt-2 text-sm">The timer starts now and keeps running if you leave. Only your first attempt counts on the leaderboard.</p>
          <button type="button" className={`mt-6 ${button}`} disabled={busy} onClick={() => void start()}>
            Start or resume quiz
          </button>
          <p className="mt-4 text-sm">
            <Link to={`/leaderboard?quizId=${quizId}`} className="underline">
              View leaderboard and set your display name
            </Link>
          </p>
        </>
      )}

      {attempt && !result && (
        <>
          <h1 className="text-2xl font-semibold">{attempt.title}</h1>
          <p className="sticky top-20 mt-2 inline-block rounded-full border bg-white px-3 py-1 text-sm tabular-nums text-black">
            {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, "0")} left
          </p>
          {attempt.questions.map((question, index) => (
            <fieldset key={question.id} className="mt-6 rounded-2xl border bg-white p-4 text-black">
              <legend className="px-1 text-xs">Question {index + 1} · {question.points} pt</legend>
              <p className="font-medium">{question.text}</p>
              {question.type === "MULTIPLE_CHOICE" && <p className="text-xs">Select all that apply.</p>}
              {question.options.map((option) => (
                <label key={option.id} className="mt-2 flex gap-2 text-sm">
                  <input
                    type={question.type === "MULTIPLE_CHOICE" ? "checkbox" : "radio"}
                    name={question.id}
                    checked={selected[question.id]?.includes(option.id) ?? false}
                    onChange={() => choose(question.id, option.id, question.type === "MULTIPLE_CHOICE")}
                  />
                  {option.text}
                </label>
              ))}
            </fieldset>
          ))}
          <button type="button" className={`mt-6 ${button}`} disabled={busy} onClick={() => void submit()}>
            {busy ? "Submitting…" : "Submit"}
          </button>
        </>
      )}

      {result && (
        <>
          <h1 className="text-2xl font-semibold">
            {result.score}/{result.maxScore} · {result.passed ? "Passed" : "Not passed"}
          </h1>
          <Link to={`/leaderboard?quizId=${result.quizId}`} className="mt-2 inline-block text-sm underline">
            Quiz leaderboard
          </Link>
          {result.questions.map((question) => (
            <section key={question.id} className="mt-6 rounded-2xl border bg-white p-4 text-black">
              <p className="font-medium">{question.text}</p>
              <ul className="mt-2 text-sm">
                {question.options.map((option) => (
                  <li key={option.id}>
                    {option.isCorrect ? "✓" : "•"} {option.text}
                    {question.selectedOptionIds.includes(option.id) ? " (your answer)" : ""}
                  </li>
                ))}
              </ul>
              {question.explanation && <p className="mt-2 text-sm text-gray-600">{question.explanation}</p>}
            </section>
          ))}
          <button type="button" className={`mt-6 ${button}`} disabled={busy} onClick={() => void start()}>
            Practise again
          </button>
        </>
      )}
    </main>
  )
}
