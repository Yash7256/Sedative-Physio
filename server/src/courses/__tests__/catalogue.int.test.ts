import { beforeEach, describe, expect, it } from "vitest"

/**
 * P1 catalogue integration tests against real PostgreSQL (embedded PGlite
 * harness). No Prisma mocking: unique constraints, transactions and
 * backfills are exercised for real.
 */
const { prisma } = await import("../../lib/prisma.js")
const catalogue = await import("../catalogue.js")
const { getCourseBySlug, listCourses } = await import("../service.js")

async function truncate() {
  // Catalogue-owned tables only: integration files share one test database
  // and run in parallel workers, so truncating auth-owned tables here
  // would delete rows another file is actively using.
  await prisma.$executeRaw`TRUNCATE TABLE "CoursePrice", "CourseTagAssignment", "CourseTag", "CoursePrerequisite", "CourseInstructor", "LessonAsset", "VideoContent", "ArticleContent", "Lesson", "CourseSection", "CourseVersion", "CourseCategory", "Course", "Tutor" CASCADE`
}

beforeEach(async () => {
  await truncate()
})

async function makeCourse(overrides: Record<string, unknown> = {}) {
  return prisma.course.create({
    data: {
      title: "Cardio Basics",
      slug: "cardio-basics",
      shortDescription: "Heart foundations",
      price: 49900,
      isFree: false,
      isPublished: true,
      ...overrides,
    },
  })
}

describe("course identity", () => {
  it("1-2: slug uniqueness is enforced by the database", async () => {
    await makeCourse()
    await expect(makeCourse({ title: "Copy" })).rejects.toMatchObject({ code: "P2002" })
  })
})

describe("course versions", () => {
  it("3-5: versions number sequentially and only one stays published", async () => {
    const course = await makeCourse()
    const v1 = await catalogue.createCourseVersion(course.id, {})
    const v2 = await catalogue.createCourseVersion(course.id, {})

    expect(v1.versionNumber).toBe(1)
    expect(v2.versionNumber).toBe(2)
    expect(v1.status).toBe("DRAFT")

    await catalogue.publishCourseVersion(v1.id)
    await catalogue.publishCourseVersion(v2.id)

    const versions = await prisma.courseVersion.findMany({ where: { courseId: course.id }, orderBy: { versionNumber: "asc" } })
    expect(versions.map((v) => v.status)).toEqual(["ARCHIVED", "PUBLISHED"])
    const active = await catalogue.getActiveCourseVersion(course.id)
    expect(active?.id).toBe(v2.id)
  })

  it("6: section order is unique per version, reusable across versions", async () => {
    const course = await makeCourse()
    const v1 = await catalogue.createCourseVersion(course.id, {})
    const v2 = await catalogue.createCourseVersion(course.id, {})
    await prisma.courseSection.create({ data: { courseId: course.id, courseVersionId: v1.id, title: "A", order: 1 } })

    await expect(
      prisma.courseSection.create({ data: { courseId: course.id, courseVersionId: v1.id, title: "dup", order: 1 } }),
    ).rejects.toMatchObject({ code: "P2002" })
    // Same order under a different version is a different curriculum slot.
    await expect(
      prisma.courseSection.create({ data: { courseId: course.id, courseVersionId: v2.id, title: "B", order: 1 } }),
    ).resolves.toBeTruthy()
  })

  it("7: lesson order is unique per section", async () => {
    const course = await makeCourse()
    const section = await prisma.courseSection.create({
      data: { courseId: course.id, title: "S", order: 1 },
    })
    await prisma.lesson.create({
      data: { sectionId: section.id, title: "L1", slug: "l1", type: "VIDEO", order: 1 },
    })

    await expect(
      prisma.lesson.create({ data: { sectionId: section.id, title: "L2", slug: "l2", type: "ARTICLE", order: 1 } }),
    ).rejects.toMatchObject({ code: "P2002" })
  })
})

describe("instructors, categories, prerequisites", () => {
  it("8: instructor assignment with duplicate rejection", async () => {
    const course = await makeCourse()
    const tutor = await prisma.tutor.create({ data: { name: "Dr. Rao" } })

    const link = await catalogue.assignInstructor(course.id, tutor.id)
    expect(link.role).toBe("INSTRUCTOR")
    await expect(catalogue.assignInstructor(course.id, tutor.id)).rejects.toMatchObject({ statusCode: 409 })
    await expect(catalogue.assignInstructor(course.id, "missing_tutor")).rejects.toMatchObject({ statusCode: 404 })
  })

  it("9: category hierarchy round-trips as a tree", async () => {
    const parent = await catalogue.createCategory({ name: "Cardiology" })
    const child = await catalogue.createCategory({ name: "ECG", parentId: parent.id })

    const tree = await catalogue.listCategoryTree()
    expect(tree).toHaveLength(1)
    expect(tree[0]?.name).toBe("Cardiology")
    expect(tree[0]?.children.map((c) => c.name)).toEqual(["ECG"])
    expect(child.parentId).toBe(parent.id)
  })

  it("10: prerequisites reject self-reference, duplicates and missing courses", async () => {
    const a = await makeCourse()
    const b = await makeCourse({ slug: "anatomy-basics", title: "Anatomy" })

    await catalogue.addPrerequisite(a.id, b.id)
    await expect(catalogue.addPrerequisite(a.id, b.id)).rejects.toMatchObject({ statusCode: 409 })
    await expect(catalogue.addPrerequisite(a.id, a.id)).rejects.toMatchObject({ statusCode: 400 })
    await expect(catalogue.addPrerequisite(a.id, "missing_course")).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe("backfill of legacy catalogue rows", () => {
  it("11-12: initial version, section links, price and instructor are backfilled; lesson ids preserved", async () => {
    const tutor = await prisma.tutor.create({ data: { name: "Dr. Rao" } })
    const course = await prisma.course.create({
      data: {
        title: "Legacy Course",
        slug: "legacy-course",
        shortDescription: "pre-versioning row",
        price: 19900,
        isFree: false,
        isPublished: true,
        tutorId: tutor.id,
      },
    })
    const section = await prisma.courseSection.create({
      data: { courseId: course.id, title: "Foundations", order: 1 },
    })
    const lesson = await prisma.lesson.create({
      data: { sectionId: section.id, title: "Intro", slug: "intro", type: "VIDEO", order: 1, isPublished: true },
    })

    const counts = await catalogue.backfillCourseCatalogue()

    expect(counts.coursesVersioned).toBe(1)
    const version = await prisma.courseVersion.findFirstOrThrow({ where: { courseId: course.id } })
    expect(version.versionNumber).toBe(1)
    expect(version.status).toBe("PUBLISHED")

    const sectionAfter = await prisma.courseSection.findUniqueOrThrow({ where: { id: section.id } })
    expect(sectionAfter.courseVersionId).toBe(version.id)

    const lessonAfter = await prisma.lesson.findUniqueOrThrow({ where: { id: lesson.id } })
    expect(lessonAfter.sectionId).toBe(section.id)
    expect(lessonAfter.status).toBe("PUBLISHED")

    const price = await prisma.coursePrice.findFirstOrThrow({ where: { courseId: course.id, isActive: true } })
    expect(price.amountMinor).toBe(19900)

    const link = await prisma.courseInstructor.findFirst({ where: { courseId: course.id, instructorId: tutor.id } })
    expect(link).not.toBeNull()

    // Idempotent: a second pass changes nothing.
    const again = await catalogue.backfillCourseCatalogue()
    expect(again.coursesVersioned).toBe(0)
    expect(await prisma.courseVersion.count({ where: { courseId: course.id } })).toBe(1)
  })
})

describe("public catalogue compatibility", () => {
  it("13: detail serves the active published version's sections only", async () => {
    const course = await makeCourse()
    const v1 = await catalogue.createCourseVersion(course.id, {})
    const v2 = await catalogue.createCourseVersion(course.id, {})
    await prisma.courseSection.create({ data: { courseId: course.id, courseVersionId: v1.id, title: "Old section", order: 1 } })
    const s2 = await prisma.courseSection.create({ data: { courseId: course.id, courseVersionId: v2.id, title: "New section", order: 1 } })
    await prisma.lesson.create({
      data: { sectionId: s2.id, title: "New lesson", slug: "new-lesson", type: "VIDEO", order: 1, isPublished: true },
    })
    await catalogue.publishCourseVersion(v1.id)
    await catalogue.publishCourseVersion(v2.id)

    const detail = await getCourseBySlug("cardio-basics")
    expect(detail?.sections.map((s) => s.title)).toEqual(["New section"])
  })

  it("14: draft courses are not exposed publicly", async () => {
    await makeCourse({ slug: "draft-course", isPublished: false })

    expect(await getCourseBySlug("draft-course")).toBeNull()
    const page = await listCourses()
    expect(page.items.map((c) => c.slug)).not.toContain("draft-course")
  })

  it("price rows: setting a new price deactivates the previous active row", async () => {
    const course = await makeCourse()
    await catalogue.backfillCourseCatalogue()

    const updated = await catalogue.setCoursePrice(course.id, 29900, "INR")

    expect(updated.amountMinor).toBe(29900)
    const active = await prisma.coursePrice.findMany({ where: { courseId: course.id, isActive: true } })
    expect(active).toHaveLength(1)
    expect(active[0]?.id).toBe(updated.id)
  })
})
