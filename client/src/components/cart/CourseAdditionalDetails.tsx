import { isOrthopedicsCourse } from "@/components/cart/CourseLearningOutcomes"

export function CourseAdditionalDetails({ slug, title }: { slug: string; title: string }) {
  if (!isOrthopedicsCourse(slug, title)) return null

  return (
    <details className="group mt-5 rounded-xl border border-black/10 bg-white/70">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 [&::-webkit-details-marker]:hidden">
        <span className="text-sm font-semibold text-[#171717]">Additional details</span>
        <span aria-hidden="true" className="shrink-0 text-lg leading-none text-[#77797b] transition-transform group-open:rotate-45">+</span>
      </summary>
      <dl className="grid gap-3 border-t border-black/[0.07] px-4 py-4 text-sm sm:grid-cols-2">
        <div><dt className="text-xs text-[#77797b]">Batch</dt><dd className="mt-1 font-medium text-[#333538]">LIVE lectures</dd></div>
        <div><dt className="text-xs text-[#77797b]">Schedule</dt><dd className="mt-1 font-medium text-[#333538]">6 lectures/week for 2 months</dd></div>
        <div><dt className="text-xs text-[#77797b]">Starts</dt><dd className="mt-1 font-medium text-[#333538]">Jan 2027</dd></div>
        <div><dt className="text-xs text-[#77797b]">Time</dt><dd className="mt-1 font-medium text-[#333538]">9:30 to 10:30 PM</dd></div>
      </dl>
    </details>
  )
}
