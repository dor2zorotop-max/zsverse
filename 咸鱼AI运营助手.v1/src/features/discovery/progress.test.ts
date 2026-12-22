import { describe, expect, it } from 'vitest'
import { advanceProgress, initialProgress } from './progress'
describe('backend workflow transitions', () => {
  it('does not complete skipped stages when only a terminal event arrives', () => {
    const state = advanceProgress(initialProgress(), 'completed')
    expect(state.done).toBe('completed')
    expect(state.query).toBe('pending')
    expect(state.searching).toBe('pending')
  })
  it('ignores late completion after a genuine failure', () => {
    const active = advanceProgress(initialProgress(), 'understanding_topic')
    const failed = advanceProgress(active, 'failed')
    expect(advanceProgress(failed, 'completed')).toEqual(failed)
    expect(failed.done).toBe('pending')
  })
})
