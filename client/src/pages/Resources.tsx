import { useEffect, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { ArrowRight, Sparkles, X } from "lucide-react"
import posthog from "posthog-js"
import { Link } from "react-router-dom"
import { SmartImage } from "../components/SmartImage"
import { CourseAdditionalDetails } from "../components/cart/CourseAdditionalDetails"
import { CourseLearningOutcomes } from "../components/cart/CourseLearningOutcomes"
import { fetchCatalog, fetchCatalogItemDetails, formatCatalogPrice, type CatalogItem } from "../lib/catalog"

type ResourceFilter = "all" | "courses" | "webinars"

export function Resources() {
  const [activeFilter, setActiveFilter] = useState<ResourceFilter>("all")
  const [selectedItem, setSelectedItem] = useState<CatalogItem | null>(null)
  const detailsDialog = useRef<HTMLDialogElement>(null)
  const catalog = useQuery({ queryKey: ["public", "catalog"], queryFn: fetchCatalog })
  const details = useQuery({
    queryKey: ["public", "catalog-item", selectedItem?.type, selectedItem?.id],
    queryFn: () => fetchCatalogItemDetails(selectedItem!.type, selectedItem!.id),
    enabled: selectedItem !== null,
  })

  useEffect(() => {
    const dialog = detailsDialog.current
    if (!dialog) return
    if (selectedItem && !dialog.open) dialog.showModal()
    if (!selectedItem && dialog.open) dialog.close()
  }, [selectedItem])

  const resources = (catalog.data ?? []).filter((item) => {
    if (activeFilter === "all") return true
    return activeFilter === "webinars" ? item.type === "webinar" : item.type === "course"
  })

  return (
    <div
      className="resources-page min-h-screen overflow-hidden text-[#0b0b0c]"
      style={{
        background: "linear-gradient(357deg, #fff 0%, #f6f6f4 32.62%, #e7e8e6 64.28%, #ebebeb 101.28%)",
      }}
    >
      <main className="mx-auto max-w-[1280px] px-4 pb-20 sm:px-5 lg:px-[52px]">
        <section
          data-scroll-fade
          className="mx-auto grid max-w-[1200px] items-center gap-8 py-12 sm:grid-cols-2 sm:gap-10 sm:py-16"
        >
          <div className="relative aspect-square w-full overflow-hidden rounded-[12px] bg-[#e9e9e7] sm:rounded-[18px]">
            <SmartImage
              data-parallax
              src="/mockup/bento4.webp"
              alt="Sedative Physio AI assistant"
              loading="eager"
              className="h-full w-full object-cover"
            />
            <span className="absolute right-3 top-3 rounded-full bg-white/90 px-3 py-1 text-[10px] font-bold tracking-[.08em] text-[#55575a]">
              COMING SOON
            </span>
          </div>
          <div className="flex max-w-[520px] flex-col items-start" data-reveal>
            <p className="flex items-center gap-1.5 text-sm text-[#737477]">
              <Sparkles className="size-4 text-[#1683f6]" /> AI Assistant
            </p>
            <h1 className="mt-3 text-[clamp(2rem,7vw,4.35rem)] font-bold leading-[.98] tracking-[-.055em]">
              Your Physiotherapy Companion
            </h1>
            <p className="mt-4 max-w-[460px] text-[15px] leading-[1.5] text-[#686a6b] sm:text-base md:text-lg">
              Ask clinical questions, simplify complex concepts, and get personalized learning support.
            </p>
          </div>
        </section>

        <section aria-label="Resource filters" className="border-y border-black/10 py-5">
          <div className="flex flex-wrap gap-2">
            {([
              ["all", "All"],
              ["courses", "Courses"],
              ["webinars", "Webinars"],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  if (key !== activeFilter) posthog.capture("resource_filter_selected", { filter: key })
                  setActiveFilter(key)
                }}
                aria-pressed={activeFilter === key}
                className={`inline-flex items-center rounded-full border px-4 py-2 text-xs font-medium transition-colors ${
                  activeFilter === key
                    ? "border-[#111214] bg-[#111214] text-white"
                    : "border-black/20 bg-transparent text-[#626467] hover:border-black/45 hover:text-black"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </section>

        <section aria-live="polite" className="mt-9 sm:mt-12">
          <div className="mb-5 flex items-end justify-between gap-4">
            <h2 className="text-[clamp(1.5rem,4.5vw,2.4rem)] font-bold tracking-[-.045em]">
              {activeFilter === "webinars" ? "Live Webinars" : activeFilter === "courses" ? "Courses" : "Courses & Webinars"}
            </h2>
            {!catalog.isLoading && !catalog.isError && <span className="text-xs text-[#696b6d]">{resources.length} available</span>}
          </div>

          {catalog.isLoading ? (
            <p className="rounded-2xl border border-black/10 px-5 py-10 text-center text-sm text-[#6b6d70]">Loading courses and webinars…</p>
          ) : catalog.isError ? (
            <p role="alert" className="rounded-2xl border border-black/10 px-5 py-10 text-center text-sm text-[#6b6d70]">
              We couldn’t load the catalogue right now. Please try again shortly.
            </p>
          ) : resources.length ? (
            <div className="grid grid-cols-1 gap-4 min-[520px]:grid-cols-2 lg:grid-cols-3">
              {resources.map((item) => {
                return (
                  <article key={item.id} className="group min-w-0">
                    <div className="relative aspect-[1.18] overflow-hidden rounded-[12px] bg-[#dedfdd] sm:rounded-[18px]">
                      <SmartImage
                        src={item.thumbnail || (item.type === "webinar" ? "/highlights/webinar.webp" : "/highlights/ortho-masterclass.webp")}
                        alt={item.title}
                        className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.035]"
                      />
                      <span className="absolute right-2 top-2 rounded-full bg-white/90 px-2.5 py-1 text-[9px] font-bold tracking-wide text-[#55575a]">
                        {item.type === "webinar" ? "WEBINAR" : "COURSE"}
                      </span>
                    </div>
                    <div className="mt-3 flex items-start justify-between gap-3 sm:mt-4">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold leading-snug tracking-[-.025em] sm:text-base">{item.title}</h3>
                        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#77797b] sm:text-sm">{item.description || "Explore this learning resource from Sedative Physio."}</p>
                      </div>
                      <span className="shrink-0 text-sm font-semibold">{formatCatalogPrice(item.priceMinor, item.currency)}</span>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#77797b]">
                      {item.type === "course" && item.estimatedHours != null && <span>{item.estimatedHours} hours</span>}
                      {item.type === "webinar" && item.startsAt && <span>{new Date(item.startsAt).toLocaleDateString()}</span>}
                      {item.type === "webinar" && item.durationMinutes != null && <span>{item.durationMinutes} min</span>}
                      <span>{item.language}</span>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Link
                        to={`/cart?item=${encodeURIComponent(item.id)}&type=${item.type}`}
                        onClick={() => posthog.capture("resource_purchase_clicked", { item_id: item.id, item_type: item.type, price_minor: item.priceMinor, currency: item.currency, source: "card" })}
                        className="inline-flex items-center gap-2 rounded-full border border-black/15 px-4 py-2 text-xs font-medium transition-colors hover:bg-[#111214] hover:text-white sm:text-sm"
                      >
                        {item.type === "webinar" ? "Register" : "Buy now"}
                        <ArrowRight className="size-3.5" />
                      </Link>
                      <button
                        type="button"
                        onClick={() => {
                          posthog.capture("resource_details_viewed", { item_id: item.id, item_type: item.type, price_minor: item.priceMinor, currency: item.currency })
                          setSelectedItem(item)
                        }}
                        className="inline-flex items-center gap-2 rounded-full border border-black/15 bg-white/60 px-4 py-2 text-xs font-medium transition-colors hover:bg-white sm:text-sm"
                      >
                        View details
                      </button>
                    </div>
                  </article>
                )
              })}
            </div>
          ) : (
            <p className="rounded-2xl border border-black/10 px-5 py-10 text-center text-sm text-[#6b6d70]">
              No resources in this category yet.
            </p>
          )}
        </section>

        {selectedItem && (
          <dialog
            ref={detailsDialog}
            aria-labelledby="resource-details-title"
            onClose={() => setSelectedItem(null)}
            onClick={(event) => {
              if (event.target === event.currentTarget) detailsDialog.current?.close()
            }}
            className="fixed inset-0 m-auto flex h-[min(90dvh,760px)] w-[min(720px,calc(100%-2rem))] flex-col overflow-hidden rounded-2xl bg-white p-0 text-[#111214] shadow-2xl backdrop:bg-black/55"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-black/10 bg-white px-5 py-4 sm:px-7">
              <p className="text-xs font-semibold uppercase tracking-[.12em] text-[#707276]">
                {selectedItem.type === "course" ? "Course details" : "Webinar details"}
              </p>
              <button
                type="button"
                onClick={() => detailsDialog.current?.close()}
                aria-label="Close details"
                className="grid size-9 place-items-center rounded-full border border-black/10 hover:bg-black/5"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain [touch-action:pan-y]">
              {details.isLoading ? (
                <p className="px-5 py-12 text-center text-sm text-[#686a6b] sm:px-7">Loading complete details…</p>
              ) : details.isError ? (
                <p role="alert" className="px-5 py-12 text-center text-sm text-[#686a6b] sm:px-7">We couldn’t load the full details right now. Please try again.</p>
              ) : details.data ? (
                <div className="px-5 py-6 sm:px-7 sm:py-8">
                <h2 id="resource-details-title" className="text-2xl font-semibold leading-tight tracking-tight sm:text-3xl">{details.data.title}</h2>
                <dl className="mt-6 grid grid-cols-2 gap-4 border-y border-black/10 py-5 sm:grid-cols-3">
                  <div><dt className="text-xs text-[#77797b]">Price</dt><dd className="mt-1 text-sm font-semibold">{formatCatalogPrice(details.data.priceMinor, details.data.currency)}</dd></div>
                  <div><dt className="text-xs text-[#77797b]">Language</dt><dd className="mt-1 text-sm font-semibold">{details.data.language}</dd></div>
                  {details.data.type === "course" ? (
                    <>
                      <div><dt className="text-xs text-[#77797b]">Level</dt><dd className="mt-1 text-sm font-semibold">{details.data.level}</dd></div>
                      {details.data.estimatedHours != null && <div><dt className="text-xs text-[#77797b]">Estimated hours</dt><dd className="mt-1 text-sm font-semibold">{details.data.estimatedHours}</dd></div>}
                    </>
                  ) : (
                    <>
                      <div><dt className="text-xs text-[#77797b]">Date and time</dt><dd className="mt-1 text-sm font-semibold">{details.data.startsAt ? new Date(details.data.startsAt).toLocaleString() : "To be announced"}</dd></div>
                      <div><dt className="text-xs text-[#77797b]">Duration</dt><dd className="mt-1 text-sm font-semibold">{details.data.durationMinutes} minutes</dd></div>
                      {details.data.capacity != null && <div><dt className="text-xs text-[#77797b]">Seats</dt><dd className="mt-1 text-sm font-semibold">{details.data.capacity}</dd></div>}
                    </>
                  )}
                </dl>

                {details.data.type === "course" && <div className="mt-6"><CourseLearningOutcomes slug={details.data.slug} title={details.data.title} highlights={details.data.highlights} /><CourseAdditionalDetails slug={details.data.slug} title={details.data.title} /></div>}

                {details.data.type === "course" && details.data.sections.length > 0 && (
                  <section className="mt-7">
                    <h3 className="text-base font-semibold">Course curriculum</h3>
                    <div className="mt-3 divide-y divide-black/10 rounded-xl border border-black/10">
                      {details.data.sections.map((section) => (
                        <article key={section.id} className="px-4 py-3">
                          <h4 className="text-sm font-semibold">{section.title}</h4>
                          {section.description && <p className="mt-1 text-sm text-[#686a6b]">{section.description}</p>}
                          {section.lessons.length > 0 && <ul className="mt-2 space-y-1.5 text-sm text-[#686a6b]">
                            {section.lessons.map((lesson) => <li key={lesson.id} className="flex justify-between gap-3"><span>{lesson.title}{lesson.isPreview ? " · Preview" : ""}</span>{lesson.duration != null && <span className="shrink-0">{lesson.duration} min</span>}</li>)}
                          </ul>}
                        </article>
                      ))}
                    </div>
                  </section>
                )}

                <Link
                  to={`/cart?item=${encodeURIComponent(details.data.id)}&type=${details.data.type}`}
                  onClick={() => {
                    posthog.capture("resource_purchase_clicked", { item_id: details.data.id, item_type: details.data.type, price_minor: details.data.priceMinor, currency: details.data.currency, source: "details_dialog" })
                    detailsDialog.current?.close()
                  }}
                  className="mt-7 inline-flex items-center gap-2 rounded-full bg-[#111214] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#34363a]"
                >
                  {details.data.type === "webinar" ? "Register" : "Buy now"}
                  <ArrowRight className="size-4" />
                </Link>
                </div>
              ) : null}
            </div>
          </dialog>
        )}

        {/* Explore More section temporarily hidden.
        <section className="mt-16 sm:mt-24">
          <h2 className="text-[clamp(1.5rem,4.5vw,2.4rem)] font-bold tracking-[-.045em]">Explore More</h2>
          <div className="mt-6 grid grid-cols-2 gap-x-3 gap-y-6 sm:mt-8 sm:gap-x-8 sm:gap-y-10 xl:grid-cols-3">
            {resourceCategories.map(({ title, detail, img }) => (
              <article key={title} className="group min-w-0">
                <div className="relative aspect-square overflow-hidden rounded-[12px] border border-black/[0.06] sm:rounded-[18px]">
                  <SmartImage
                    data-parallax
                    src={img}
                    alt={title}
                    className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]"
                  />
                </div>
                <h3 className="mt-2 text-sm font-medium tracking-[-.03em] sm:mt-4 sm:text-xl">{title}</h3>
                <p className="mt-0.5 text-xs text-[#686a6b] sm:mt-1 sm:text-base">{detail}</p>
              </article>
            ))}
          </div>
        </section>
        */}

        <section className="mt-16 overflow-hidden rounded-[18px] bg-[#575757] px-7 py-10 text-white sm:mt-24 sm:px-12 sm:py-14">
          <h2 className="text-[clamp(2rem,4vw,4rem)] font-bold tracking-[-.055em]">Coming Soon</h2>
          <p className="mt-4 max-w-[690px] text-sm leading-relaxed text-white/75">
            We’re continuously expanding our resource library. More tools and materials will be added soon to support your learning journey.
          </p>
          <div className="mt-7 flex flex-wrap gap-2">
            {["Study Guides", "Clinical Protocols", "Video Tutorials", "Research Papers"].map((item) => (
              <span key={item} className="rounded-full border border-white/25 bg-white/10 px-3 py-1.5 text-xs text-white/80">
                {item}
              </span>
            ))}
          </div>
        </section>
      </main>
    </div>
  )
}
