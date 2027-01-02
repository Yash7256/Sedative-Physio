import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { ArrowLeft, ArrowRight } from "lucide-react"
import posthog from "posthog-js"
import { Link, useNavigate, useSearchParams } from "react-router-dom"

import { apiJson } from "@/lib/api"
import { useAuthProfile } from "@/lib/auth"
import { CartItemCard, CartRecommendationCard } from "@/components/cart/CartItemCard"
import { CartOrderSummary } from "@/components/cart/CartOrderSummary"
import { CourseAdditionalDetails } from "@/components/cart/CourseAdditionalDetails"
import { CourseLearningOutcomes } from "@/components/cart/CourseLearningOutcomes"
import { fetchCatalog, fetchCatalogItemDetails } from "@/lib/catalog"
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

export function Cart() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { profile } = useAuthProfile()
  const [checkoutBusy, setCheckoutBusy] = useState(false)
  const [checkoutError, setCheckoutError] = useState<string | null>(null)
  const itemId = searchParams.get("item")
  const itemType = searchParams.get("type")
  const catalog = useQuery({ queryKey: ["public", "catalog"], queryFn: fetchCatalog })
  const item = catalog.data?.find((entry) => entry.id === itemId && entry.type === itemType)
  const itemDetails = useQuery({
    queryKey: ["public", "catalog-item", item?.type, item?.id],
    queryFn: () => fetchCatalogItemDetails(item!.type, item!.id),
    enabled: item !== undefined,
  })
  const recommendations = (catalog.data ?? []).filter((entry) => entry.id !== item?.id).slice(0, 3)

  async function startCheckout() {
    if (!item || checkoutBusy) return
    setCheckoutBusy(true)
    setCheckoutError(null)
    const eventProperties = { item_id: item.id, item_type: item.type, price_minor: item.priceMinor, currency: item.currency }
    posthog.capture("checkout_started", eventProperties)
    let failureStage = "order_creation"
    try {
      const order = await apiJson<CheckoutOrder>("/api/payments/orders", {
        method: "POST",
        body: JSON.stringify({ itemType: item.type, itemId: item.id }),
      })
      if (order.free) {
        posthog.capture("free_enrollment_completed", eventProperties)
        navigate(`/account?purchase=success&type=${item.type}`, { replace: true })
        return
      }
      if (!order.orderId || !order.razorpayOrderId || order.amount === undefined || !order.currency || !order.keyId || !order.itemTitle) {
        throw new Error("Could not prepare checkout. Please try again.")
      }

      posthog.logger.info("checkout order created", { item_id: item.id, item_type: item.type })

      failureStage = "checkout_open"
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
        modal: {
          ondismiss: () => {
            posthog.capture("checkout_dismissed", eventProperties)
            setCheckoutBusy(false)
          },
        },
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
            posthog.capture(verified.paid ? "purchase_completed" : "payment_confirmation_pending", eventProperties)
            if (verified.paid) posthog.logger.info("checkout payment verified", { item_id: item.id, item_type: item.type })
            else posthog.logger.warn("checkout payment confirmation pending", { item_id: item.id, item_type: item.type })
            if (verified.paid) navigate(`/account?purchase=success&type=${item.type}`, { replace: true })
            else setCheckoutError("Your payment is being confirmed. Course access will appear in your account once confirmed.")
          } catch (err) {
            posthog.capture("checkout_failed", { ...eventProperties, failure_stage: "payment_verification" })
            posthog.logger.error("checkout failed", { item_id: item.id, item_type: item.type, failure_stage: "payment_verification" })
            setCheckoutError(err instanceof Error ? err.message : "Payment verification failed. Please contact support before retrying.")
          } finally {
            setCheckoutBusy(false)
          }
        },
      })
      checkout.open()
    } catch (err) {
      posthog.capture("checkout_failed", { ...eventProperties, failure_stage: failureStage })
      posthog.logger.error("checkout failed", { item_id: item.id, item_type: item.type, failure_stage: failureStage })
      setCheckoutBusy(false)
      setCheckoutError(err instanceof Error ? err.message : "Could not start checkout. Please try again.")
    }
  }

  if (catalog.isLoading) {
    return <p className="mx-auto flex min-h-[55vh] max-w-3xl items-center justify-center px-6 text-sm text-[#686a6b]">Loading your cart…</p>
  }

  if (catalog.isError) {
    return <p role="alert" className="mx-auto flex min-h-[55vh] max-w-3xl items-center justify-center px-6 text-sm text-[#686a6b]">We couldn’t load your cart. Please try again shortly.</p>
  }

  if (!item) {
    return (
      <section className="mx-auto flex min-h-[55vh] max-w-3xl flex-col items-center justify-center px-6 text-center">
        <h1 className="text-3xl font-semibold tracking-tight text-[#1e2233]">Your cart is empty</h1>
        <p className="mt-3 max-w-md text-[#686a6b]">Choose an available course or webinar to see its details here.</p>
        <Link to="/resources" className="mt-6 rounded-full bg-[#111214] px-6 py-3 text-sm font-semibold text-white">Browse resources</Link>
      </section>
    )
  }

  return (
    <div className="min-h-screen bg-[linear-gradient(357deg,#fff_0%,#f6f6f4_32.62%,#e7e8e6_64.28%,#ebebeb_101.28%)] text-[#0b0b0c]">
      <main className="mx-auto max-w-[1280px] px-4 pb-20 pt-7 sm:px-6 sm:pt-10 lg:px-12">
        <Link to="/resources" className="inline-flex items-center gap-2 text-sm font-medium text-[#55575a] hover:text-black">
          <ArrowLeft className="size-4" /> Continue shopping
        </Link>

        <div className="mt-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[.14em] text-[#77797b]">Your selection</p>
            <h1 className="mt-1 text-3xl font-semibold tracking-[-.045em] text-[#111214] sm:text-4xl">Shopping cart</h1>
          </div>
          <span className="text-sm text-[#686a6b]">1 item selected</span>
        </div>

        <div className="mt-7 grid items-start gap-5 lg:grid-cols-[minmax(0,1.7fr)_minmax(290px,0.9fr)] lg:gap-6">
          <section className="rounded-2xl border border-black/[0.06] bg-white p-5 shadow-[0_12px_32px_rgba(0,0,0,.04)] sm:p-7" aria-label="Selected item">
            <div className="mb-5 flex items-center justify-between gap-4 border-b border-black/10 pb-4">
              <h2 className="text-base font-semibold text-[#171717]">Selected item</h2>
              <button type="button" onClick={() => navigate("/resources")} className="text-xs font-medium text-[#686a6b] underline underline-offset-2 hover:text-black">Edit selection</button>
            </div>
            <CartItemCard
              item={item}
              onRemove={() => {
                posthog.capture("cart_item_removed", { item_id: item.id, item_type: item.type })
                navigate("/resources")
              }}
            />

            {itemDetails.isLoading ? (
              <p className="mt-6 border-t border-black/10 pt-5 text-sm text-[#77797b]">Loading complete details…</p>
            ) : itemDetails.isError ? (
              <p role="alert" className="mt-6 border-t border-black/10 pt-5 text-sm text-[#77797b]">Full details are temporarily unavailable.</p>
            ) : itemDetails.data?.type === "course" ? (
              <div className="mt-6 border-t border-black/10 pt-5">
                <CourseLearningOutcomes slug={itemDetails.data.slug} title={itemDetails.data.title} highlights={itemDetails.data.highlights} />
                <CourseAdditionalDetails slug={itemDetails.data.slug} title={itemDetails.data.title} />
              </div>
            ) : itemDetails.data?.type === "webinar" ? (
              <div className="mt-6 grid grid-cols-2 gap-4 border-t border-black/10 pt-5">
                <div><p className="text-xs text-[#77797b]">Date and time</p><p className="mt-1 text-sm font-semibold">{new Date(itemDetails.data.startsAt ?? "").toLocaleString()}</p></div>
                <div><p className="text-xs text-[#77797b]">Duration</p><p className="mt-1 text-sm font-semibold">{itemDetails.data.durationMinutes} minutes</p></div>
                {itemDetails.data.capacity != null && <div><p className="text-xs text-[#77797b]">Seats</p><p className="mt-1 text-sm font-semibold">{itemDetails.data.capacity}</p></div>}
              </div>
            ) : null}
          </section>

          <div>
            <CartOrderSummary priceMinor={item.priceMinor} currency={item.currency} busy={checkoutBusy} onProceed={() => void startCheckout()} />
            {checkoutError && <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{checkoutError}</p>}
          </div>
        </div>

        <section className="mt-12 sm:mt-16" aria-label="Recommended resources">
          <div className="mb-5 flex items-center justify-between gap-4">
            <h2 className="text-2xl font-semibold tracking-[-.04em] text-[#111214]">You might also like</h2>
            <Link to="/resources" className="inline-flex items-center gap-1 text-sm font-medium text-[#55575a] hover:text-black">View all <ArrowRight className="size-4" /></Link>
          </div>
          {recommendations.length ? (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {recommendations.map((recommendation) => <CartRecommendationCard key={`${recommendation.type}-${recommendation.id}`} item={recommendation} />)}
            </div>
          ) : (
            <p className="rounded-xl border border-black/10 bg-white/70 px-5 py-8 text-center text-sm text-[#686a6b]">More courses and webinars will appear here as they become available.</p>
          )}
        </section>
      </main>
    </div>
  )
}
