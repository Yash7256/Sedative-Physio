import { useQuery } from "@tanstack/react-query"
import { Navigate } from "react-router-dom"

import { getPublicQuiz } from "@/lib/quizzes"

/** Stable link to share: sends the visitor to the current public quiz. */
export function PublicQuiz() {
  const quiz = useQuery({ queryKey: ["user", "public-quiz"], queryFn: getPublicQuiz })
  if (quiz.data) return <Navigate to={`/quiz/${quiz.data.quizId}`} replace />
  return (
    <main className="mx-auto min-h-[65vh] max-w-2xl px-4 py-10">
      {quiz.isError ? <p role="alert">{quiz.error.message}</p> : <p role="status">Loading…</p>}
    </main>
  )
}
