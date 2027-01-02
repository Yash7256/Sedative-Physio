import { describe, expect, it } from "vitest"

import { weekScopeKey } from "../../leaderboards/week.js"
import { gradeAnswers, validateQuizFile } from "../grading.js"

const questions = [
  { id: "q1", points: 2, options: [{ id: "a", isCorrect: true }, { id: "b", isCorrect: false }] },
  { id: "q2", points: 3, options: [{ id: "c", isCorrect: true }, { id: "d", isCorrect: true }] },
]

describe("gradeAnswers", () => {
  it("gives points only for an exact match", () => {
    const result = gradeAnswers(questions, [
      { questionId: "q1", optionIds: ["a"] },
      { questionId: "q2", optionIds: ["c"] },
    ])
    expect(result?.score).toBe(2)
    expect(result?.maxScore).toBe(5)
  })

  it("rejects duplicates and foreign options", () => {
    const answer = { questionId: "q1", optionIds: ["a"] }
    expect(gradeAnswers(questions, [answer, answer])).toBeNull()
    expect(gradeAnswers(questions, [{ questionId: "q1", optionIds: ["c"] }])).toBeNull()
    expect(gradeAnswers(questions, [{ questionId: "q1", optionIds: ["a", "a"] }])).toBeNull()
  })
})

describe("validateQuizFile", () => {
  it("requires exactly one correct option for single choice", () => {
    const errors = validateQuizFile({
      courseSlug: "c",
      title: "t",
      questions: [
        { type: "SINGLE_CHOICE", text: "x", options: [{ text: "a", isCorrect: true }, { text: "b", isCorrect: true }] },
      ],
    })
    expect(errors).toEqual(["question 1: needs 2+ options and exactly 1 correct"])
  })
})

describe("weekScopeKey", () => {
  it("changes at Monday 00:00 IST", () => {
    expect(weekScopeKey(new Date("2027-01-03T18:29:59Z"))).toBe("week:2026-W53")
    expect(weekScopeKey(new Date("2027-01-03T18:30:00Z"))).toBe("week:2027-W01")
  })
})
