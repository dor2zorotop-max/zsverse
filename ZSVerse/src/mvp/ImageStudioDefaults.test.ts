import { describe, expect, it } from 'vitest'
import { imageStudioGenerationDefaults } from './ImageWorkbench'

describe('Image Studio defaults', () => {
  it('starts a new studio chat in one 3:4 high-quality image mode', () => {
    expect(imageStudioGenerationDefaults(undefined, { count: 4, aspect: '16:9' })).toEqual({ count: 1, aspect: '3:4' })
  })

  it('keeps explicit parameters from an existing generation conversation', () => {
    expect(imageStudioGenerationDefaults({
      id: 'legacy', title: 'Legacy', updatedAt: '', messages: [{
        id: 'turn', role: 'user', text: 'portrait', status: 'saved', imageIds: [], intent: 'text', createdAt: '', requestedCount: 2, requestedAspect: '16:9', requestedQuality: 'low',
      }],
    }, { count: 1, aspect: '3:4' })).toEqual({ count: 2, aspect: '16:9' })
  })
})
