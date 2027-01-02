import { createClient } from "@vercel/flags-core"

const flags = createClient()

/** Emergency stop for new course and webinar checkout requests. */
export async function isCheckoutPaused(): Promise<boolean> {
  const result = await flags.evaluate<boolean>("checkout-paused", false)
  return result.value === true
}
