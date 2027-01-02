import { useQuery } from "@tanstack/react-query"
import { Link, useParams } from "react-router-dom"

import { listQuizzes } from "@/lib/quizzes"

export function CourseQuizzes() {
  const { courseId = "" } = useParams()
  const quizzes = useQuery({
    queryKey: ["user", "quizzes", courseId],
    queryFn: () => listQuizzes(courseId),
    staleTime: 0,
  })

  return (
    <main className="mx-auto min-h-[65vh] max-w-2xl px-4 py-10">
      <h1 className="text-2xl font-semibold">Quizzes</h1>
      <Link to={`/leaderboard?courseId=${courseId}`} className="mt-2 inline-block text-sm underline">
        Course leaderboard
      </Link>
      {quizzes.isLoading && <p className="mt-6" role="status">Loading…</p>}
      {quizzes.isError && <p className="mt-6 text-red-700" role="alert">{quizzes.error.message}</p>}
      {quizzes.data?.items.length === 0 && <p className="mt-6">No quizzes yet.</p>}
      <ul className="mt-6 space-y-3">
        {quizzes.data?.items.map((quiz) => (
          <li key={quiz.id}>
            <Link to={`/quiz/${quiz.id}`} className="block rounded-2xl border bg-white p-4 text-black">
              <span className="font-semibold">{quiz.title}</span>
              <span className="mt-1 block text-sm text-gray-600">
                {quiz.questionCount} questions · {Math.ceil(quiz.timeLimitSeconds / 60)} min · {quiz.attemptsUsed}
                {quiz.maxAttempts ? `/${quiz.maxAttempts}` : ""} attempts{quiz.inProgress ? " · In progress" : ""}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  )
}
