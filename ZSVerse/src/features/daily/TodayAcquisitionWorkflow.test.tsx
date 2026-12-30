import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TodayAcquisitionWorkflow } from './TodayAcquisitionWorkflow'

const mocks = vi.hoisted(() => ({ createSocialPost: vi.fn(), saveProduct: vi.fn(), importAssets: vi.fn(), notify: vi.fn() }))
vi.mock('../../services/ipc', () => ({ api: mocks, asAppError: (error: unknown) => error }))
vi.mock('../../components/ToastContext', () => ({ useToast: () => ({ notify: mocks.notify }) }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }))

const candidate = { id: 'candidate-1', dailyPlanId: 'plan-1', platform: 'xiaohongshu' as const, topic: '杭州美妆获客', serviceType: null, sourceType: 'trend_research' as const, researchSessionId: 'session-1', resultIds: ['result-1'], contentGoal: '获取咨询', draftId: null, productId: null, socialPostId: null, feedbackRecommendationId: null, isExploration: false, socialPublishStatus: null }

describe('TodayAcquisitionWorkflow', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.createSocialPost.mockResolvedValue({ post: { id: 'social-1' }, variants: [] }); mocks.saveProduct.mockResolvedValue({ id: 'product-1' }) })

  it('creates one persisted social post per configured quantity and allows copy/delete controls', async () => {
    render(<TodayAcquisitionWorkflow candidates={[candidate]} onChanged={vi.fn(async () => undefined)} onResearch={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /杭州美妆获客/ }))
    fireEvent.change(screen.getByLabelText('今日发布数量'), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: '配置发布计划' }))
    await screen.findByText('第 1 帖')
    const copyButton = screen.getAllByRole('button', { name: '复制上一帖' })[0]
    if (!copyButton) throw new Error('copy action is missing')
    fireEvent.click(copyButton)
    fireEvent.click(screen.getByRole('button', { name: '保存全部帖子' }))
    await waitFor(() => expect(mocks.createSocialPost).toHaveBeenCalledTimes(3))
  })

  it('accepts a dropped managed reference asset', async () => {
    mocks.importAssets.mockResolvedValue([{ id: 'asset-1', originalName: 'reference.png', localPath: 'D:/reference.png' }])
    render(<TodayAcquisitionWorkflow candidates={[candidate]} onChanged={vi.fn(async () => undefined)} onResearch={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /杭州美妆获客/ }))
    fireEvent.click(screen.getByRole('button', { name: '配置发布计划' }))
    const dropzone = (await screen.findAllByText(/参考图片：拖拽到这里/))[0]?.parentElement
    if (!dropzone) throw new Error('reference dropzone is missing')
    const file = new File(['image'], 'reference.png', { type: 'image/png' })
    Object.defineProperty(file, 'path', { value: 'D:/reference.png' })
    fireEvent.drop(dropzone, { dataTransfer: { files: [file] } })
    await waitFor(() => expect(mocks.importAssets).toHaveBeenCalledWith(['D:/reference.png']))
    expect(await screen.findByText('reference.png')).toBeInTheDocument()
  })
})
