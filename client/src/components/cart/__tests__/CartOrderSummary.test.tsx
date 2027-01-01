import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { CartOrderSummary } from "../CartOrderSummary"

describe("CartOrderSummary checkout action", () => {
  it("enables checkout and invokes the provided handler", () => {
    const onProceed = vi.fn()
    render(<CartOrderSummary priceMinor={199900} currency="INR" onProceed={onProceed} />)

    const button = screen.getByRole("button", { name: "Proceed to checkout" })
    expect(button).toBeEnabled()
    fireEvent.click(button)
    expect(onProceed).toHaveBeenCalledOnce()
  })

  it("disables the action only while checkout is opening", () => {
    render(<CartOrderSummary priceMinor={199900} currency="INR" busy onProceed={vi.fn()} />)

    expect(screen.getByRole("button", { name: /opening secure checkout/i })).toBeDisabled()
  })
})
