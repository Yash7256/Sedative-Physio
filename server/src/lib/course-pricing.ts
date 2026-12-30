import { ConflictError } from "./errors.js"

export interface CoursePricingInput {
  id: string
  /** Active CoursePrice.amountMinor; 0 when no active price row exists. */
  amountMinor: number
}

/**
 * One source of truth for the free/paid rule. Payments and every public read
 * path use this so one misconfigured row cannot render as free in the catalog
 * and fail at checkout. (LMS P7: derived from the active CoursePrice row;
 * the legacy `price`/`isFree` course mirrors were contracted away.)
 */
export function classifyCoursePricing(course: CoursePricingInput): "free" | "paid" {
  if (course.amountMinor === 0) return "free"
  if (course.amountMinor > 0) return "paid"

  // Only the id is logged: course titles and prices are catalog data, and a
  // log line should never grow into an unreviewed payload sink.
  console.error(`[course-pricing] Misconfigured pricing for course ${course.id}`)
  throw new ConflictError("Course pricing is misconfigured.")
}
