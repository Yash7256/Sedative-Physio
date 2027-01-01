import { apiJson } from "./api"

export type CatalogItem = {
  id: string
  slug: string
  title: string
  description: string | null
  thumbnail: string | null
  type: "course" | "webinar"
  priceMinor: number
  currency: string
  language: string
  estimatedHours?: number | null
  startsAt?: string
  durationMinutes?: number
  timezone?: string
}

export type CatalogDetails =
  | (Omit<CatalogItem, "type"> & {
      type: "course"
      level: string
      highlights: string[]
      sections: Array<{
        id: string
        title: string
        description: string | null
        order: number
        lessons: Array<{ id: string; title: string; type: string; duration: number | null; isPreview: boolean }>
      }>
    })
  | (Omit<CatalogItem, "type"> & { type: "webinar"; capacity: number | null; status: string })

type CourseResponse = {
  items: Array<{
    id: string
    slug: string
    title: string
    shortDescription: string | null
    thumbnail: string | null
    priceMinor: number
    isFree: boolean
    estimatedHours: number | null
    language: string
    type: "course"
  }>
}

type WebinarResponse = {
  items: Array<{
    id: string
    slug: string
    title: string
    description: string | null
    thumbnail: string | null
    startsAt: string
    durationMinutes: number
    timezone: string
    priceMinor: number
    currency: string
    language: string
    type: "webinar"
  }>
}

export async function fetchCatalog(): Promise<CatalogItem[]> {
  const [courses, webinars] = await Promise.all([
    apiJson<CourseResponse>("/api/courses"),
    apiJson<WebinarResponse>("/api/webinars"),
  ])

  return [
    ...courses.items.map((course): CatalogItem => ({
      id: course.id,
      slug: course.slug,
      title: course.title,
      description: course.shortDescription,
      thumbnail: course.thumbnail,
      type: "course",
      priceMinor: course.isFree ? 0 : course.priceMinor,
      currency: "INR",
      language: course.language,
      estimatedHours: course.estimatedHours,
    })),
    ...webinars.items.map((webinar): CatalogItem => ({
      ...webinar,
      description: webinar.description,
      type: "webinar",
    })),
  ]
}

export async function fetchCatalogItemDetails(type: CatalogItem["type"], id: string): Promise<CatalogDetails> {
  const response = await apiJson<{ item: CatalogDetails }>(`/api/${type}s/${encodeURIComponent(id)}`)
  return response.item
}

export function formatCatalogPrice(priceMinor: number, currency = "INR"): string {
  if (!Number.isSafeInteger(priceMinor) || priceMinor < 0) return "Price unavailable"
  if (priceMinor === 0) return "Free"
  return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 2 }).format(priceMinor / 100)
}
