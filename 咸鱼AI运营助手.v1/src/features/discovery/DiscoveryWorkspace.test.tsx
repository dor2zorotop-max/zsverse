import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../i18n'
import { DiscoveryWorkspace } from './DiscoveryWorkspace'
import { type ResearchProgressEvent } from './progress'

const mocks = vi.hoisted(() => ({ createResearchSession: vi.fn(), previewResearchExecution: vi.fn(), executeResearch: vi.fn(), readDiscoverySource: vi.fn(), addAcquisitionCandidate: vi.fn(), saveContentTemplate: vi.fn(), notify: vi.fn(), listen: vi.fn(), unlisten: vi.fn() }))
vi.mock('../../services/ipc', async importOriginal => ({ ...await importOriginal<object>(), api: mocks }))
vi.mock('@tauri-apps/api/event', () => ({ listen: mocks.listen }))
vi.mock('../../components/ToastContext', () => ({ useToast: () => ({ notify: mocks.notify }) }))
let listener: (event: { payload: ResearchProgressEvent }) => void
let workflowId: string
function emit(stage: string, extra: Partial<ResearchProgressEvent> = {}) { listener({ payload: { workflowId, sessionId: 'session-1', stage, ...extra } }) }
const states = () => [...screen.getByLabelText('搜索进度').children].map(node => node.getAttribute('data-state'))
async function start() {
  fireEvent.change(screen.getByPlaceholderText('例如：杭州美妆店如何用小红书获得咨询'), { target: { value: 'AI工具' } })
  fireEvent.click(screen.getByRole('button', { name: /开始搜索/ }))
  await waitFor(() => expect(mocks.listen).toHaveBeenCalled())
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.listen.mockImplementation(async (_name, handler) => { listener = handler; return mocks.unlisten })
  mocks.createResearchSession.mockImplementation(async (_input, id) => { workflowId = id; emit('understanding_topic'); emit('planning_queries'); return { id: 'session-1' } })
  mocks.previewResearchExecution.mockResolvedValue({ provider: 'Configured relay', model: 'model', queryCount: 1, mayIncurCost: true })
  mocks.executeResearch.mockImplementation(async () => {
    for (const stage of ['searching', 'collecting_sources', 'deduplicating', 'analysing', 'completed']) emit(stage)
    return { session: { id: 'session-1' }, results: [{ id: 'r1', title: '有来源的帖子', publishedAt: new Date().toISOString(), retrievedAt: new Date().toISOString(), snippet: '公开摘要', sourceDomain: 'example.com', canonicalUrl: 'https://example.com/1' }] }
  })
  mocks.readDiscoverySource.mockResolvedValue({ posts: [], notices: [], selectedSource: 'xiaohongshu-public', researchFallback: true, sourceError: null, excludedUnknownTime: 0 })
  mocks.addAcquisitionCandidate.mockResolvedValue({ id: 'candidate-1' })
})
describe('Discovery production workflow with mocked transport', () => {
  it.each([
    ['AI_CHANNEL_NOT_CONFIGURED', '还没有配置 AI 通道'],
    ['AI_DEFAULT_CHANNEL_REQUIRED', '请选择默认 AI 通道'],
    ['RESEARCH_CAPABILITY_NOT_ENABLED', '当前 AI 通道不支持联网检索'],
    ['API_KEY_NOT_CONFIGURED', '当前 AI 通道缺少可用密钥，请检查该通道的凭据。'],
  ])('distinguishes %s and never completes unexecuted steps', async (code, message) => {
    mocks.createResearchSession.mockImplementation(async (_input, id) => { workflowId = id; emit('understanding_topic'); emit('failed'); throw { code, messageKey: 'unused' } })
    render(<DiscoveryWorkspace onToday={vi.fn()} />)
    expect(states()).toEqual(Array(7).fill('pending'))
    await start()
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(states()).toEqual(['failed', ...Array(6).fill('pending')])
    expect(mocks.executeResearch).not.toHaveBeenCalled()
  })
  it('waits for confirmation, uses correlated events and saves real result references', async () => {
    render(<DiscoveryWorkspace onToday={vi.fn()} />)
    await start()
    await screen.findByRole('dialog')
    expect(states()).toEqual(['completed', 'running', ...Array(5).fill('pending')])
    act(() => emit('completed', { workflowId: 'other', sessionId: 'other' }))
    expect(states()[6]).toBe('pending')
    fireEvent.click(screen.getByRole('button', { name: '确认执行' }))
    await screen.findByText('有来源的帖子')
    expect(states()).toEqual(Array(7).fill('completed'))
    expect(screen.queryByText('时间未提供')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '全选' }))
    fireEvent.click(screen.getByRole('button', { name: '提取并整理发帖文案模板' }))
    fireEvent.click(screen.getByRole('button', { name: '保存到今日候选计划' }))
    await waitFor(() => expect(mocks.addAcquisitionCandidate).toHaveBeenCalledWith(expect.objectContaining({ researchSessionId: 'session-1', resultIds: ['r1'] })))
  })
  it('does not pretend to search when cost confirmation is cancelled', async () => {
    render(<DiscoveryWorkspace onToday={vi.fn()} />); await start(); await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(mocks.executeResearch).not.toHaveBeenCalled()
    expect(states().slice(2)).toEqual(Array(5).fill('pending'))
    expect(mocks.unlisten).toHaveBeenCalled()
  })
  it('preserves the actual failed search step after confirmation', async () => {
    mocks.executeResearch.mockImplementation(async () => { emit('searching'); emit('failed'); throw { code: 'UPSTREAM_UNAVAILABLE', messageKey: 'errors.unknown' } })
    render(<DiscoveryWorkspace onToday={vi.fn()} />); await start(); await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: '确认执行' }))
    await screen.findByRole('alert')
    expect(states()).toEqual(['completed', 'completed', 'failed', ...Array(4).fill('pending')])
    expect(screen.queryByText('errors.unknown')).not.toBeInTheDocument()
  })
  it('routes Qianfan through the browser source without requiring image or web capability', async () => {
    mocks.readDiscoverySource.mockImplementation(async (_input, id) => {
      workflowId = id
      for (const stage of ['understanding_topic','planning_queries','searching','collecting_sources','deduplicating','analysing','completed']) emit(stage)
      return { posts: [{ title: 'AI工具页面词条', summary: '页面内容', url: 'https://ark.xiaohongshu.com/ark', source: 'ark.xiaohongshu.com', publishedAt: null, retrievedAt: '2026-10-06T12:00:00Z', platform: 'xiaohongshu', metrics: { views: null, likes: null, comments: null, saves: null } }], notices: [], researchFallback: false }
    })
    render(<DiscoveryWorkspace onToday={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('数据源'), { target: { value: 'xiaohongshu-qianfan' } })
    await start()
    await screen.findByText('AI工具页面词条')
    expect(mocks.readDiscoverySource).toHaveBeenCalledWith(expect.objectContaining({ source: 'xiaohongshu-qianfan', topic: 'AI工具', timeWindow: 'last_7_days', category: 'all' }), expect.any(String))
    expect(mocks.createResearchSession).not.toHaveBeenCalled()
    expect(states()).toEqual(Array(7).fill('completed'))
  })
  it('does not silently turn empty Qianfan data into paid research', async () => {
    mocks.readDiscoverySource.mockResolvedValue({ posts: [], notices: ['discoverySearch.unknownExcluded'], excludedUnknownTime: 2, researchFallback: false })
    render(<DiscoveryWorkspace onToday={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('数据源'), { target: { value: 'xiaohongshu-qianfan' } }); await start()
    await screen.findByText(/已排除 2 条/)
    expect(mocks.executeResearch).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /改用联网检索/ }))
    await screen.findByRole('dialog')
    expect(mocks.createResearchSession).toHaveBeenCalledTimes(1)
    expect(mocks.executeResearch).not.toHaveBeenCalled()
  })
})

  it('auto resolves a freeform topic through browser search before offering paid fallback', async () => {
    render(<DiscoveryWorkspace onToday={vi.fn()} />)
    fireEvent.change(screen.getByPlaceholderText('例如：杭州美妆店如何用小红书获得咨询'), { target: { value: '2026年诺贝尔奖物理得主' } })
    fireEvent.change(screen.getByLabelText('时间'), { target: { value: '3d' } })
    fireEvent.change(screen.getByLabelText('分类'), { target: { value: 'rising' } })
    fireEvent.click(screen.getByRole('button', { name: /开始搜索/ }))
    await screen.findByRole('dialog')
    expect(mocks.readDiscoverySource).toHaveBeenCalledWith({ source: 'auto', topic: '2026年诺贝尔奖物理得主', platform: 'xiaohongshu', timeWindow: 'last_3_days', category: 'rising' }, expect.any(String))
    expect(screen.getByText('平台搜索暂不可用，是否改用联网搜索？可能产生 API 费用。')).toBeInTheDocument()
    expect(mocks.executeResearch).not.toHaveBeenCalled()
    expect(mocks.createResearchSession).toHaveBeenCalledWith(expect.objectContaining({ request: expect.objectContaining({ region: '', topic: '2026年诺贝尔奖物理得主' }) }), expect.any(String))
  })
  it('expired browser login is actionable and never asks the user to pre-search', async () => {
    mocks.readDiscoverySource.mockRejectedValue({ code: 'DISCOVERY_AUTH_REQUIRED', messageKey: 'discoverySearch.loginExpired' })
    render(<DiscoveryWorkspace onToday={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('数据源'), { target: { value: 'xiaohongshu-public' } })
    await start()
    await screen.findByText('小红书登录已失效，请重新登录。')
    expect(screen.getByRole('button', { name: '重新登录' })).toBeInTheDocument()
    expect(screen.queryByText(/请先在平台页面/)).not.toBeInTheDocument()
    expect(mocks.createResearchSession).not.toHaveBeenCalled()
  })
