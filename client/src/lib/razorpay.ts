export type RazorpayCheckoutResponse = {
  razorpay_payment_id: string
  razorpay_order_id: string
  razorpay_signature: string
}

export type RazorpayCheckoutOptions = {
  key: string
  amount: number
  currency: string
  name: string
  description: string
  order_id: string
  prefill?: { name?: string; email?: string }
  handler: (response: RazorpayCheckoutResponse) => void | Promise<void>
  modal?: { ondismiss?: () => void }
  theme?: { color?: string }
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayCheckoutOptions) => { open: () => void }
  }
}

let checkoutScriptPromise: Promise<void> | null = null

export function loadRazorpayCheckout(): Promise<void> {
  if (window.Razorpay) return Promise.resolve()
  if (checkoutScriptPromise) return checkoutScriptPromise

  checkoutScriptPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script")
    script.src = "https://checkout.razorpay.com/v1/checkout.js"
    script.async = true
    script.onload = () => window.Razorpay ? resolve() : reject(new Error("Razorpay Checkout did not load."))
    script.onerror = () => reject(new Error("Could not load Razorpay Checkout. Please try again."))
    document.head.appendChild(script)
  }).catch((error: unknown) => {
    checkoutScriptPromise = null
    throw error
  })

  return checkoutScriptPromise
}
