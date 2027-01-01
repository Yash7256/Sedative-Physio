import { Router } from "express"

import { handleError } from "../lib/errors.js"
import { rupeesToPaise } from "../lib/money.js"
import { prisma } from "../lib/prisma.js"

type CourseRow = {
  id: string
  slug: string
  title: string
  shortDescription: string | null
  thumbnail: string | null
  price: number // Whole INR rupees in the database.
  isFree: boolean
  estimatedHours: number | null
  language: string
}

type WebinarRow = {
  id: string
  slug: string
  title: string
  description: string | null
  thumbnail: string | null
  startsAt: Date
  durationMinutes: number
  timezone: string
  priceMinor: number // Legacy DB column name; the stored value is whole INR rupees.
  currency: string
  language: string
}

type CourseDetailRow = CourseRow & {
  level: string
  highlights: string[]
}

type CourseCurriculumRow = {
  sectionId: string
  sectionTitle: string
  sectionDescription: string | null
  sectionOrder: number
  lessonId: string | null
  lessonTitle: string | null
  lessonType: string | null
  lessonDuration: number | null
  lessonIsPreview: boolean | null
  lessonOrder: number | null
}

export const catalogRouter = Router()

catalogRouter.get("/courses", async (_req, res) => {
  try {
    const items = await prisma.$queryRaw<CourseRow[]>`
      SELECT id, slug, title, "shortDescription", thumbnail, price, "isFree", "estimatedHours", language
      FROM "Course"
      WHERE "isPublished" = true
      ORDER BY "createdAt" DESC, id DESC
    `
    res.json({
      items: items.map((item) => ({
        id: item.id,
        slug: item.slug,
        title: item.title,
        shortDescription: item.shortDescription,
        thumbnail: item.thumbnail,
        priceMinor: item.isFree ? 0 : rupeesToPaise(item.price),
        isFree: item.isFree,
        estimatedHours: item.estimatedHours,
        language: item.language,
        type: "course" as const,
      })),
    })
  } catch (err) {
    handleError(err, res, _req)
  }
})

catalogRouter.get("/courses/:id", async (req, res) => {
  try {
    const id = req.params.id
    if (!id || id.length > 128) {
      res.status(400).json({ error: "Invalid course id." })
      return
    }

    const [course] = await prisma.$queryRaw<CourseDetailRow[]>`
      SELECT id, slug, title, "shortDescription", thumbnail, price, "isFree", "estimatedHours", language, level, highlights
      FROM "Course"
      WHERE id = ${id} AND "isPublished" = true
      LIMIT 1
    `
    if (!course) {
      res.status(404).json({ error: "Course not found." })
      return
    }

    const curriculum = await prisma.$queryRaw<CourseCurriculumRow[]>`
      SELECT
        section.id AS "sectionId",
        section.title AS "sectionTitle",
        section.description AS "sectionDescription",
        section."order" AS "sectionOrder",
        lesson.id AS "lessonId",
        lesson.title AS "lessonTitle",
        lesson.type AS "lessonType",
        lesson.duration AS "lessonDuration",
        lesson."isPreview" AS "lessonIsPreview",
        lesson."order" AS "lessonOrder"
      FROM "CourseSection" AS section
      LEFT JOIN "Lesson" AS lesson
        ON lesson."sectionId" = section.id
      WHERE section."courseId" = ${id}
      ORDER BY section."order" ASC, lesson."order" ASC
    `

    const sections = new Map<string, {
      id: string
      title: string
      description: string | null
      order: number
      lessons: Array<{ id: string; title: string; type: string; duration: number | null; isPreview: boolean }>
    }>()
    for (const row of curriculum) {
      let section = sections.get(row.sectionId)
      if (!section) {
        section = {
          id: row.sectionId,
          title: row.sectionTitle,
          description: row.sectionDescription,
          order: row.sectionOrder,
          lessons: [],
        }
        sections.set(row.sectionId, section)
      }
      if (row.lessonId && row.lessonTitle && row.lessonType) {
        section.lessons.push({
          id: row.lessonId,
          title: row.lessonTitle,
          type: row.lessonType,
          duration: row.lessonDuration,
          isPreview: row.lessonIsPreview ?? false,
        })
      }
    }

    res.json({
      item: {
        ...course,
        type: "course" as const,
        priceMinor: course.isFree ? 0 : rupeesToPaise(course.price),
        currency: "INR",
        description: course.shortDescription,
        sections: [...sections.values()],
      },
    })
  } catch (err) {
    handleError(err, res, req)
  }
})

catalogRouter.get("/webinars", async (_req, res) => {
  try {
    const items = await prisma.$queryRaw<WebinarRow[]>`
      SELECT id, slug, title, description, thumbnail, "startsAt", "durationMinutes", timezone, "priceMinor", currency, language
      FROM "Webinar"
      WHERE status = 'SCHEDULED' AND "startsAt" >= CURRENT_TIMESTAMP
      ORDER BY "startsAt" ASC, id ASC
    `
    res.json({ items: items.map((item) => ({ ...item, priceMinor: rupeesToPaise(item.priceMinor), type: "webinar" as const })) })
  } catch (err) {
    handleError(err, res, _req)
  }
})

catalogRouter.get("/webinars/:id", async (req, res) => {
  try {
    const id = req.params.id
    if (!id || id.length > 128) {
      res.status(400).json({ error: "Invalid webinar id." })
      return
    }

    const [webinar] = await prisma.$queryRaw<Array<WebinarRow & { capacity: number | null; status: string }>>`
      SELECT id, slug, title, description, thumbnail, "startsAt", "durationMinutes", timezone, capacity, "priceMinor", currency, language, status
      FROM "Webinar"
      WHERE id = ${id} AND status = 'SCHEDULED' AND "startsAt" >= CURRENT_TIMESTAMP
      LIMIT 1
    `
    if (!webinar) {
      res.status(404).json({ error: "Webinar not found." })
      return
    }
    res.json({ item: { ...webinar, priceMinor: rupeesToPaise(webinar.priceMinor), type: "webinar" as const } })
  } catch (err) {
    handleError(err, res, req)
  }
})
