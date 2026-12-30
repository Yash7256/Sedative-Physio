import { BadRequestError, ConflictError, NotFoundError } from "../lib/errors.js"
import { prisma } from "../lib/prisma.js"

/**
 * LMS P1 catalogue services: course versions, instructors, categories,
 * prerequisites and prices. Public reads stay in `service.ts` (unchanged
 * shape); this module owns the versioned-catalogue writes and the
 * migration backfill mirror.
 *
 * Legacy mirrors kept in sync here until the P7 contract phase:
 * `Course.isPublished`/`status`, `Lesson.isPublished`/`status`,
 * `Course.price`/`isFree` (mirrored from the active `CoursePrice` row).
 */

export interface CourseVersionInput {
  titleSnapshot?: string
  descriptionSnapshot?: string | null
}

export async function createCourseVersion(courseId: string, input: CourseVersionInput = {}) {
  const course = await prisma.course.findUnique({
    where: { id: courseId },
    select: { id: true, title: true, shortDescription: true },
  })
  if (!course) throw new NotFoundError("Course not found.")

  return prisma.$transaction(async (tx) => {
    const latest = await tx.courseVersion.findFirst({
      where: { courseId },
      orderBy: { versionNumber: "desc" },
      select: { versionNumber: true },
    })
    return tx.courseVersion.create({
      data: {
        courseId,
        versionNumber: (latest?.versionNumber ?? 0) + 1,
        titleSnapshot: input.titleSnapshot ?? course.title,
        descriptionSnapshot: input.descriptionSnapshot ?? course.shortDescription,
        status: "DRAFT",
      },
    })
  })
}

/**
 * Publishes a version transactionally: any previously published version is
 * archived in the same transaction, so a course never exposes two active
 * curricula. The database also carries a partial unique index
 * (`CourseVersion_one_published_per_course`) as the final guard.
 */
export async function publishCourseVersion(versionId: string) {
  return prisma.$transaction(async (tx) => {
    const version = await tx.courseVersion.findUnique({
      where: { id: versionId },
      select: { id: true, courseId: true },
    })
    if (!version) throw new NotFoundError("Course version not found.")

    await tx.courseVersion.updateMany({
      where: { courseId: version.courseId, status: "PUBLISHED", id: { not: versionId } },
      data: { status: "ARCHIVED" },
    })
    const published = await tx.courseVersion.update({
      where: { id: versionId },
      data: { status: "PUBLISHED", publishedAt: new Date() },
    })
    await tx.course.update({
      where: { id: version.courseId },
      data: { isPublished: true, status: "PUBLISHED" },
    })
    return published
  })
}

export async function getActiveCourseVersion(courseId: string) {
  return prisma.courseVersion.findFirst({
    where: { courseId, status: "PUBLISHED" },
    orderBy: { versionNumber: "desc" },
  })
}

export async function assignInstructor(courseId: string, instructorId: string, role = "INSTRUCTOR") {
  const [course, tutor] = await Promise.all([
    prisma.course.findUnique({ where: { id: courseId }, select: { id: true } }),
    prisma.tutor.findUnique({ where: { id: instructorId }, select: { id: true } }),
  ])
  if (!course) throw new NotFoundError("Course not found.")
  if (!tutor) throw new NotFoundError("Instructor not found.")

  try {
    return await prisma.courseInstructor.create({ data: { courseId, instructorId, role } })
  } catch (err) {
    if (isUniqueViolation(err)) throw new ConflictError("Instructor is already assigned to this course.")
    throw err
  }
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

export async function createCategory(input: { name: string; slug?: string; parentId?: string | null }) {
  const name = input.name.trim()
  if (!name) throw new BadRequestError("Category name is required.")
  if (input.parentId) {
    const parent = await prisma.courseCategory.findUnique({
      where: { id: input.parentId },
      select: { id: true },
    })
    if (!parent) throw new NotFoundError("Parent category not found.")
  }
  try {
    return await prisma.courseCategory.create({
      data: { name, slug: input.slug?.trim() || slugify(name), parentId: input.parentId ?? null },
    })
  } catch (err) {
    if (isUniqueViolation(err)) throw new ConflictError("A category with this slug already exists.")
    throw err
  }
}

export interface CategoryNode {
  id: string
  name: string
  slug: string
  parentId: string | null
  children: CategoryNode[]
}

export async function listCategoryTree(): Promise<CategoryNode[]> {
  const rows = await prisma.courseCategory.findMany({
    orderBy: [{ name: "asc" }],
    select: { id: true, name: true, slug: true, parentId: true },
  })
  const byId = new Map<string, CategoryNode>(
    rows.map((r) => [r.id, { ...r, children: [] }]),
  )
  const roots: CategoryNode[] = []
  for (const node of byId.values()) {
    if (node.parentId && byId.has(node.parentId)) {
      byId.get(node.parentId)!.children.push(node)
    } else {
      roots.push(node)
    }
  }
  return roots
}

export async function addPrerequisite(courseId: string, prerequisiteCourseId: string) {
  if (courseId === prerequisiteCourseId) {
    throw new BadRequestError("A course cannot be its own prerequisite.")
  }
  const [course, prerequisite] = await Promise.all([
    prisma.course.findUnique({ where: { id: courseId }, select: { id: true } }),
    prisma.course.findUnique({ where: { id: prerequisiteCourseId }, select: { id: true } }),
  ])
  if (!course) throw new NotFoundError("Course not found.")
  if (!prerequisite) throw new NotFoundError("Prerequisite course not found.")

  try {
    return await prisma.coursePrerequisite.create({ data: { courseId, prerequisiteCourseId } })
  } catch (err) {
    if (isUniqueViolation(err)) throw new ConflictError("This prerequisite already exists.")
    throw err
  }
}

/**
 * Sets the active price: deactivates the previous active row (stamping
 * `effectiveUntil`) and mirrors `amountMinor`/`isFree` onto the legacy
 * `Course.price`/`isFree` columns until P7 removes them.
 */
export async function setCoursePrice(courseId: string, amountMinor: number, currency = "INR") {
  if (!Number.isInteger(amountMinor) || amountMinor < 0) {
    throw new BadRequestError("Price must be a non-negative integer amount in minor units.")
  }
  const course = await prisma.course.findUnique({ where: { id: courseId }, select: { id: true } })
  if (!course) throw new NotFoundError("Course not found.")

  return prisma.$transaction(async (tx) => {
    const now = new Date()
    await tx.coursePrice.updateMany({
      where: { courseId, isActive: true },
      data: { isActive: false, effectiveUntil: now },
    })
    const created = await tx.coursePrice.create({
      data: { courseId, amountMinor, currency, isActive: true, effectiveFrom: now },
    })
    await tx.course.update({
      where: { id: courseId },
      data: { price: amountMinor, isFree: amountMinor === 0 },
    })
    return created
  })
}

/**
 * TS mirror of the migration backfill (idempotent): every course lacking a
 * version 1 gets one (published iff the course is), unlinked sections are
 * attached to it, lesson/course lifecycle statuses are mirrored, and
 * instructor/price rows are created from the legacy relations where
 * missing. Returns counts of courses newly versioned in this pass.
 */
export async function backfillCourseCatalogue(): Promise<{ coursesVersioned: number }> {
  const courses = await prisma.course.findMany({
    select: { id: true, title: true, shortDescription: true, isPublished: true, createdAt: true, tutorId: true, price: true },
  })

  let coursesVersioned = 0
  for (const course of courses) {
    const version = await prisma.$transaction(async (tx) => {
      const existing = await tx.courseVersion.findFirst({
        where: { courseId: course.id, versionNumber: 1 },
        select: { id: true },
      })
      if (existing) return null

      const created = await tx.courseVersion.create({
        data: {
          courseId: course.id,
          versionNumber: 1,
          titleSnapshot: course.title,
          descriptionSnapshot: course.shortDescription,
          status: course.isPublished ? "PUBLISHED" : "DRAFT",
          publishedAt: course.isPublished ? course.createdAt : null,
        },
      })

      await tx.courseSection.updateMany({
        where: { courseId: course.id, courseVersionId: null },
        data: { courseVersionId: created.id },
      })
      await tx.course.update({
        where: { id: course.id },
        data: { status: course.isPublished ? "PUBLISHED" : "DRAFT" },
      })

      if (course.tutorId) {
        await tx.courseInstructor.upsert({
          where: { courseId_instructorId: { courseId: course.id, instructorId: course.tutorId } },
          create: { courseId: course.id, instructorId: course.tutorId, role: "INSTRUCTOR" },
          update: {},
        })
      }

      const hasActivePrice = await tx.coursePrice.findFirst({
        where: { courseId: course.id, isActive: true },
        select: { id: true },
      })
      if (!hasActivePrice) {
        await tx.coursePrice.create({
          data: {
            courseId: course.id,
            amountMinor: course.price,
            currency: "INR",
            isActive: true,
            effectiveFrom: course.createdAt,
          },
        })
      }

      return created
    })
    if (version) coursesVersioned += 1
  }

  // Lesson status mirror (idempotent, independent of version creation):
  // unpublished lessons stay DRAFT; published lessons become PUBLISHED.
  await prisma.lesson.updateMany({ where: { isPublished: true }, data: { status: "PUBLISHED" } })

  return { coursesVersioned }
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "P2002"
  )
}
