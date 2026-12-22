import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CenterPage } from './UXWorkspaces'

const mocks = vi.hoisted(() => ({ listPublishQueue: vi.fn(), listSocialPublishPosts: vi.fn() }))
vi.mock('../services/ipc', () => ({ api: mocks }))
vi.mock('./PublishPage', () => ({ PublishPage: () => <div>publish workbench</div> }))
vi.mock('./AnalyticsPage', () => ({ AnalyticsPage: () => <div>analytics workbench</div> }))

describe('publish center calendar', () => {
  it('filters both platforms and opens a day detail list', async () => {
    const now = new Date().toISOString()
    mocks.listPublishQueue.mockResolvedValue([{ jobId: 'xianyu-1', title: '闲鱼服务', status: 'ready', createdAt: now }])
    mocks.listSocialPublishPosts.mockResolvedValue([{ item: { id: 'social-1', title: '小红书内容', updatedAt: now }, status: 'published', publishedAt: now }])
    render(<CenterPage onViewProduct={vi.fn()} />)
    await waitFor(() => expect(screen.getByText('当前 2 条')).toBeInTheDocument())
    fireEvent.change(screen.getByRole('combobox', { name: '平台' }), { target: { value: 'xiaohongshu' } })
    expect(screen.getByText('当前 1 条')).toBeInTheDocument()
    fireEvent.click(screen.getByText('小红书内容').closest('button')!)
    expect(await screen.findByRole('dialog')).toHaveTextContent('小红书内容')
    expect(screen.getByRole('dialog')).toHaveTextContent('小红书')
  })
})

