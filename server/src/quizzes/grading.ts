/** Pure quiz rules. No database and no Express in this file. */

export type QuestionKind = "SINGLE_CHOICE" | "MULTIPLE_CHOICE" | "TRUE_FALSE"

export interface GradeQuestion {
  id: string
  points: number
  options: { id: string; isCorrect: boolean }[]
}

export interface SubmittedAnswer {
  questionId: string
  optionIds: string[]
}

export interface GradedAnswer extends SubmittedAnswer {
  pointsAwarded: number
}

/** Returns null when the answers do not match the quiz. Unanswered questions score 0. */
export function gradeAnswers(questions: GradeQuestion[], answers: SubmittedAnswer[]) {
  const byId = new Map(questions.map((q) => [q.id, q]))
  const seen = new Set<string>()
  const graded: GradedAnswer[] = []
  for (const answer of answers) {
    const question = byId.get(answer.questionId)
    if (!question || seen.has(answer.questionId)) return null
    seen.add(answer.questionId)

    const selected = new Set(answer.optionIds)
    if (selected.size !== answer.optionIds.length) return null
    const valid = new Set(question.options.map((o) => o.id))
    if (answer.optionIds.some((id) => !valid.has(id))) return null

    const correct = question.options.filter((o) => o.isCorrect).map((o) => o.id)
    const isCorrect = selected.size === correct.length && correct.every((id) => selected.has(id))
    graded.push({
      questionId: answer.questionId,
      optionIds: answer.optionIds,
      pointsAwarded: isCorrect ? question.points : 0,
    })
  }
  return {
    graded,
    score: graded.reduce((sum, a) => sum + a.pointsAwarded, 0),
    maxScore: questions.reduce((sum, q) => sum + q.points, 0),
  }
}

export interface QuizFile {
  courseSlug: string
  title: string
  description?: string
  passingScore?: number
  timeLimitSeconds?: number
  maxAttempts?: number
  questions: {
    type: QuestionKind
    text: string
    explanation?: string
    points?: number
    options: { text: string; isCorrect: boolean }[]
  }[]
}

const isPositiveInt = (v: unknown) => Number.isInteger(v) && (v as number) > 0
const isText = (v: unknown) => typeof v === "string" && v.trim().length > 0

/** Returns a list of problems. An empty list means the file is valid. */
export function validateQuizFile(input: QuizFile): string[] {
  const errors: string[] = []
  if (!isText(input?.courseSlug)) errors.push("courseSlug is required")
  if (!isText(input?.title)) errors.push("title is required")
  const pass = input?.passingScore
  if (pass !== undefined && (!Number.isInteger(pass) || pass < 0 || pass > 100)) {
    errors.push("passingScore must be 0 to 100")
  }
  if (input?.timeLimitSeconds !== undefined && !isPositiveInt(input.timeLimitSeconds)) {
    errors.push("timeLimitSeconds must be a positive integer")
  }
  if (input?.maxAttempts !== undefined && !isPositiveInt(input.maxAttempts)) {
    errors.push("maxAttempts must be a positive integer")
  }
  if (!Array.isArray(input?.questions) || input.questions.length === 0) {
    return [...errors, "questions must not be empty"]
  }
  input.questions.forEach((q, i) => {
    const at = `question ${i + 1}`
    const options = Array.isArray(q.options) ? q.options : []
    const correct = options.filter((o) => o.isCorrect === true).length
    if (!isText(q.text)) errors.push(`${at}: text is required`)
    if (q.points !== undefined && !isPositiveInt(q.points)) errors.push(`${at}: points must be a positive integer`)
    if (options.some((o) => !isText(o.text))) errors.push(`${at}: every option needs text`)
    if (q.type === "SINGLE_CHOICE") {
      if (options.length < 2 || correct !== 1) errors.push(`${at}: needs 2+ options and exactly 1 correct`)
    } else if (q.type === "TRUE_FALSE") {
      if (options.length !== 2 || correct !== 1) errors.push(`${at}: needs 2 options and exactly 1 correct`)
    } else if (q.type === "MULTIPLE_CHOICE") {
      if (options.length < 2 || correct < 1) errors.push(`${at}: needs 2+ options and 1+ correct`)
    } else {
      errors.push(`${at}: unknown type`)
    }
  })
  return errors
}
