const ORTHOPEDICS_TOPICS = [
  {
    title: "Fractures",
    topics: ["Upper Limb Fractures", "Lower Limb Fractures", "Spine Fracture", "Fracture Healing"],
  },
  {
    title: "Spine deformities & injuries",
    topics: ["Whiplash injury", "Spondylolisthesis", "Spondylitis", "Spondylolysis", "Deformities", "Ankylosing Spondylitis", "PIVD"],
  },
  {
    title: "Bone Infections",
    topics: ["Osteomyelitis", "Spine TB", "Septic arthritis"],
  },
  {
    title: "Metabolic Bone Disorders",
    topics: ["Osteomalacia", "Osteoporosis", "Rickets"],
  },
  {
    title: "Bone Tumor",
    topics: ["Osteosarcoma", "Osteochondroma", "Osteoid osteoma"],
  },
  {
    title: "Joint Disorders",
    topics: ["Gout", "RA", "OA"],
  },
  {
    title: "Orthopedic surgeries",
    topics: ["ACL reconstruction", "TKR", "Rotator cuff repair", "Arthrodesis", "Amputation"],
  },
]

type CourseLearningOutcomesProps = {
  slug: string
  title: string
  highlights: string[]
}

export function isOrthopedicsCourse(slug: string, title: string): boolean {
  const identity = `${slug} ${title}`.toLowerCase()
  return identity.includes("orthoped") || identity.includes("orthopaed")
}

export function CourseLearningOutcomes({ slug, title, highlights }: CourseLearningOutcomesProps) {
  const isOrthopedics = isOrthopedicsCourse(slug, title)

  if (!isOrthopedics && highlights.length === 0) return null

  return (
    <details className="group rounded-xl border border-black/10 bg-white/70">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 [&::-webkit-details-marker]:hidden">
        <span>
          <span className="block text-sm font-semibold text-[#171717]">What you’ll learn</span>
          <span className="mt-0.5 block text-xs text-[#77797b]">{isOrthopedics ? "7 topic areas" : `${highlights.length} learning outcomes`}</span>
        </span>
        <span aria-hidden="true" className="shrink-0 text-lg leading-none text-[#77797b] transition-transform group-open:rotate-45">+</span>
      </summary>
      <div className="border-t border-black/[0.07] px-4 py-4">
        {isOrthopedics ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {ORTHOPEDICS_TOPICS.map((group) => (
              <article key={group.title} className="rounded-xl border border-black/[0.07] bg-[#fbfbfa] p-4">
                <h3 className="text-sm font-semibold text-[#262729]">{group.title}</h3>
                <ol className="mt-2 list-inside list-decimal space-y-1 text-sm leading-relaxed text-[#626467]">
                  {group.topics.map((topic) => <li key={topic}>{topic}</li>)}
                </ol>
              </article>
            ))}
          </div>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {highlights.map((highlight) => <li key={highlight} className="rounded-lg bg-[#f5f5f3] px-3 py-2 text-sm text-[#55575a]">{highlight}</li>)}
          </ul>
        )}
      </div>
    </details>
  )
}
