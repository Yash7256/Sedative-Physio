import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react"
import { Link } from "react-router-dom"
import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react"
import gsap from "gsap"

type CaseStudy = {
  id: string
  logo: string
  image: string
  title: string
  description: string
  link: string
  stats: { value: string; label: string }[]
}

const caseStudies: CaseStudy[] = [
  {
    id: "workflow-automation",
    logo: "Northstar",
    image: "/droplet.png",
    title: "AI Workflow Automation for SaaS Company",
    description: "We analyze your workflows, bottlenecks, and revenue opportunities.",
    link: "/contact",
    stats: [
      { value: "+40%", label: "Demo Booking" },
      { value: "+25%", label: "Closing Rate" },
      { value: "3x", label: "Engagement" },
    ],
  },
  {
    id: "patient-intake",
    logo: "Forma Health",
    image: "/droplet.png",
    title: "Patient Intake Automation for Modern Clinics",
    description: "A simpler intake journey gives care teams more time with patients.",
    link: "/contact",
    stats: [
      { value: "+32%", label: "Completion" },
      { value: "2.1x", label: "Capacity" },
      { value: "-45%", label: "Wait Time" },
    ],
  },
  {
    id: "revenue-intelligence",
    logo: "Clearpath",
    image: "/droplet.png",
    title: "Revenue Intelligence for a Growing SaaS Team",
    description: "Shared pipeline signals help teams focus on the deals that matter.",
    link: "/contact",
    stats: [
      { value: "+28%", label: "Qualified Leads" },
      { value: "+19%", label: "Conversion" },
      { value: "4x", label: "Faster Reports" },
    ],
  },
  {
    id: "support-workflows",
    logo: "Orbit Care",
    image: "/droplet.png",
    title: "AI Support Workflows for a Healthtech Platform",
    description: "Helpful automations route common questions to the right answer sooner.",
    link: "/contact",
    stats: [
      { value: "-61%", label: "Response Time" },
      { value: "+34%", label: "Resolution" },
      { value: "2.7x", label: "Satisfaction" },
    ],
  },
  {
    id: "lifecycle-automation",
    logo: "Morrow",
    image: "/droplet.png",
    title: "Lifecycle Automation for a Digital Product",
    description: "Timely, relevant journeys help new users find lasting value.",
    link: "/contact",
    stats: [
      { value: "+29%", label: "Activation" },
      { value: "+18%", label: "Retention" },
      { value: "3.2x", label: "Engagement" },
    ],
  },
]

export function CaseStudyCarousel() {
  const [activeIndex, setActiveIndex] = useState(0)
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window === "undefined" ? 1440 : window.innerWidth,
  )
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false)
  const sectionRef = useRef<HTMLElement>(null)
  const swipeStartX = useRef<number | null>(null)
  const hasMountedRef = useRef(false)
  const isMobile = viewportWidth < 768
  const activeWidth = viewportWidth < 1024 ? viewportWidth * 0.9 : Math.min(860, viewportWidth * 0.9)
  const peekOffset = activeWidth * 0.2 + 110
  const activeSlide = caseStudies[activeIndex]

  useEffect(() => {
    const updateViewport = () => setViewportWidth(window.innerWidth)
    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)")
    const updateMotionPreference = () => setPrefersReducedMotion(motionQuery.matches)
    updateViewport()
    updateMotionPreference()
    window.addEventListener("resize", updateViewport)
    motionQuery.addEventListener("change", updateMotionPreference)
    return () => {
      window.removeEventListener("resize", updateViewport)
      motionQuery.removeEventListener("change", updateMotionPreference)
    }
  }, [])

  useLayoutEffect(() => {
    const section = sectionRef.current
    if (!section) return

    const cards = Array.from(section.querySelectorAll<HTMLElement>(".case-study-card"))
    const activeHeight = viewportWidth >= 1024 ? 420 : 390
    const duration = prefersReducedMotion ? 0 : 0.72

    cards.forEach((card) => {
      const offset = Number(card.dataset.offset)
      const distance = Math.abs(offset)
      const side = distance === 1
      const active = distance === 0
      const x = isMobile ? 0 : -activeWidth / 2 + (active ? 0 : Math.sign(offset) * peekOffset * (side ? 1 : 2.15))
      const y = isMobile ? 0 : -activeHeight / 2
      const scale = active ? 1 : side ? 0.6 : 0.44
      const opacity = active ? 1 : side ? 0.4 : 0

      const cardMotion = {
        x,
        y,
        scale,
        autoAlpha: opacity,
        filter: side ? "blur(1px)" : "blur(0px)",
        borderRadius: isMobile ? 32 : active ? 72 : 36,
        duration,
        ease: prefersReducedMotion ? "none" : "back.out(1.08)",
        overwrite: true,
      }
      if (hasMountedRef.current) gsap.to(card, cardMotion)
      else gsap.set(card, cardMotion)

      const visual = card.querySelector<HTMLElement>(".case-study-visual")
      if (visual) {
        const visualMotion = {
          borderRadius: isMobile ? 24 : active ? 64 : 36,
          duration,
          ease: prefersReducedMotion ? "none" : "back.out(1.08)",
          overwrite: true,
        }
        if (hasMountedRef.current) gsap.to(visual, visualMotion)
        else gsap.set(visual, visualMotion)
      }
    })
    hasMountedRef.current = true

    const activeContent = section.querySelector<HTMLElement>('.case-study-card[data-offset="0"] .case-study-reveal')
    if (activeContent) {
      const items = Array.from(activeContent.querySelectorAll<HTMLElement>("[data-case-reveal]"))
      gsap.set(items, { autoAlpha: prefersReducedMotion ? 1 : 0, y: prefersReducedMotion ? 0 : 12 })
      if (!prefersReducedMotion) {
        gsap.to(items, {
          autoAlpha: 1,
          y: 0,
          duration: 0.38,
          stagger: 0.055,
          delay: 0.12,
          ease: "power2.out",
          overwrite: true,
        })
      }
    }
  }, [activeIndex, activeWidth, isMobile, peekOffset, prefersReducedMotion, viewportWidth])

  function goBy(step: number) {
    setActiveIndex((current) => (current + step + caseStudies.length) % caseStudies.length)
  }

  function goTo(index: number) {
    if (index === activeIndex) return
    setActiveIndex(index)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.target instanceof HTMLElement && ["INPUT", "TEXTAREA"].includes(event.target.tagName)) return
    if (event.key === "ArrowLeft") {
      event.preventDefault()
      goBy(-1)
    } else if (event.key === "ArrowRight") {
      event.preventDefault()
      goBy(1)
    }
  }

  function handlePointerDown(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === "mouse") return
    swipeStartX.current = event.clientX
  }

  function handlePointerUp(event: PointerEvent<HTMLElement>) {
    if (swipeStartX.current === null) return
    const delta = event.clientX - swipeStartX.current
    swipeStartX.current = null
    if (Math.abs(delta) < 48) return
    goBy(delta < 0 ? 1 : -1)
  }

  function handlePointerCancel() {
    swipeStartX.current = null
  }

  return (
    <section
      ref={sectionRef}
      id="case-studies"
      data-scroll-fade
      aria-label="What We've Built case studies"
      aria-roledescription="carousel"
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      className="overflow-hidden bg-white px-4 py-16 text-[#111] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#555] sm:px-8 sm:py-20 lg:px-12 lg:py-16"
      style={{ fontFamily: 'Geist, Inter, sans-serif', touchAction: "pan-y" }}
    >
      <h2 className="mb-8 text-center text-[38px] font-medium leading-[1.05] tracking-[-0.03em] sm:mb-12 sm:text-5xl lg:mb-14 lg:text-[52px]">
        What We&apos;ve Built
      </h2>

      <div className="relative mx-auto max-w-[1440px] md:h-[390px] lg:h-[420px]">
        {caseStudies.map((slide, index) => {
          const rawOffset = index - activeIndex
          const halfCount = caseStudies.length / 2
          const offset = rawOffset > halfCount ? rawOffset - caseStudies.length : rawOffset < -halfCount ? rawOffset + caseStudies.length : rawOffset
          const isActive = offset === 0
          const isSide = Math.abs(offset) === 1

          return (
            <article
              key={slide.id}
              data-offset={offset}
              aria-hidden={!isActive}
              aria-label={`${index + 1} of ${caseStudies.length}: ${slide.title}`}
              className={`case-study-card grid w-[90vw] grid-cols-1 overflow-hidden bg-[#F2F2F2] p-2 shadow-[0_22px_64px_rgba(0,0,0,0.07)] md:absolute md:left-1/2 md:top-1/2 md:h-[390px] md:w-[90vw] md:grid-cols-2 lg:h-[420px] lg:w-[min(860px,90vw)] ${
                isActive
                  ? "relative mx-auto rounded-[32px] md:mx-0 md:rounded-[72px]"
                  : "hidden rounded-[36px] md:grid"
              }`}
              style={{ zIndex: isActive ? 10 : isSide ? 2 : 0, pointerEvents: isActive ? "auto" : "none" }}
            >
              <div className="case-study-visual relative h-[220px] overflow-hidden rounded-[24px] bg-gradient-to-b from-[#3A3C3F] to-[#111214] md:h-full md:rounded-[64px]">
                <img
                  src={slide.image}
                  alt=""
                  draggable={false}
                  onError={(event) => {
                    event.currentTarget.style.display = "none"
                  }}
                  className="h-full w-full object-cover"
                />
              </div>

              <div className="flex min-h-[320px] min-w-0 flex-col justify-between px-5 py-6 sm:px-7 md:min-h-full md:p-7 lg:p-10">
                <div className={`case-study-reveal flex min-h-full flex-col ${isActive ? "" : "opacity-100"}`}>
                  <div data-case-reveal className="flex h-8 items-center gap-2.5">
                    <svg aria-hidden="true" viewBox="0 0 32 32" className="size-7 shrink-0 lg:size-8">
                      <path d="M16 2.5 29.5 16 16 29.5 2.5 16 16 2.5Z" fill="#0A0A0A" />
                      <path d="m11 16 3.4 3.4 7-7" fill="none" stroke="white" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
                    </svg>
                    <span className="text-[17px] font-semibold tracking-[-0.04em]">{slide.logo}</span>
                  </div>

                  <h3 data-case-reveal className="mt-5 line-clamp-2 text-[21px] font-medium leading-[1.15] tracking-[-0.03em] md:text-[23px] lg:mt-5 lg:text-[26px]">
                    {slide.title}
                  </h3>
                  <p data-case-reveal className="mt-3 max-w-[38ch] text-sm leading-[1.5] text-[#555] md:text-[15px] lg:mt-3 lg:text-[15px]">
                    {slide.description}
                  </p>

                  <Link
                    data-case-reveal
                    to={slide.link}
                    className="mt-4 inline-flex w-fit items-center gap-2.5 text-[15px] font-medium text-[#111] underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#555] lg:mt-5"
                    tabIndex={isActive ? 0 : -1}
                  >
                    Read More
                    <span aria-hidden="true" className="grid size-5 place-items-center rounded-full bg-[#777] text-white">
                      <ArrowRight className="size-3" />
                    </span>
                  </Link>

                  <div data-case-reveal className="mt-auto grid grid-cols-3 gap-2 pt-6 md:gap-3 lg:gap-8 lg:pt-6">
                    {slide.stats.map((stat) => (
                      <div key={stat.label} className="min-w-0">
                        <p className="text-[22px] font-normal leading-none tracking-[-0.04em] md:text-2xl lg:text-[28px]">{stat.value}</p>
                        <p className="mt-1.5 text-[10px] leading-[1.25] text-[#555] md:text-[11px] lg:text-[12px]">{stat.label}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </article>
          )
        })}

        <button
          type="button"
          onClick={() => goBy(-1)}
          aria-label="Previous case study"
          className="absolute top-1/2 z-20 hidden size-11 -translate-y-1/2 place-items-center rounded-full bg-[#0A0A0A] text-white shadow-[0_0_0_8px_rgba(255,255,255,0.8),0_10px_30px_rgba(0,0,0,0.16)] transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#555] md:grid"
          style={{ left: `calc(50% - ${activeWidth / 2 + 22}px)` }}
        >
          <ChevronLeft aria-hidden="true" className="size-5" />
        </button>
        <button
          type="button"
          onClick={() => goBy(1)}
          aria-label="Next case study"
          className="absolute top-1/2 z-20 hidden size-11 -translate-y-1/2 place-items-center rounded-full bg-[#0A0A0A] text-white shadow-[0_0_0_8px_rgba(255,255,255,0.8),0_10px_30px_rgba(0,0,0,0.16)] transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#555] md:grid"
          style={{ left: `calc(50% + ${activeWidth / 2 - 22}px)` }}
        >
          <ChevronRight aria-hidden="true" className="size-5" />
        </button>
      </div>

      <div className="mt-8 flex items-center justify-center gap-4 lg:mt-8" aria-label="Choose a case study">
        <button
          type="button"
          onClick={() => goBy(-1)}
          aria-label="Previous case study"
          className="grid size-11 place-items-center rounded-full bg-[#0A0A0A] text-white shadow-[0_0_0_6px_rgba(255,255,255,0.8),0_8px_24px_rgba(0,0,0,0.14)] transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#555] md:hidden"
        >
          <ChevronLeft aria-hidden="true" className="size-5" />
        </button>

        <div className="flex items-center gap-2" role="group" aria-label="Case study slides">
          {caseStudies.map((slide, index) => (
            <button
              key={slide.id}
              type="button"
              onClick={() => goTo(index)}
              aria-label={`Show case study ${index + 1}: ${slide.title}`}
              aria-current={index === activeIndex ? "true" : undefined}
              className={`h-2.5 rounded-full transition-[width,background] duration-200 focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-[#555] ${
                index === activeIndex
                  ? "w-10 bg-gradient-to-r from-[#F5B79B] via-[#C5A7E8] to-[#8BC5ED]"
                  : "w-2 bg-[#D9D9D9] hover:bg-[#999]"
              }`}
            />
          ))}
        </div>

        <button
          type="button"
          onClick={() => goBy(1)}
          aria-label="Next case study"
          className="grid size-11 place-items-center rounded-full bg-[#0A0A0A] text-white shadow-[0_0_0_6px_rgba(255,255,255,0.8),0_8px_24px_rgba(0,0,0,0.14)] transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#555] md:hidden"
        >
          <ChevronRight aria-hidden="true" className="size-5" />
        </button>
      </div>

      <span className="sr-only" aria-live="polite" aria-atomic="true">
        Showing case study {activeIndex + 1} of {caseStudies.length}: {activeSlide.title}
      </span>
    </section>
  )
}
