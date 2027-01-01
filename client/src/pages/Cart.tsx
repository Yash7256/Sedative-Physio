import { Link, useSearchParams } from "react-router-dom"
import highlights from "@/components/home/course-highlights.json"

export function Cart() {
  const [searchParams] = useSearchParams()
  const itemId = searchParams.get("item")
  const item = highlights.find((highlight) => highlight.id === itemId)

  if (!item) {
    return (
      <section className="mx-auto flex min-h-[55vh] max-w-3xl flex-col items-center justify-center px-6 text-center">
        <h1 className="text-3xl font-semibold tracking-tight text-[#1e2233]">Your cart is empty</h1>
        <p className="mt-3 max-w-md text-[#686a6b]">Choose a course or webinar from the highlights to see its details here.</p>
        <Link to="/#course-highlights" className="mt-6 rounded-full bg-[#1683f6] px-6 py-3 text-sm font-semibold text-white">
          Browse highlights
        </Link>
      </section>
    )
  }

  return (
    <section className="mx-auto w-full max-w-5xl px-5 py-10 sm:px-8 sm:py-14">
      <Link to="/#course-highlights" className="text-sm font-medium text-[#555] underline underline-offset-4">
        Back to highlights
      </Link>
      <h1 className="mt-5 text-3xl font-semibold tracking-tight text-[#111] sm:text-4xl">Your cart</h1>

      <article className="mt-8 grid overflow-hidden rounded-3xl border border-[#e8e8e8] bg-white shadow-sm md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <div className="min-h-56 bg-[#f2f2f2]">
          <img src={item.image} alt="" className="h-full min-h-56 w-full object-cover" />
        </div>
        <div className="p-6 sm:p-8">
          <p className="text-sm font-semibold uppercase tracking-wider text-[#686a6b]">{item.cta === "Purchase" ? "Course" : "Webinar"}</p>
          <h2 className="mt-2 text-2xl font-semibold leading-tight tracking-tight text-[#111]">{item.title}</h2>
          <p className="mt-4 leading-relaxed text-[#555]">{item.description}</p>

          <dl className="mt-7 grid grid-cols-2 gap-x-5 gap-y-5 border-t border-[#e8e8e8] pt-6 sm:grid-cols-3">
            {item.stats.map((stat) => (
              <div key={stat.label}>
                <dt className="text-xs text-[#686a6b]">{stat.label}</dt>
                <dd className="mt-1 text-sm font-semibold text-[#111]">{stat.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </article>
    </section>
  )
}
