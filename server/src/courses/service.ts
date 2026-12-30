import { classifyCoursePricing } from "../lib/course-pricing.js"
import { withDeadline } from "../lib/deadline.js"
import { BadRequestError } from "../lib/errors.js"
import {
  DEFAULT_PAGE_SIZE,
  olderThan,
  pageResult,
  type Page,
  type PageRequest,
} from "../lib/pagination.js"
import { prisma } from "../lib/prisma.js"

export interface CourseSummary {
  id: string
  title: string
  slug: string
  shortDescription: string | null
  thumbnail: string | null
  level: string
  language: string
  estimatedHours: number | null
  price: number
  isFree: boolean
}

export interface CourseDetail extends CourseSummary {
  highlights: string[]
  sections: CourseSectionSummary[]
  tutor: TutorSummary | null
}

export interface CourseSectionSummary {
  id: string
  title: string
  description: string | null
  order: number
  lessons: LessonSummary[]
}

export interface LessonSummary {
  id: string
  title: string
  slug: string
  type: "VIDEO" | "ARTICLE" | "QUIZ" | "PROJECT"
  duration: number | null
  isPreview: boolean
}

export interface TutorSummary {
  id: string
  name: string
  designation: string | null
  image: string | null
  bio: string | null
}

/** Bounds for the public detail payload; full lesson content stays authenticated. */
export const MAX_DETAIL_SECTIONS = 20
export const MAX_DETAIL_LESSONS_PER_SECTION = 50
export const MAX_DETAIL_LESSONS_TOTAL = 200

const ACTIVE_PRICE_SELECT = {
  where: { isActive: true },
  take: 1,
  select: { amountMinor: true },
} as const

function toSummary(row: {
  id: string
  title: string
  slug: string
  shortDescription: string | null
  thumbnail: string | null
  level: string
  language: string
  estimatedHours: number | null
  prices?: Array<{ amountMinor: number }>
}): CourseSummary {
  const amountMinor = row.prices?.[0]?.amountMinor ?? 0
  classifyCoursePricing({ id: row.id, amountMinor })
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    shortDescription: row.shortDescription,
    thumbnail: row.thumbnail,
    level: row.level,
    language: row.language,
    estimatedHours: row.estimatedHours,
    price: amountMinor,
    isFree: amountMinor === 0,
  }
}

export async function listCourses(
  pageRequest: PageRequest = { limit: DEFAULT_PAGE_SIZE, cursorId: null },
): Promise<Page<CourseSummary>> {
  const cursorId = pageRequest.cursorId
  let cursorCreatedAt = pageRequest.cursorCreatedAt ?? null
  if (cursorId && !cursorCreatedAt) {
    const anchor = await withDeadline(prisma.course.findFirst({
      where: { id: cursorId, status: "PUBLISHED" },
      select: { createdAt: true },
    }))
    if (!anchor) throw new BadRequestError("Invalid cursor")
    cursorCreatedAt = anchor.createdAt
  }

  const rows = await withDeadline(prisma.course.findMany({
    where: {
      status: "PUBLISHED",
      ...(cursorId && cursorCreatedAt
        ? olderThan({ createdAt: cursorCreatedAt, id: cursorId })
        : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: pageRequest.limit + 1,
    select: {
      id: true,
      createdAt: true,
      title: true,
      slug: true,
      shortDescription: true,
      thumbnail: true,
      level: true,
      language: true,
      estimatedHours: true,
      prices: ACTIVE_PRICE_SELECT,
    },
  }))
  return pageResult(rows, pageRequest.limit, toSummary)
}

export async function getCourseBySlug(slug: string): Promise<CourseDetail | null> {
  const course = await withDeadline(prisma.course.findFirst({
    where: { slug, status: "PUBLISHED" },
    select: {
      id: true,
      title: true,
      slug: true,
      shortDescription: true,
      thumbnail: true,
      level: true,
      language: true,
      estimatedHours: true,
      highlights: true,
      prices: ACTIVE_PRICE_SELECT,
      tutor: {
        select: {
          id: true,
          name: true,
          designation: true,
          image: true,
          bio: true,
        },
      },
    },
  }))
  if (!course) return null

  const summary = toSummary(course)

  // Version-aware curriculum (LMS P1/P7): serve the active published
  // version's sections; fall back to the earliest version for legacy rows
  // that predate publication tracking. No version ⇒ no sections (the P1
  // backfill guarantees a version for every real course).
  const activeVersion = await withDeadline(prisma.courseVersion.findFirst({
    where: { courseId: course.id, status: "PUBLISHED" },
    orderBy: { versionNumber: "desc" },
    select: { id: true },
  }))
  const fallbackVersion = activeVersion
    ? null
    : await withDeadline(prisma.courseVersion.findFirst({
        where: { courseId: course.id },
        orderBy: { versionNumber: "asc" },
        select: { id: true },
      }))
  const versionId = activeVersion?.id ?? fallbackVersion?.id ?? null

  const rawSections = versionId
    ? await withDeadline(prisma.courseSection.findMany({
        where: { courseVersionId: versionId },
        orderBy: { order: "asc" },
        take: MAX_DETAIL_SECTIONS,
        select: {
          id: true,
          title: true,
          description: true,
          order: true,
          lessons: {
            where: { status: "PUBLISHED" },
            orderBy: { order: "asc" },
            take: MAX_DETAIL_LESSONS_PER_SECTION,
            select: {
              id: true,
              title: true,
              slug: true,
              type: true,
              duration: true,
              isPreview: true,
            },
          },
        },
      }))
    : []

  let remaining = MAX_DETAIL_LESSONS_TOTAL
  const sections = rawSections.slice(0, MAX_DETAIL_SECTIONS).map((section) => {
    const lessons = section.lessons.slice(0, remaining)
    remaining -= lessons.length
    return { ...section, lessons }
  })
  return { ...summary, highlights: course.highlights, sections, tutor: course.tutor }
}
