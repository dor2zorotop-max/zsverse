import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { generationDetail, productPackage } from '../../test/m2Fixtures'
import { GenerationPreview } from './GenerationPreview'

const baseProps = {
  detail: generationDetail,
  draft: productPackage,
  errorMessage: null,
  running: false,
  saving: false,
  savedProductId: null,
  selectedTitleIndex: 0,
  onChange: vi.fn(),
  onRegenerate: vi.fn(),
  onSave: vi.fn(),
  onSelectTitle: vi.fn(),
  onViewProduct: vi.fn(),
}

describe('GenerationPreview', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh-CN')
    Object.values(baseProps).forEach((value) => {
      if (typeof value === 'function' && 'mockClear' in value) value.mockClear()
    })
  })

  it('renders a valid package, selects title B, edits it, and saves', () => {
    render(<GenerationPreview {...baseProps} />)

    expect(screen.getByLabelText('方案名称')).toHaveValue('餐饮门店开业海报设计')
    fireEvent.click(screen.getAllByRole('radio')[1]!)
    expect(baseProps.onSelectTitle).toHaveBeenCalledWith(1)

    fireEvent.change(screen.getByLabelText('标题方案 B'), { target: { value: '用户修改后的标题 B' } })
    expect(baseProps.onChange).toHaveBeenCalledWith(expect.objectContaining({
      titles: expect.arrayContaining([expect.objectContaining({ text: '用户修改后的标题 B' })]),
    }))

    fireEvent.click(screen.getByRole('button', { name: '保存为商品草稿' }))
    expect(baseProps.onSave).toHaveBeenCalledTimes(1)
  })

  it('disables saving while a transaction is running', () => {
    render(<GenerationPreview {...baseProps} saving />)
    expect(screen.getByRole('button', { name: '正在保存...' })).toBeDisabled()
  })

  it('shows a translated failure state and retry command', () => {
    render(<GenerationPreview {...baseProps} detail={null} draft={null} errorMessage="请求过于频繁，请稍后再试。" />)
    expect(screen.getByText('商品方案生成失败')).toBeInTheDocument()
    expect(screen.getByText('请求过于频繁，请稍后再试。')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(baseProps.onRegenerate).toHaveBeenCalledTimes(1)
  })
})
