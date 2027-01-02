import { apiJson } from "./api"

export type QuizSummary = {
  id: string
  title: string
  description: string | null
  timeLimitSeconds: number
  maxAttempts: number | null
  questionCount: number
  attemptsUsed: number
  inProgress: boolean
}

export type StartedAttempt = {
  attemptId: string
  attemptNumber: number
  secondsLeft: number
  title: string
  questions: {
    id: string
    type: "SINGLE_CHOICE" | "MULTIPLE_CHOICE" | "TRUE_FALSE"
    text: string
    points: number
    options: { id: string; text: string }[]
  }[]
}

export type AttemptResult = {
  attemptId: string
  quizId: string
  score: number
  maxScore: number
  passed: boolean
  timeSeconds: number
  questions: {
    id: string
    text: string
    explanation: string | null
    pointsAwarded: number
    selectedOptionIds: string[]
    options: { id: string; text: string; isCorrect: boolean }[]
  }[]
}

export type Board = {
  items: { rank: number; displayName: string; points: number; timeSeconds: number; isMe: boolean }[]
  me: { rank: number; points: number; timeSeconds: number } | null
}

export type BoardProfile = { displayName: string; isVisible: boolean }

export const getPublicQuiz = () => apiJson<{ quizId: string }>("/api/public-quiz")

export const listQuizzes = (courseId: string) =>
  apiJson<{ items: QuizSummary[] }>(`/api/quizzes?courseId=${encodeURIComponent(courseId)}`)

export const startAttempt = (quizId: string) =>
  apiJson<StartedAttempt>(`/api/quizzes/${encodeURIComponent(quizId)}/attempts`, { method: "POST" })

export const submitAttempt = (attemptId: string, answers: { questionId: string; optionIds: string[] }[]) =>
  apiJson<AttemptResult>(`/api/attempts/${encodeURIComponent(attemptId)}/submit`, {
    method: "POST",
    body: JSON.stringify({ answers }),
  })

export const getBoard = (path: string) => apiJson<Board>(path)

export const getBoardProfile = () => apiJson<{ profile: BoardProfile | null }>("/api/leaderboards/profile")

export const saveBoardProfile = (profile: BoardProfile) =>
  apiJson<{ profile: BoardProfile }>("/api/leaderboards/profile", { method: "PUT", body: JSON.stringify(profile) })
