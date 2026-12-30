import { describe, expect, it } from 'vitest'
import type { ImageStudioSeed } from '../../types'
import { imageBriefPrompt, sizeForRatio } from './imageBrief'

const seed: ImageStudioSeed = {
  sourceProductId: 'product-1',
  sourceGenerationId: 'generation-1',
  productTitle: '海鲜餐厅开业海报',
  imageBrief: {
    purpose: '闲鱼商品首图',
    recommendedAspectRatio: '9:16',
    visualDirection: '清爽专业',
    mainSubject: '海鲜自助餐台',
    composition: '主体居中，预留标题区',
    environment: '明亮餐厅',
    lighting: '自然柔光',
    textOverlaySuggestions: ['开业优惠'],
    requiredAssets: [],
    avoidElements: ['虚假价格'],
  },
}

describe('ImageBrief image-workbench import', () => {
  it('preserves the product and visual contract in the prompt', () => {
    const prompt = imageBriefPrompt(seed)
    expect(prompt).toContain(seed.productTitle)
    expect(prompt).toContain(seed.imageBrief.mainSubject)
    expect(prompt).toContain('开业优惠')
    expect(sizeForRatio(seed.imageBrief.recommendedAspectRatio)).toBe('1152x2048')
  })
})
