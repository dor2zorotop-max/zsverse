import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AssistantPage, TemplateLibraryPage } from './UXWorkspaces'

const mocks = vi.hoisted(() => ({
  listContentTemplates: vi.fn(), listTemplateLibraries: vi.fn(), saveContentTemplate: vi.fn(), deleteContentTemplate: vi.fn(), copyContentTemplate: vi.fn(),
  listChatSessions: vi.fn(), listArchivedChatSessions: vi.fn(), getChatSession: vi.fn(), createChatSession: vi.fn(), sendChatMessage: vi.fn(), regenerateChatMessage: vi.fn(), addChatAttachment: vi.fn(), archiveChatSession: vi.fn(), notify: vi.fn(),
}))

vi.mock('../services/ipc', () => ({ api: mocks, asAppError: (error: unknown) => error }))
vi.mock('../components/ToastContext', () => ({ useToast: () => ({ notify: mocks.notify }) }))
vi.mock('./AIPage', () => ({ AIPage: () => <div>generation</div> }))
vi.mock('./TodayPage', () => ({ TodayPage: () => <div>today</div> }))
vi.mock('./PublishPage', () => ({ PublishPage: () => <div>publish</div> }))
vi.mock('./AnalyticsPage', () => ({ AnalyticsPage: () => <div>analytics</div> }))
vi.mock('./ResearchPage', () => ({ ResearchPage: () => <div>research</div> }))

describe('UX workspace persistence', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listContentTemplates.mockResolvedValue([{ id: 't1', title: '开场模板', platform: 'xiaohongshu', body: 'Hook', createdAt: '2026-01-01', updatedAt: '2026-01-01' }])
    mocks.listTemplateLibraries.mockResolvedValue([{ id: 'default-library', name: '默认模板库', sortOrder: 0, createdAt: '2026-01-01', updatedAt: '2026-01-01' }])
    mocks.copyContentTemplate.mockResolvedValue({ id: 't2', title: '开场模板（副本）', platform: 'xiaohongshu', body: 'Hook', createdAt: '2026-01-01', updatedAt: '2026-01-01' })
  })

  it('loads template libraries and persists a copy action', async () => {
    render(<TemplateLibraryPage />)
    expect(await screen.findByText('开场模板')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '复制模板' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '复制模板' }))
    await waitFor(() => expect(mocks.copyContentTemplate).toHaveBeenCalledWith('t1'))
    expect(await screen.findByText('开场模板（副本）')).toBeInTheDocument()
  })

  it('creates a persisted chat session and sends messages through IPC', async () => {
    const session = { id: 's1', title: '新的对话', researchEnabled: false, createdAt: '2026-01-01', updatedAt: '2026-01-01' }
    mocks.listChatSessions.mockResolvedValue([])
    mocks.createChatSession.mockResolvedValue({ session, messages: [], attachments: [] })
    mocks.sendChatMessage.mockResolvedValue({ session, messages: [{ id: 'm1', sessionId: 's1', role: 'assistant', content: '已记录', createdAt: '2026-01-01' }], attachments: [] })
    render(<AssistantPage models={{ operationsModel: 'mock', advancedModel: 'mock', imageModel: 'mock' }} onConfigure={vi.fn()} onViewProduct={vi.fn()} />)
    const input = await screen.findByPlaceholderText('描述一个方向、问题或你想整理的内容…')
    fireEvent.change(input, { target: { value: '杭州美妆获客' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(mocks.sendChatMessage).toHaveBeenCalledWith({ sessionId: 's1', content: '杭州美妆获客', researchEnabled: false }))
    expect(await screen.findByText('已记录')).toBeInTheDocument()
  })

  it('renders markdown/code blocks and cancels a pending request with stop', async () => {
    const session = { id: 's2', title: 'Markdown', researchEnabled: false, createdAt: '2026-01-01', updatedAt: '2026-01-01' }
    mocks.listChatSessions.mockResolvedValue([session])
    mocks.listArchivedChatSessions.mockResolvedValue([])
    mocks.getChatSession.mockResolvedValue({ session, messages: [], attachments: [] })
    mocks.sendChatMessage.mockResolvedValue({ session, messages: [{ id: 'm2', sessionId: 's2', role: 'assistant', content: '# Heading\n**重点**\n```ts\nconst value = 1\n```', createdAt: '2026-01-01' }], attachments: [] })
    render(<AssistantPage models={{ operationsModel: 'mock', advancedModel: 'advanced', imageModel: 'image' }} onConfigure={vi.fn()} onViewProduct={vi.fn()} />)
    const input = await screen.findByPlaceholderText('描述一个方向、问题或你想整理的内容…')
    fireEvent.change(input, { target: { value: 'markdown' } }); fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(await screen.findByRole('heading', { name: 'Heading' })).toBeInTheDocument()
    expect(screen.getByText('重点')).toBeInTheDocument(); expect(screen.getByText('const value = 1')).toBeInTheDocument()

    let resolvePending: (() => void) | undefined
    mocks.sendChatMessage.mockReturnValue(new Promise(resolve => { resolvePending = () => resolve({ session, messages: [], attachments: [] }) }))
    fireEvent.change(input, { target: { value: 'pending' } }); fireEvent.click(screen.getByRole('button', { name: '发送' }))
    fireEvent.click(await screen.findByRole('button', { name: '停止生成' }))
    expect(screen.getByRole('button', { name: '发送' })).toBeInTheDocument()
    resolvePending?.()
  })
})

  it('keeps an unconfigured chat usable and offers settings beside send failures', async () => {
    const session = { id: 'empty', title: '新的对话', researchEnabled: false, createdAt: '', updatedAt: '' }
    mocks.listChatSessions.mockResolvedValue([]); mocks.listArchivedChatSessions.mockResolvedValue([])
    mocks.createChatSession.mockResolvedValue({ session, messages: [], attachments: [] })
    mocks.sendChatMessage.mockRejectedValue({ code: 'PROVIDER_NOT_CONFIGURED', messageKey: 'fresh.required' })
    const configure = vi.fn()
    render(<AssistantPage models={{ operationsModel: '', advancedModel: '', imageModel: '' }} onConfigure={configure} />)
    await waitFor(() => expect(mocks.createChatSession).toHaveBeenCalled())
    fireEvent.change(screen.getByPlaceholderText('描述一个方向、问题或你想整理的内容…'), { target: { value: 'hello' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await screen.findByRole('alert')
    expect(document.querySelector('.chat-send-error details')).not.toHaveAttribute('open')
    fireEvent.click(screen.getByRole('button', { name: 'fresh.configure' }))
    expect(configure).toHaveBeenCalledOnce()
  })
