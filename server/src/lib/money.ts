/** Convert a whole-rupee catalogue price to the paise units Razorpay expects. */
export function rupeesToPaise(rupees: number): number {
  if (!Number.isSafeInteger(rupees) || rupees < 0) {
    throw new RangeError("Catalogue price must be a non-negative whole rupee amount.")
  }

  const paise = rupees * 100
  if (!Number.isSafeInteger(paise)) {
    throw new RangeError("Catalogue price is too large.")
  }
  return paise
}
