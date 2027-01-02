import { ConflictError } from "../lib/errors.js"
import { prisma } from "../lib/prisma.js"
import { activeEnrollment, assertCourseAccess, getAccessibleQuiz, isPublicCourse } from "../quizzes/service.js"
import { weekScopeKey } from "./week.js"

const TOP = 50

/** Only live users who opted in appear on any board. */
const visibleUser = { deletedAt: null, leaderboardProfile: { is: { isVisible: true } } }

interface Row {
  userId: string
  points: number
  timeSeconds: number
}

const nameSelect = { select: { leaderboardProfile: { select: { displayName: true } } } }

function toEntries(rows: (Row & { user: { leaderboardProfile: { displayName: string } | null } })[], viewerId: string) {
  return rows.map((row, i) => ({
    rank: i + 1,
    displayName: row.user.leaderboardProfile?.displayName ?? "Student",
    points: row.points,
    timeSeconds: row.timeSeconds,
    isMe: row.userId === viewerId,
  }))
}

/** Rows that sort ahead of `mine`: more points, then less time, then lower userId. */
function ahead(pointsField: "points" | "score", mine: Row) {
  return [
    { [pointsField]: { gt: mine.points } },
    { [pointsField]: mine.points, timeSeconds: { lt: mine.timeSeconds } },
    { [pointsField]: mine.points, timeSeconds: mine.timeSeconds, userId: { lt: mine.userId } },
  ]
}

async function scopeBoard(viewerId: string, scopeKey: string, courseId?: string) {
  const user = courseId
    ? { ...visibleUser, courseEnrollments: { some: activeEnrollment(courseId) } }
    : visibleUser
  const rows = await prisma.leaderboardScore.findMany({
    where: { scopeKey, user },
    orderBy: [{ points: "desc" }, { timeSeconds: "asc" }, { userId: "asc" }],
    take: TOP,
    include: { user: nameSelect },
  })
  const mine = await prisma.leaderboardScore.findUnique({ where: { scopeKey_userId: { scopeKey, userId: viewerId } } })
  const me = mine
    ? {
        rank: 1 + (await prisma.leaderboardScore.count({ where: { scopeKey, user, OR: ahead("points", mine) } })),
        points: mine.points,
        timeSeconds: mine.timeSeconds,
      }
    : null
  return { items: toEntries(rows, viewerId), me }
}

export function globalBoard(viewerId: string, period: "week" | "all") {
  return scopeBoard(viewerId, period === "week" ? weekScopeKey() : "all")
}

export async function courseBoard(viewerId: string, courseId: string) {
  await assertCourseAccess(viewerId, courseId)
  return scopeBoard(viewerId, `course:${courseId}`, courseId)
}

export async function quizBoard(viewerId: string, quizId: string) {
  const quiz = await getAccessibleQuiz(viewerId, quizId)
  const where = {
    quizId,
    attemptNumber: 1,
    status: "SUBMITTED" as const,
    quiz: { isRanked: true },
    user: (await isPublicCourse(quiz.courseId))
      ? visibleUser
      : { ...visibleUser, courseEnrollments: { some: activeEnrollment(quiz.courseId) } },
  }
  const toRow = <T extends { userId: string; score: number | null; timeSeconds: number | null }>(a: T) => ({
    ...a,
    points: a.score ?? 0,
    timeSeconds: a.timeSeconds ?? 0,
  })
  const attempts = await prisma.quizAttempt.findMany({
    where,
    orderBy: [{ score: "desc" }, { timeSeconds: "asc" }, { userId: "asc" }],
    take: TOP,
    include: { user: nameSelect },
  })
  const found = await prisma.quizAttempt.findFirst({
    where: { quizId, userId: viewerId, attemptNumber: 1, status: "SUBMITTED", quiz: { isRanked: true } },
  })
  const mine = found ? toRow(found) : null
  const me = mine
    ? {
        rank: 1 + (await prisma.quizAttempt.count({ where: { ...where, OR: ahead("score", mine) } })),
        points: mine.points,
        timeSeconds: mine.timeSeconds,
      }
    : null
  return { items: toEntries(attempts.map(toRow), viewerId), me }
}

export async function getProfile(userId: string) {
  const profile = await prisma.leaderboardProfile.findUnique({
    where: { userId },
    select: { displayName: true, isVisible: true },
  })
  return { profile }
}

export async function saveProfile(userId: string, displayName: string, isVisible: boolean) {
  try {
    const profile = await prisma.leaderboardProfile.upsert({
      where: { userId },
      create: { userId, displayName, isVisible },
      update: { displayName, isVisible },
      select: { displayName: true, isVisible: true },
    })
    return { profile }
  } catch (err) {
    if ((err as { code?: unknown }).code === "P2002") throw new ConflictError("That display name is taken.")
    throw err
  }
}
