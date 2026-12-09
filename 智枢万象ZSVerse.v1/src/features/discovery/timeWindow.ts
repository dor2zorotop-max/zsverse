import type { ResearchTimeWindow } from '../../types'
const days: Record<ResearchTimeWindow, number> = { last_24_hours: 1, last_3_days: 3, last_7_days: 7, last_15_days: 15, last_30_days: 30 }
export function confirmedWithinWindow(publishedAt: string | null, window: ResearchTimeWindow, now = Date.now()): boolean {
  if (!publishedAt) return false
  const published = Date.parse(publishedAt)
  return Number.isFinite(published) && published <= now && published >= now - days[window] * 86400000
}
