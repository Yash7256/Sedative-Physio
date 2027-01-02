import { formatCatalogPrice } from "@/lib/catalog"

export function CartOrderSummary({
  priceMinor,
  currency,
  busy = false,
  onProceed,
}: {
  priceMinor: number
  currency: string
  busy?: boolean
  onProceed: () => void
}) {
  const amount = formatCatalogPrice(priceMinor, currency)

  return (
    <aside className="rounded-2xl border border-black/[0.06] bg-white p-5 shadow-[0_12px_32px_rgba(0,0,0,.04)] sm:p-6">
      <h2 className="text-lg font-semibold tracking-[-.02em] text-[#171717]">Promo code</h2>
      <div className="mt-3 flex gap-2">
        <input
          aria-label="Promo code"
          disabled
          placeholder="Enter your code"
          className="min-w-0 flex-1 rounded-lg border border-black/10 bg-[#f8f8f7] px-3 py-2.5 text-sm text-[#555] placeholder:text-[#a0a0a0]"
        />
        <button type="button" disabled className="rounded-lg border border-black/10 px-4 text-sm font-medium text-[#a0a0a0]">Apply</button>
      </div>

      <div className="mt-6 border-t border-black/10 pt-5">
        <h2 className="text-lg font-semibold tracking-[-.02em] text-[#171717]">Order summary</h2>
        <dl className="mt-4 space-y-3 text-sm">
          <div className="flex justify-between gap-4 text-[#626467]"><dt>Subtotal (1 item)</dt><dd className="font-medium text-[#171717]">{amount}</dd></div>
          <div className="flex justify-between gap-4 text-[#626467]"><dt>Discount</dt><dd className="font-medium text-[#171717]">{formatCatalogPrice(0, currency)}</dd></div>
          <div className="flex justify-between gap-4 border-t border-black/10 pt-4 text-base font-semibold text-[#171717]"><dt>Total</dt><dd>{amount}</dd></div>
        </dl>
        <button
          type="button"
          onClick={onProceed}
          disabled={busy}
          className="mt-5 w-full rounded-full bg-[#111214] px-5 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-wait disabled:opacity-60"
        >
          {busy ? "Opening secure checkout…" : "Proceed to checkout"}
        </button>
        <p className="mt-3 text-center text-xs leading-relaxed text-[#77797b]">Secure payment is handled by Razorpay.</p>
      </div>
    </aside>
  )
}
