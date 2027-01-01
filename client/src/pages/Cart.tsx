import { useState } from "react"
import { Link, useNavigate, useSearchParams } from "react-router-dom"
import { useQuery } from "@tanstack/react-query"

import { apiJson } from "@/lib/api"
import { useAuthProfile } from "@/lib/auth"
import { loadRazorpayCheckout } from "@/lib/razorpay"

type CheckoutOrder = {
  free: boolean
  orderId?: string
  razorpayOrderId?: string
  amount?: number
  currency?: string
  keyId?: string
  itemTitle?: string
}

type CheckoutItem =
  | {
      itemType: "course"
      itemId: string
      title: string
      description: string | null
      thumbnail: string | null
      amount: number
      currency: string
      highlights: string[]
      sections: { id: string; title: string; description: string | null; lessons: { id: string; title: string; type: string; duration: number | null }[] }[]
    }
  | {
      itemType: "webinar"
      itemId: string
      title: string
      description: string | null
      thumbnail: string | null
      amount: number
      currency: string
      startsAt: string
      durationMinutes: number
      timezone: string
      language: string
    }

function formatPrice(amount: number, currency: string) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(amount / 100)
}

export function Cart() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { profile } = useAuthProfile()
  const [checkoutBusy, setCheckoutBusy] = useState(false)
  const [checkoutError, setCheckoutError] = useState<string | null>(null)
  const itemId = searchParams.get("item")
  const itemQuery = useQuery({
    queryKey: ["checkout", "item", itemId],
    queryFn: () => apiJson<CheckoutItem>(`/api/payments/item?itemId=${encodeURIComponent(itemId!)}`),
    enabled: Boolean(itemId),
  })

  if (!itemId) {
    return (
      <section className="mx-auto flex min-h-[55vh] max-w-3xl flex-col items-center justify-center px-6 text-center">
        <h1 className="text-3xl font-semibold tracking-tight text-[#1e2233]">Your cart is empty</h1>
        <p className="mt-3 max-w-md text-[#686a6b]">Choose a course or webinar from the highlights to see its details here.</p>
        <Link to="/resources" className="mt-6 rounded-full bg-[#111214] px-6 py-3 text-sm font-semibold text-white">Browse resources</Link>
      </section>
    )
  }

  if (itemQuery.isLoading) {
    return <div className="mx-auto flex min-h-[55vh] max-w-3xl items-center justify-center px-6 text-sm text-[#686a6b]">Loading item details…</div>
  }

  const item = itemQuery.data
  if (!item) {
    return (
      <section className="mx-auto flex min-h-[55vh] max-w-3xl flex-col items-center justify-center px-6 text-center">
        <h1 className="text-3xl font-semibold tracking-tight text-[#1e2233]">{itemQuery.isError ? "Could not load this item" : "This item is unavailable"}</h1>
        <p className="mt-3 max-w-md text-[#686a6b]">Please return to resources and choose an available course or webinar.</p>
        <Link to="/resources" className="mt-6 rounded-full bg-[#111214] px-6 py-3 text-sm font-semibold text-white">Browse resources</Link>
      </section>
    )
  }

  const selectedItem = item

  async function startCheckout() {
    setCheckoutBusy(true)
    setCheckoutError(null)
    try {
      const itemType = selectedItem.itemType
      const order = await apiJson<CheckoutOrder>("/api/payments/orders", {
        method: "POST",
        body: JSON.stringify({ itemType, itemId: selectedItem.itemId }),
      })
      if (order.free) {
        navigate(`/account?purchase=success&type=${itemType}`, { replace: true })
        return
      }
      if (!order.orderId || !order.razorpayOrderId || !order.amount || !order.currency || !order.keyId || !order.itemTitle) {
        throw new Error("Could not prepare checkout. Please try again.")
      }

      await loadRazorpayCheckout()
      if (!window.Razorpay) throw new Error("Could not open Razorpay Checkout. Please try again.")
      const checkout = new window.Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: "Sedative Physio",
        description: order.itemTitle,
        order_id: order.razorpayOrderId,
        prefill: { name: profile?.fullName ?? undefined, email: profile?.email ?? undefined },
        theme: { color: "#111214" },
        modal: { ondismiss: () => setCheckoutBusy(false) },
        handler: async (response) => {
          try {
            const verified = await apiJson<{ paid: boolean }>("/api/payments/verify", {
              method: "POST",
              body: JSON.stringify({
                orderId: order.orderId,
                paymentId: response.razorpay_payment_id,
                razorpayOrderId: response.razorpay_order_id,
                signature: response.razorpay_signature,
              }),
            })
            if (verified.paid) navigate(`/account?purchase=success&type=${itemType}`, { replace: true })
            else setCheckoutError("Your payment is being confirmed. Your course will appear in your account once confirmed.")
          } catch (err) {
            setCheckoutError(err instanceof Error ? err.message : "Payment verification failed. Please contact support before retrying.")
          } finally {
            setCheckoutBusy(false)
          }
        },
      })
      checkout.open()
    } catch (err) {
      setCheckoutBusy(false)
      setCheckoutError(err instanceof Error ? err.message : "Could not start checkout. Please try again.")
    }
  }

  return (
    <section className="mx-auto w-full max-w-5xl px-5 py-10 sm:px-8 sm:py-14">
      <Link to="/resources" className="text-sm font-medium text-[#555] underline underline-offset-4">Back to resources</Link>
      <h1 className="mt-5 text-3xl font-semibold tracking-tight text-[#111] sm:text-4xl">Your cart</h1>

      <article className="mt-8 grid overflow-hidden rounded-3xl border border-[#e8e8e8] bg-white shadow-sm md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <div className="min-h-56 bg-[#f2f2f2]">
          {item.thumbnail && <img src={item.thumbnail} alt="" className="h-full min-h-56 w-full object-cover" />}
        </div>
        <div className="p-6 sm:p-8">
          <p className="text-sm font-semibold uppercase tracking-wider text-[#686a6b]">{item.itemType === "course" ? "Course" : "Webinar"}</p>
          <h2 className="mt-2 text-2xl font-semibold leading-tight tracking-tight text-[#111]">{item.title}</h2>
          {item.description && <p className="mt-4 leading-relaxed text-[#555]">{item.description}</p>}
          <p className="mt-5 text-lg font-semibold text-[#111]">{item.amount === 0 ? "Free" : formatPrice(item.amount, item.currency)}</p>
          {item.itemType === "webinar" && (
            <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-[#e8e8e8] pt-5 sm:grid-cols-3">
              <div><dt className="text-xs text-[#686a6b]">Starts</dt><dd className="mt-1 text-sm font-semibold">{new Date(item.startsAt).toLocaleString("en-IN", { timeZone: item.timezone })}</dd></div>
              <div><dt className="text-xs text-[#686a6b]">Duration</dt><dd className="mt-1 text-sm font-semibold">{item.durationMinutes} minutes</dd></div>
              <div><dt className="text-xs text-[#686a6b]">Language</dt><dd className="mt-1 text-sm font-semibold">{item.language}</dd></div>
            </dl>
          )}
        </div>
      </article>

      {item.itemType === "course" && (item.highlights.length > 0 || item.sections.length > 0) && (
        <section className="mt-6 space-y-3" aria-label="Course details">
          {item.highlights.length > 0 && (
            <details open className="rounded-2xl border border-[#e8e8e8] bg-white p-5">
              <summary className="cursor-pointer font-semibold">What you’ll learn</summary>
              <ul className="mt-4 grid gap-2 text-sm text-[#555] sm:grid-cols-2">
                {item.highlights.map((highlight) => <li key={highlight} className="rounded-xl bg-[#f7f7f6] px-3 py-2">{highlight}</li>)}
              </ul>
            </details>
          )}
          {item.sections.length > 0 && (
            <details className="rounded-2xl border border-[#e8e8e8] bg-white p-5">
              <summary className="cursor-pointer font-semibold">Course syllabus</summary>
              <div className="mt-4 space-y-4">
                {item.sections.map((section) => (
                  <div key={section.id}>
                    <h3 className="font-medium">{section.title}</h3>
                    {section.description && <p className="mt-1 text-sm text-[#686a6b]">{section.description}</p>}
                    {section.lessons.length > 0 && <ol className="mt-2 list-inside list-decimal space-y-1 text-sm text-[#555]">{section.lessons.map((lesson) => <li key={lesson.id}>{lesson.title}</li>)}</ol>}
                  </div>
                ))}
              </div>
            </details>
          )}
        </section>
      )}

      {checkoutError && <p role="alert" className="mt-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{checkoutError}</p>}
      <div className="mt-6 flex justify-end">
        <button type="button" onClick={() => void startCheckout()} disabled={checkoutBusy} className="rounded-full bg-[#111214] px-7 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-wait disabled:opacity-60">
          {checkoutBusy ? "Opening secure checkout…" : "Proceed to checkout"}
        </button>
      </div>
    </section>
  )
}
