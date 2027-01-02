import { ArrowRight, Award, Box, GraduationCap, NotebookPen, Quote } from "lucide-react"
import { useQuery } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import { Link } from "react-router-dom"

import { getPublicQuiz } from "@/lib/quizzes"
import { SmartImage } from "../components/SmartImage"
import { AllCourses } from "../components/home/AllCourses"
import { TestimonialCarousel, useHeroReveal } from "../components/home/animations"
import Faq from "../components/home/FaqSection"
import Stats from "../components/home/StatsSection"
import { colleges, feedbacks } from "../lib/feedback"

const heroSlides = ["/hero1.jpeg", "/hero2.jpeg", "/hero1.jpeg"]

const featureStrip = [
  { icon: GraduationCap, label: "Courses" },
  { icon: NotebookPen, label: "Free notes" },
  { icon: Box, label: "3D anatomy" },
  { icon: Award, label: "Certificates" },
]

export function Home() {
  const heroRef = useHeroReveal()
  const publicQuiz = useQuery({ queryKey: ["user", "public-quiz"], queryFn: getPublicQuiz })
  const [heroIndex, setHeroIndex] = useState(0)
  const [heroAnimated, setHeroAnimated] = useState(true)

  // Auto-advance right-to-left; the duplicated first slide makes the loop seamless.
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const timer = setInterval(() => setHeroIndex((i) => i + 1), 4000)
    return () => clearInterval(timer)
  }, [])

  const handleHeroSlideEnd = () => {
    if (heroIndex !== heroSlides.length - 1) return
    setHeroAnimated(false)
    setHeroIndex(0)
    requestAnimationFrame(() => requestAnimationFrame(() => setHeroAnimated(true)))
  }

  return (
    <div className="home-page overflow-hidden bg-[#f6f6f4] text-[#0b0b0c]">

      {/* Hero */}
      <section ref={heroRef} className="hero relative overflow-hidden bg-background pb-8 pt-4 text-foreground lg:pt-6">
        <div className="hero-container mx-auto grid w-full max-w-[1400px] items-center gap-16 px-5 py-0 min-[768px]:px-12 min-[1280px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] min-[1280px]:gap-20 min-[1280px]:max-[1439px]:gap-16">
          <div className="hero-left">
            <p className="flex items-center gap-2 text-base text-muted-foreground">
              <img src="/icons/verify.svg" alt="" className="size-5" /> Trusted by 600+ Physiotherapy students
            </p>
            <h1 className="mt-6 text-[40px] font-bold leading-[1.1] tracking-[-.02em] min-[640px]:text-[48px] min-[1280px]:max-[1439px]:text-[44px]">
              Simplifying <span className="text-[#0A84FF]">Physiotherapy</span>
              <br className="hidden min-[640px]:block" />
              Education.
            </h1>
            <p className="mt-6 max-w-[640px] text-[15px] leading-relaxed text-muted-foreground [text-wrap:balance]">
              Learn physiotherapy with expert-led courses, free study notes, 3D anatomy and certifications.
            </p>
            <div className="mt-8 flex flex-col gap-3 min-[640px]:flex-row">
              <Link
                to="/about"
                className="group inline-flex h-14 items-center justify-center gap-2 rounded-full bg-primary px-8 text-base font-semibold text-primary-foreground transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF] focus-visible:ring-offset-2"
              >
                Start learning <ArrowRight className="size-5 transition-transform group-hover:translate-x-1" />
              </Link>
              <Link
                to="/resources"
                className="inline-flex h-14 items-center justify-center rounded-full border border-border bg-transparent px-8 text-base font-semibold text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF] focus-visible:ring-offset-2"
              >
                Free notes
              </Link>
            </div>
          </div>

          <div className="hero-visual w-full">
            <div
              role="region"
              aria-roledescription="carousel"
              aria-label="Hero images"
              className="w-full overflow-hidden rounded-[32px]"
            >
              <div
                className="flex w-full"
                style={{
                  transform: `translateX(-${heroIndex * 100}%)`,
                  transition: heroAnimated ? "transform 700ms ease-in-out" : "none",
                }}
                onTransitionEnd={handleHeroSlideEnd}
              >
                {heroSlides.map((src, i) => (
                  <img
                    key={i}
                    src={src}
                    alt={i === heroSlides.length - 1 ? "" : `Sedative Physio learning image ${i + 1}`}
                    loading={i === 0 ? "eager" : "lazy"}
                    aria-hidden={i === heroSlides.length - 1}
                    className="block h-auto w-full shrink-0"
                  />
                ))}
              </div>
            </div>
            <div className="mt-4 flex items-center justify-center gap-2">
              {heroSlides.slice(0, -1).map((_, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={`Show image ${i + 1}`}
                  aria-current={heroIndex % (heroSlides.length - 1) === i}
                  onClick={() => {
                    setHeroAnimated(true)
                    setHeroIndex(i)
                  }}
                  className={`size-2.5 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF] focus-visible:ring-offset-2 ${
                    heroIndex % (heroSlides.length - 1) === i ? "bg-foreground" : "bg-muted-foreground/40 hover:bg-muted-foreground/70"
                  }`}
                />
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Feature strip */}
      <section className="border-t border-border bg-background">
        <div className="mx-auto grid w-full max-w-[1400px] grid-cols-2 gap-x-6 gap-y-8 px-5 py-6 min-[768px]:px-12 md:grid-cols-4">
          {featureStrip.map(({ icon: Icon, label }) => (
            <div key={label} className="flex flex-col items-center gap-3 text-center">
              <span className="flex size-12 items-center justify-center rounded-full bg-[#0A84FF]/10 text-[#0A84FF]">
                <Icon className="size-6" aria-hidden="true" />
              </span>
              <span className="text-sm font-semibold text-foreground">{label}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="cl">
        <p className="cl-title">Students from these colleges have learned with us</p>
        <div className="marquee">
          <div className="marquee-track marquee-track-strip">
            {[0, 1].map((set) => (
              <div key={set} className="flex shrink-0 items-center pr-3">
                {colleges.map((college) => (
                  <span key={`${college}-${set}`} className="cl-name">
                    {college}
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>
      </section>

      <Stats />

      <AllCourses />

      {publicQuiz.data && (
        <section id="public-quizzes" className="border-t border-border bg-background">
          <div className="mx-auto w-full max-w-[1400px] px-5 py-14 text-center min-[768px]:px-12">
            <h2 className="text-3xl font-bold tracking-[-.02em] text-foreground sm:text-4xl">Public Quiz</h2>
            <p className="mx-auto mt-3 max-w-xl text-base text-muted-foreground">
              Open to everyone — test your physiotherapy basics and see where you stand on the leaderboard.
            </p>
            <Link
              to="/public-quiz"
              className="mt-6 inline-flex h-12 items-center rounded-full bg-primary px-8 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF] focus-visible:ring-offset-2"
            >
              Attempt the public quiz
            </Link>
          </div>
        </section>
      )}

      {/* Dr. Akshay */}
      <section data-scroll-fade className="px-5 py-12 sm:px-10 sm:py-20 lg:px-[52px] lg:py-16">
        <div className="mx-auto max-w-[1120px] overflow-hidden rounded-[16px] bg-[#0b0b0c] sm:rounded-[22px] lg:grid lg:grid-cols-[.9fr_.75fr_1.05fr]">

          {/* Mobile: 2-col side-by-side. Desktop: single column inside the 3-col grid */}
          <div className="grid grid-cols-2 lg:contents">

            {/* Left dark panel */}
            <div className="flex min-h-[220px] flex-col justify-between p-5 text-[#ececec] sm:min-h-[300px] sm:p-8" data-reveal>
              <p className="text-[10px] uppercase leading-[1.2] tracking-[.08em] text-[#bcbcbc] sm:text-base">
                Why we built
                <br />
                Sedative Physio
              </p>
              <div>
                <Quote className="mb-2 size-8 text-[#3c3c3c] sm:mb-5 sm:size-14" fill="currentColor" strokeWidth={0} />
                <h2 className="text-[clamp(1rem,4vw,2.8rem)] font-bold leading-[1.05] tracking-[-.04em]">
                  Dr. Akshay Kumar PT
                </h2>
                <p className="mt-1 text-[10px] text-[#bcbcbc] sm:mt-2 sm:text-sm">Physiotherapist &amp; Educator</p>
              </div>
            </div>

            {/* Photo panel */}
            <div className="min-h-[220px] overflow-hidden sm:min-h-[300px]">
              <SmartImage
                data-parallax
                src="/team/akshay.jpg"
                alt="Dr. Akshay Kumar"
                className="h-full w-full object-cover object-center"
              />
            </div>
          </div>

          {/* Quote text - hidden on mobile, visible on desktop (3rd column) */}
          <div className="hidden items-center bg-[#f0f0ef] p-6 sm:min-h-[300px] sm:p-8 lg:flex" data-reveal>
            <p className="max-w-[410px] text-base leading-[1.55] text-[#3e3f40]">
              With years of clinical experience across musculoskeletal, neurological and sports physiotherapy,
              Dr. Akshay Kumar founded Sedative Physio to bridge clinical practice and accessible education. The
              platform helps students master complex subjects with structured courses, 3D models, notes and
              practical insight.
            </p>
          </div>
        </div>
      </section>

      {/* Testimonials */}
      <TestimonialCarousel feedbacks={feedbacks} />
      <Faq />
    </div>
  )
}
