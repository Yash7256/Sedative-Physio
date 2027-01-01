import { Link } from "react-router-dom"
import { formatCatalogPrice } from "@/lib/catalog"
import type { CatalogItem } from "@/lib/catalog"

type CartItemCardProps = {
  item: CatalogItem
  onRemove: () => void
}

export function CartItemCard({ item, onRemove }: CartItemCardProps) {
  const image = item.thumbnail || (item.type === "webinar" ? "/highlights/webinar.webp" : "/highlights/ortho-masterclass.webp")

  return (
    <article className="flex flex-col gap-4 border-b border-black/10 py-5 first:pt-0 last:border-b-0 last:pb-0 sm:flex-row sm:items-start">
      <img src={image} alt="" className="aspect-[1.35] w-full rounded-xl bg-[#e9e9e7] object-cover sm:size-28 sm:shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-[10px] font-semibold uppercase tracking-[.12em] text-[#77797b]">{item.type}</p>
        <h2 className="mt-1 text-base font-semibold leading-snug tracking-[-.02em] text-[#151515] sm:text-lg">{item.title}</h2>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#77797b]">
          {item.type === "course" && item.estimatedHours != null && <span>{item.estimatedHours} estimated hours</span>}
          {item.type === "webinar" && item.startsAt && <span>{new Date(item.startsAt).toLocaleDateString()}</span>}
          {item.type === "webinar" && item.durationMinutes != null && <span>{item.durationMinutes} minutes</span>}
          <span>{item.language}</span>
        </div>
        <button type="button" onClick={onRemove} className="mt-3 text-xs font-medium text-[#bd2c40] underline decoration-[#bd2c40]/40 underline-offset-2 hover:decoration-[#bd2c40]">
          Remove
        </button>
      </div>
      <p className="shrink-0 text-right text-base font-semibold text-[#171717]">{formatCatalogPrice(item.priceMinor, item.currency)}</p>
    </article>
  )
}

export function CartRecommendationCard({ item }: { item: CatalogItem }) {
  const image = item.thumbnail || (item.type === "webinar" ? "/highlights/webinar.webp" : "/highlights/ortho-masterclass.webp")

  return (
    <article className="min-w-0">
      <Link to={`/cart?item=${encodeURIComponent(item.id)}&type=${item.type}`} className="group block">
        <div className="relative aspect-[1.25] overflow-hidden rounded-xl bg-[#e9e9e7]">
          <img src={image} alt="" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
          <span className="absolute left-2 top-2 rounded-full bg-white px-2 py-1 text-[9px] font-semibold uppercase tracking-wide text-[#55575a]">{item.type}</span>
        </div>
        <h3 className="mt-3 line-clamp-2 text-sm font-semibold leading-snug text-[#171717]">{item.title}</h3>
        <p className="mt-1 text-xs text-[#686a6b]">{formatCatalogPrice(item.priceMinor, item.currency)}</p>
      </Link>
    </article>
  )
}
