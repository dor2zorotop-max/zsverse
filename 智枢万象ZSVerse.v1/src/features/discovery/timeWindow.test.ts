import { expect, it } from 'vitest'
import { confirmedWithinWindow } from './timeWindow'
it('uses an exact 72-hour window for web fallback too, never replacing unknown dates with retrieval time', () => {
  const now = Date.parse('2026-10-06T12:00:00Z')
  expect(confirmedWithinWindow('2026-10-03T12:00:00Z', 'last_3_days', now)).toBe(true)
  expect(confirmedWithinWindow('2026-10-03T11:59:59Z', 'last_3_days', now)).toBe(false)
  expect(confirmedWithinWindow(null, 'last_3_days', now)).toBe(false)
  expect(confirmedWithinWindow('unknown', 'last_3_days', now)).toBe(false)
  expect(confirmedWithinWindow('2026-10-07T12:00:00Z', 'last_3_days', now)).toBe(false)
})
