import { useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { CalendarDays, ChevronLeft, ChevronRight, Clock, Search, Star } from "lucide-react"
import { Link } from "react-router-dom"

import { fetchCatalog, formatCatalogPrice, type CatalogItem } from "@/lib/catalog"

const CATEGORIES = ["All", "Courses", "Webinars"] as const
const PAGE_SIZE = 6

// Optional merchandising fields the catalog API does not send yet; rendered
// only when present, never invented.
type CourseCardData = CatalogItem & {
  compareAtPriceMinor?: number
  rating?: number
  lectures?: number
  instructorName?: string
  instructorPhoto?: string
  category?: string
}

function categoryOf(item: CourseCardData): string {
  if (item.category) return item.category
  return item.type === "webinar" ? "Webinar" : "Course"
}

function durationLabel(item: CourseCardData): string | null {
  if (item.type === "webinar" && item.durationMinutes) {
    const hours = item.durationMinutes / 60
    return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} ${hours === 1 ? "hour" : "hours"}`
  }
  if (item.estimatedHours) return `${item.estimatedHours} ${item.estimatedHours === 1 ? "hour" : "hours"}`
  return null
}

function startDateLabel(item: CourseCardData): string | null {
  if (!item.startsAt) return null
  return new Date(item.startsAt).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  })
}

export function AllCourses() {
  const catalog = useQuery({ queryKey: ["public", "catalog"], queryFn: fetchCatalog, staleTime: 0 })
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>("All")
  const [search, setSearch] = useState("")
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const bandRef = useRef<HTMLDivElement>(null)

  const items = (catalog.data ?? []) as CourseCardData[]
  const filtered = items.filter((item) => {
    const matchesCategory =
      category === "All" ||
      (category === "Courses" && item.type !== "webinar") ||
      (category === "Webinars" && item.type === "webinar")
    const matchesSearch = item.title.toLowerCase().includes(search.trim().toLowerCase())
    return matchesCategory && matchesSearch
  })
  const visible = filtered.slice(0, visibleCount)

  const scrollBand = (direction: 1 | -1) => {
    bandRef.current?.scrollBy({ left: direction * 220, behavior: "smooth" })
  }

  const clearFilters = () => {
    setCategory("All")
    setSearch("")
    setVisibleCount(PAGE_SIZE)
  }

  return (
    <section className="bg-background">
      <div className="mx-auto w-full max-w-[1400px] px-5 py-14 min-[768px]:px-12">
        {/* Heading + search */}
        <div className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
          <h2 className="text-3xl font-bold tracking-[-.02em] text-foreground sm:text-4xl">Courses and webinars</h2>
          {items.length > 9 && (
            <form
              role="search"
              className="flex w-full max-w-sm items-center gap-2"
              onSubmit={(event) => event.preventDefault()}
            >
              <label htmlFor="course-search" className="sr-only">
                Search your course
              </label>
              <input
                id="course-search"
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search your course"
                className="h-11 w-full rounded-xl border border-border bg-card px-4 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF]"
              />
              <button
                type="submit"
                aria-label="Search"
                className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF] focus-visible:ring-offset-2"
              >
                <Search className="size-5" aria-hidden="true" />
              </button>
            </form>
          )}
        </div>

        {/* Category band */}
        <div className="mt-8 flex items-center gap-2 rounded-full bg-[#0A84FF]/10 px-2 py-2">
          {items.length > 9 && (
            <button
              type="button"
              aria-label="Scroll categories back"
              onClick={() => scrollBand(-1)}
              className="hidden size-9 shrink-0 place-items-center rounded-full text-[#0A66CC] transition-colors hover:bg-white/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF] md:grid"
            >
              <ChevronLeft className="size-5" aria-hidden="true" />
            </button>
          )}
          <div
            ref={bandRef}
            className="flex flex-1 items-center gap-2 overflow-x-auto whitespace-nowrap scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {CATEGORIES.map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={category === name}
                onClick={() => {
                  setCategory(name)
                  setVisibleCount(PAGE_SIZE)
                }}
                className={`shrink-0 rounded-full border px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF] ${
                  category === name
                    ? "border-[#0A84FF] bg-white text-[#0A66CC]"
                    : "border-transparent text-muted-foreground hover:text-[#0A66CC]"
                }`}
              >
                {name}
              </button>
            ))}
          </div>
          {items.length > 9 && (
            <button
              type="button"
              aria-label="Scroll categories forward"
              onClick={() => scrollBand(1)}
              className="hidden size-9 shrink-0 place-items-center rounded-full text-[#0A66CC] transition-colors hover:bg-white/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF] md:grid"
            >
              <ChevronRight className="size-5" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Grid / states */}
        {catalog.isLoading && (
          <p role="status" className="py-16 text-center text-muted-foreground">
            Loading courses…
          </p>
        )}
        {catalog.isError && (
          <p role="alert" className="py-16 text-center text-muted-foreground">
            Could not load courses. Please try again later.
          </p>
        )}
        {!catalog.isLoading && !catalog.isError && filtered.length === 0 && (
          <div className="py-16 text-center">
            <p className="text-lg font-semibold text-foreground">No courses found</p>
            <p className="mt-1 text-sm text-muted-foreground">Try a different search or category.</p>
            <button
              type="button"
              onClick={clearFilters}
              className="mt-5 inline-flex h-11 items-center rounded-xl border border-border px-6 text-sm font-semibold text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF]"
            >
              Clear filters
            </button>
          </div>
        )}

        {visible.length > 0 && (
          <div className="mt-10 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {visible.map((item) => {
              const itemCategory = categoryOf(item)
              const duration = durationLabel(item)
              const startDate = startDateLabel(item)
              const comingSoon = /anatom/i.test(item.title)
              const discounted =
                item.compareAtPriceMinor !== undefined && item.compareAtPriceMinor > item.priceMinor
              return (
                <article
                  key={`${item.type}-${item.id}`}
                  className="group relative flex h-full flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground transition-shadow hover:shadow-[0_12px_32px_rgba(0,0,0,0.10)]"
                >
                  {!comingSoon && (
                    <Link
                      to="/resources"
                      aria-label={`View details: ${item.title}`}
                      className="absolute inset-0 z-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0A84FF]"
                    />
                  )}
                  <div className="flex aspect-[16/10] w-full items-center justify-center overflow-hidden bg-secondary">
                    <img
                      src={
                        item.thumbnail ||
                        (item.type === "webinar" ? "/highlights/webinar.webp" : "/highlights/ortho-masterclass.webp")
                      }
                      alt=""
                      loading="lazy"
                      className="h-full w-full object-contain"
                      onError={(event) => {
                        const target = event.currentTarget
                        if (target.dataset.fallback) return
                        target.dataset.fallback = "1"
                        target.src =
                          item.type === "webinar" ? "/highlights/webinar.webp" : "/highlights/ortho-masterclass.webp"
                      }}
                    />
                  </div>
                  <div className="flex flex-1 flex-col p-4">
                    {(item.instructorName || itemCategory) && (
                      <div className="flex items-center justify-between gap-3">
                        {item.instructorName ? (
                          <span className="flex min-w-0 items-center gap-2">
                            {item.instructorPhoto && (
                              <img
                                src={item.instructorPhoto}
                                alt=""
                                className="size-7 shrink-0 rounded-full object-cover"
                              />
                            )}
                            <span className="truncate text-xs font-medium text-muted-foreground">
                              {item.instructorName}
                            </span>
                          </span>
                        ) : (
                          <span />
                        )}
                        {itemCategory && (
                          <span className="shrink-0 rounded-full bg-[#0A84FF]/10 px-2.5 py-1 text-[11px] font-semibold text-[#0A66CC]">
                            {itemCategory}
                          </span>
                        )}
                      </div>
                    )}
                    <h3 className="mt-3 line-clamp-2 text-[17px] font-semibold leading-snug">{item.title}</h3>
                    {(duration || startDate || item.lectures) && (
                      <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                        <span className="flex items-center gap-4">
                          {duration && (
                            <span className="flex items-center gap-1.5">
                              <Clock className="size-4" aria-hidden="true" /> {duration}
                            </span>
                          )}
                          {startDate && (
                            <span className="flex items-center gap-1.5">
                              <CalendarDays className="size-4" aria-hidden="true" /> {startDate}
                            </span>
                          )}
                        </span>
                        {item.lectures ? <span>{item.lectures} lectures</span> : null}
                      </div>
                    )}
                    <div aria-hidden="true" className="h-4" />
                    <div className="mt-auto flex items-baseline justify-between pt-4">
                      <span className="flex items-baseline gap-2">
                        <span
                          className={`text-base font-bold ${item.priceMinor <= 0 ? "text-[#0A66CC]" : "text-foreground"}`}
                        >
                          {formatCatalogPrice(item.priceMinor, item.currency)}
                        </span>
                        {discounted && (
                          <span className="text-xs text-muted-foreground line-through">
                            {formatCatalogPrice(item.compareAtPriceMinor!, item.currency)}
                          </span>
                        )}
                      </span>
                      {item.rating !== undefined && (
                        <span className="flex items-center gap-1 text-sm font-semibold text-[#0A66CC]">
                          <Star className="size-4 fill-[#0A84FF] text-[#0A84FF]" aria-hidden="true" />
                          {item.rating}
                        </span>
                      )}
                    </div>
                    <div className="relative z-10 mt-3 flex gap-2">
                      {comingSoon ? (
                        <button
                          type="button"
                          disabled
                          className="inline-flex h-10 flex-1 cursor-not-allowed items-center justify-center rounded-xl border border-border px-3 text-sm font-semibold text-muted-foreground"
                        >
                          Coming Soon
                        </button>
                      ) : (
                        <>
                          <Link
                            to="/resources"
                            className="inline-flex h-10 flex-1 items-center justify-center rounded-xl border border-border px-3 text-sm font-semibold text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF]"
                          >
                            View details
                          </Link>
                          <Link
                            to={`/cart?item=${encodeURIComponent(item.id)}&type=${item.type}`}
                            className="inline-flex h-10 flex-1 items-center justify-center rounded-xl bg-primary px-3 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF] focus-visible:ring-offset-2"
                          >
                            {item.type === "webinar" ? "Register" : "Buy now"}
                          </Link>
                        </>
                      )}
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        )}

        {visible.length < filtered.length && (
          <div className="mt-10 text-center">
            <button
              type="button"
              onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
              className="inline-flex h-12 items-center rounded-xl border border-border px-8 text-sm font-semibold text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF]"
            >
              View more courses
            </button>
          </div>
        )}
      </div>
    </section>
  )
}
