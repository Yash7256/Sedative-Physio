const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

/** ISO week in Asia/Kolkata, for example "week:2026-W53". */
export function weekScopeKey(now: Date = new Date()): string {
  const ist = new Date(now.getTime() + IST_OFFSET_MS)
  const day = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate())
  const weekday = new Date(day).getUTCDay() || 7 // Monday = 1, Sunday = 7
  const thursday = new Date(day + (4 - weekday) * DAY_MS)
  const year = thursday.getUTCFullYear()
  const week = Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / (7 * DAY_MS)) + 1
  return `week:${year}-W${String(week).padStart(2, "0")}`
}
