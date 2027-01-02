/**
 * Import one quiz from a JSON file.
 *   npx tsx scripts/import-quiz.ts quiz.json                     check only
 *   npx tsx scripts/import-quiz.ts quiz.json --write             save as draft
 *   npx tsx scripts/import-quiz.ts quiz.json --write --publish   save and publish
 */
import "dotenv/config"
import { readFile } from "node:fs/promises"

import { prisma } from "../src/lib/prisma.js"
import { validateQuizFile, type QuizFile } from "../src/quizzes/grading.js"
import { PUBLIC_COURSE_SLUG } from "../src/quizzes/service.js"

const [file, ...flags] = process.argv.slice(2)
if (!file) throw new Error("Usage: npx tsx scripts/import-quiz.ts <file.json> [--write] [--publish]")

const quiz = JSON.parse(await readFile(file, "utf8")) as QuizFile
const errors = validateQuizFile(quiz)
if (errors.length > 0) {
  console.error(errors.join("\n"))
  process.exit(1)
}
if (!flags.includes("--write")) {
  console.log(`OK: ${quiz.questions.length} questions. Nothing saved (add --write).`)
  process.exit(0)
}

// The public quiz lives under a hidden course, created on first import.
const course =
  quiz.courseSlug === PUBLIC_COURSE_SLUG
    ? await prisma.course.upsert({
        where: { slug: PUBLIC_COURSE_SLUG },
        create: { slug: PUBLIC_COURSE_SLUG, title: "Public quiz", isPublished: false },
        update: {},
        select: { id: true },
      })
    : await prisma.course.findUnique({ where: { slug: quiz.courseSlug }, select: { id: true } })
if (!course) {
  console.error(`No course with slug ${quiz.courseSlug}`)
  process.exit(1)
}

const created = await prisma.quiz.create({
  data: {
    courseId: course.id,
    title: quiz.title,
    description: quiz.description,
    passingScore: quiz.passingScore,
    timeLimitSeconds: quiz.timeLimitSeconds,
    maxAttempts: quiz.maxAttempts,
    isPublished: flags.includes("--publish"),
    questions: {
      create: quiz.questions.map((q, i) => ({
        type: q.type,
        text: q.text,
        explanation: q.explanation,
        points: q.points,
        order: i + 1,
        options: { create: q.options.map((o, j) => ({ text: o.text, isCorrect: o.isCorrect, order: j + 1 })) },
      })),
    },
  },
  select: { id: true },
})
console.log(`Saved quiz ${created.id}`)
await prisma.$disconnect()
