import { describe, expect, it } from 'vitest'
import { allocateDailyCounts } from './allocation'

describe('daily default allocation', () => {
  it('allocates 40/30/30 to 4/3/3 for ten items', () => {
    expect(allocateDailyCounts(10, [40, 30, 30])).toEqual([4, 3, 3])
  })

  it('keeps all three services represented for target three', () => {
    expect(allocateDailyCounts(3, [40, 30, 30])).toEqual([1, 1, 1])
  })

  it('uses deterministic largest remainder for target seven', () => {
    expect(allocateDailyCounts(7, [40, 30, 30])).toEqual([3, 2, 2])
  })
})
