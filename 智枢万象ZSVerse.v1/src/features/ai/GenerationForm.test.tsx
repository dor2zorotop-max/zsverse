import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { generationInput } from '../../test/m2Fixtures'
import { GenerationForm } from './GenerationForm'

const models = {
  operationsModel: 'gpt-5.6-terra',
  advancedModel: 'gpt-5.6-sol',
  imageModel: 'gpt-image-2',
}

describe('GenerationForm', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh-CN')
  })

  it('shows the API configuration state and blocks generation without a key', () => {
    render(<GenerationForm credential={{ configured: false, maskedPreview: null }} input={generationInput} models={models} products={[]} running={false} onChange={vi.fn()} onConfigure={vi.fn()} onGenerate={vi.fn()} />)

    expect(screen.getByText('默认文本通道尚未配置 API Key')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '生成商品方案' })).toBeDisabled()
  })

  it('provides the complete English M2 form labels', async () => {
    await i18n.changeLanguage('en-US')
    render(<GenerationForm credential={{ configured: true, maskedPreview: 'sk-••••1234' }} input={generationInput} models={models} products={[]} running={false} onChange={vi.fn()} onConfigure={vi.fn()} onGenerate={vi.fn()} />)

    expect(screen.getByRole('heading', { name: 'Generation request' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Generate product package' })).toBeEnabled()
    expect(screen.getByText('Optimize existing')).toBeInTheDocument()
  })
})
