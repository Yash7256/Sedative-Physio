import { ArrowRight } from "lucide-react"
import { Link } from "react-router-dom"
import { SmartImage } from "../components/SmartImage"
import courseHighlights from "../components/home/course-highlights.json"

const resourceCategories = [
  { title: "3D Anatomy Models", detail: "100+ Models", img: "/mockup/bento2.webp" },
  { title: "Notes", detail: "Handwritten Notes", img: "/mockup/bento3.webp" },
  { title: "AI Assistant", detail: "Clear Your Doubts 24/7", img: "/mockup/bento4.webp" },
  { title: "Journal", detail: "100+ Journals", img: "/mockup/bento5.webp" },
  { title: "Podcast", detail: "World Class Physiotherapists", img: "/mockup/bento6.webp" },
]

export function Resources() {
  return (
    <div className="resources-page overflow-hidden bg-[#f6f6f4] text-[#0b0b0c]">
      <section data-scroll-fade className="hero-fade px-5 pb-10 pt-8 sm:px-10 lg:px-[52px]">
        <div className="mx-auto max-w-[1120px]">
          <h1 className="text-[clamp(2rem,7vw,4.35rem)] font-bold leading-[1.01] tracking-[-.04em] lg:text-[clamp(2rem,5.5vw,3.6rem)]">
            Resources
          </h1>
          <p className="mt-4 max-w-[320px] text-[10px] leading-[1.45] text-[#686a6b] sm:mt-6 sm:max-w-[555px] sm:text-base md:text-[18px]">
            Courses, webinars, study notes, 3D anatomy models, journals, and podcasts — everything you need to
            learn physiotherapy in one place.
          </p>
        </div>
      </section>

      <section data-scroll-fade className="px-5 py-10 sm:px-10 sm:py-14 lg:px-[52px]">
        <div className="mx-auto max-w-[1120px]">
          <h2 className="text-[clamp(1.5rem,4.5vw,3rem)] font-bold leading-none tracking-[-.04em]">
            Featured Courses &amp; Webinars
          </h2>
          <div className="mt-8 grid gap-6 md:grid-cols-2">
            {courseHighlights.map((item) => {
              const fee = item.stats.find((stat) => stat.label.toLowerCase().includes("fee"))
              return (
                <article
                  key={item.id}
                  data-reveal
                  className="group overflow-hidden rounded-[18px] border border-black/[0.06] bg-white"
                >
                  <div className="aspect-video overflow-hidden">
                    <SmartImage
                      src={item.image}
                      alt={item.title}
                      className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]"
                    />
                  </div>
                  <div className="p-5 sm:p-7">
                    <h3 className="text-lg font-semibold tracking-[-.03em] sm:text-xl">{item.title}</h3>
                    <p className="mt-2 line-clamp-3 text-sm leading-[1.5] text-[#686a6b]">{item.description}</p>
                    <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
                      <span className="text-sm font-semibold">{fee?.value ?? ""}</span>
                      <Link
                        to={item.link}
                        className="inline-flex items-center gap-2 rounded-full bg-[#0b0b0c] px-5 py-2.5 text-sm font-medium text-[#ececec] transition-transform hover:-translate-y-0.5"
                      >
                        {item.cta}
                        <ArrowRight className="size-4" />
                      </Link>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        </div>
      </section>

      <section data-scroll-fade className="px-5 py-10 sm:px-10 sm:py-14 lg:px-[52px]">
        <div className="mx-auto max-w-[1120px]">
          <h2 className="text-[clamp(1.5rem,4.5vw,3rem)] font-bold leading-none tracking-[-.04em]">
            Explore More
          </h2>
          <div className="mt-6 grid grid-cols-2 gap-x-3 gap-y-6 sm:mt-10 sm:gap-x-8 sm:gap-y-10 xl:grid-cols-3">
            {resourceCategories.map(({ title, detail, img }) => (
              <article key={title} data-reveal className="group min-w-0">
                <div className="relative aspect-square overflow-hidden rounded-[16px] border border-black/[0.06]">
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
        </div>
      </section>

      <section data-scroll-fade className="px-5 py-14 sm:px-10 sm:py-16 lg:px-[52px]">
        <div className="mx-auto max-w-[1120px] text-center" data-reveal>
          <h2 className="mx-auto max-w-[520px] text-[clamp(1.8rem,3.8vw,3.4rem)] font-bold leading-[1.06] tracking-[-0.04em] lg:text-[clamp(1.8rem,3.5vw,3rem)]">
            Need help finding the right resource?
          </h2>
          <Link
            to="/contact"
            className="group mt-8 inline-flex items-center gap-2.5 rounded-full bg-[#0b0b0c] px-7 py-3.5 text-sm font-medium text-[#ececec] transition-transform hover:-translate-y-0.5"
          >
            Get in touch
            <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
          </Link>
        </div>
      </section>
    </div>
  )
}
