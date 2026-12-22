import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ResearchPage } from './ResearchPage'
import { safeSourceUrl } from '../features/research/sourceUrl'
import type { AcquisitionDraftKind, ResearchContentRecord, ResearchRequest, ResearchResult, ResearchSession } from '../types'
import zh from '../locales/b2-zh-CN.json'
import en from '../locales/b2-en-US.json'

const mocks = vi.hoisted(() => ({
  addAcquisitionCandidate: vi.fn(),
  listResearchSessions: vi.fn(), listProviderChannels: vi.fn(), listProducts: vi.fn(),
  getResearchSession: vi.fn(), getResearchRequest: vi.fn(), getResearchResults: vi.fn(), listResearchContent: vi.fn(),
  createResearchSession: vi.fn(), previewResearchExecution: vi.fn(), executeResearch: vi.fn(),
  previewResearchContent: vi.fn(), generateResearchContent: vi.fn(), saveResearchContent: vi.fn(),
  openUrl: vi.fn(), image: vi.fn(), product: vi.fn(), configure: vi.fn(),
  t: (key: string) => key,
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: mocks.t, i18n: { resolvedLanguage: 'en-US' } }) }))
vi.mock('../services/ipc', () => ({ api: mocks, asAppError: (e: unknown) => e }))
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: mocks.openUrl }))

const request: ResearchRequest = { topic: 'Beauty', region: 'Hangzhou', targetPlatform: 'xiaohongshu', timeWindow: 'last_7_days', language: 'en-US', maxQueries: 3, userIntent: 'Local stores' }
const session: ResearchSession = { id: 'session-1', topic: 'Beauty', region: 'Hangzhou', targetPlatform: 'xiaohongshu', timeWindow: 'last_7_days', language: 'en-US', providerChannelId: 'research', status: 'completed', queryCount: 3, createdAt: '2026-10-01', startedAt: null, completedAt: null, errorCode: null }
const result: ResearchResult = { id: 'result-1', researchSessionId: session.id, title: 'Reported trend', canonicalUrl: 'https://example.org/report', sourceDomain: 'example.org', publishedAt: null, retrievedAt: '2026-10-01T00:00:00Z', snippet: 'A genuine source summary', query: 'Beauty Hangzhou', relevance: 0.8, sourceType: 'professional_site', createdAt: '2026-10-01' }
function record(kind: AcquisitionDraftKind = 'xiaohongshu'): ResearchContentRecord {
  return { id: 'draft-1', sourceProductId: null, productId: null, socialPostId: null, providerName: 'Text channel', model: 'text-model', createdAt: 'created', updatedAt: 'updated', draft: {
    kind, title: 'Content idea', body: 'Draft body', tags: ['beauty'], keywords: ['design'], cta: 'Ask within the platform', coverSuggestion: 'Still life', sourceSessionId: session.id, sourceResultIds: [result.id],
    imageBrief: { purpose: 'Cover', recommendedAspectRatio: '1:1', visualDirection: 'Natural', mainSubject: 'Product', composition: 'Center', environment: 'Studio', lighting: 'Soft', textOverlaySuggestions: [], requiredAssets: [], avoidElements: ['Claims'] },
  } }
}
const mount = () => render(<ResearchPage onGenerateImage={mocks.image} onViewProduct={mocks.product} onConfigure={mocks.configure} />)
async function openHistory() {
  await screen.findByRole('option', { name: /Beauty/ })
  fireEvent.change(screen.getByLabelText('researchWorkspace.history'), { target: { value: session.id } })
  await screen.findByText(result.title)
}

describe('Research workspace', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listResearchSessions.mockResolvedValue([session])
    mocks.listProviderChannels.mockResolvedValue([{ id: 'research', role: 'research', capabilities: { researchCapabilityStatus: 'configured' } }])
    mocks.listProducts.mockResolvedValue([])
    mocks.getResearchSession.mockResolvedValue(session)
    mocks.getResearchRequest.mockResolvedValue(request)
    mocks.getResearchResults.mockResolvedValue([result])
    mocks.listResearchContent.mockResolvedValue([])
    mocks.createResearchSession.mockResolvedValue({ ...session, status: 'draft' })
    mocks.previewResearchExecution.mockResolvedValue({ provider: 'Research channel', model: 'research-model', queryCount: 3, mayIncurCost: true, timeWindow: 'last_7_days', recentSessionId: null })
    mocks.executeResearch.mockResolvedValue({ session, results: [result], citations: [], requestId: 'request-id' })
    mocks.previewResearchContent.mockResolvedValue({ channelId: 'text-only', provider: 'Text channel', model: 'text-model', sourceCount: 1, mayIncurCost: true })
    mocks.generateResearchContent.mockResolvedValue(record())
    mocks.saveResearchContent.mockImplementation(async input => ({ ...record(input.draft.kind), draft: input.draft, updatedAt: 'saved', socialPostId: input.materialize ? 'social-1' : null }))
    mocks.openUrl.mockResolvedValue(undefined)
  })

  it('does not call paid APIs on mount, creates the business request, and requires both confirmations', async () => {
    mount()
    await screen.findByRole('option', { name: /Beauty/ })
    expect(mocks.executeResearch).not.toHaveBeenCalled()
    expect(mocks.generateResearchContent).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('researchWorkspace.topic'), { target: { value: 'Beauty' } })
    fireEvent.change(screen.getByLabelText('researchWorkspace.region'), { target: { value: 'Hangzhou' } })
    fireEvent.change(screen.getByLabelText('researchWorkspace.customer'), { target: { value: 'Local stores' } })
    fireEvent.change(screen.getByLabelText('researchWorkspace.purpose'), { target: { value: 'Acquire customers' } })
    fireEvent.click(screen.getByRole('button', { name: 'researchWorkspace.create' }))
    await screen.findByRole('button', { name: 'researchWorkspace.preview' })
    expect(mocks.createResearchSession).toHaveBeenCalledWith({ providerChannelId: null, request: expect.objectContaining({ topic: 'Beauty', region: 'Hangzhou', targetPlatform: 'xiaohongshu', timeWindow: 'last_7_days', language: 'en-US', userIntent: 'researchWorkspace.customer: Local stores; researchWorkspace.purpose: Acquire customers' }) })
    fireEvent.click(screen.getByRole('button', { name: 'researchWorkspace.preview' }))
    const dialog = await screen.findByRole('dialog')
    const execute = within(dialog).getByRole('button', { name: 'researchWorkspace.execute' })
    expect(execute).toBeDisabled()
    fireEvent.click(within(dialog).getByLabelText('researchWorkspace.confirmCost'))
    expect(execute).toBeDisabled()
    fireEvent.click(within(dialog).getByLabelText('researchWorkspace.confirmUnverified'))
    fireEvent.click(execute)
    await screen.findByText(result.title)
    expect(mocks.executeResearch).toHaveBeenCalledTimes(1)
    expect(mocks.executeResearch).toHaveBeenCalledWith({ sessionId: session.id, confirmedCost: true, confirmedUnverified: true })
  })

  it('adds a researched idea to Today with its platform, goal and source trace', async () => {
    mocks.addAcquisitionCandidate.mockResolvedValue({ id: 'candidate' })
    mount(); await openHistory()
    fireEvent.click(screen.getByRole('button', { name: 'c1.addToday' }))
    await waitFor(() => expect(mocks.addAcquisitionCandidate).toHaveBeenCalledWith({ platform: 'xiaohongshu', topic: 'Beauty', contentGoal: 'Local stores', researchSessionId: session.id, resultIds: [result.id] }))
    expect(mocks.generateResearchContent).not.toHaveBeenCalled()
  })

  it('opens real sources and reports unknown publication dates and heat honestly', async () => {
    mount(); await openHistory()
    const link = screen.getByRole('link', { name: result.canonicalUrl })
    expect(link).toHaveAttribute('href', result.canonicalUrl)
    fireEvent.click(link)
    expect(mocks.openUrl).toHaveBeenCalledWith(result.canonicalUrl)
    expect(screen.getByText('researchWorkspace.unknownDate')).toBeInTheDocument()
    expect(screen.getByText('researchWorkspace.noHeat')).toBeInTheDocument()
    expect(mocks.executeResearch).not.toHaveBeenCalled()
    for (const url of ['javascript:alert(1)', 'file:///D:/secret', 'https://user:password@example.com', 'invalid']) expect(safeSourceUrl(url)).toBe(false)
    expect(safeSourceUrl(result.canonicalUrl)).toBe(true)
  })

  it('shows a failed session and never offers content generation for it', async () => {
    mocks.getResearchSession.mockResolvedValue({ ...session, status: 'failed', errorCode: 'TIMEOUT' })
    mocks.getResearchResults.mockResolvedValue([])
    mount()
    await screen.findByRole('option', { name: /Beauty/ })
    fireEvent.change(screen.getByLabelText('researchWorkspace.history'), { target: { value: session.id } })
    expect(await screen.findByRole('alert')).toHaveTextContent('TIMEOUT')
    expect(screen.queryByRole('button', { name: 'researchWorkspace.kinds.xiaohongshu' })).not.toBeInTheDocument()
    expect(mocks.generateResearchContent).not.toHaveBeenCalled()
  })

  it.each(['xiaohongshu', 'xianyu', 'private_circle'] as const)('previews the default text channel and generates %s only after confirmation', async kind => {
    mocks.generateResearchContent.mockResolvedValue(record(kind))
    mount(); await openHistory()
    fireEvent.click(screen.getByRole('button', { name: `researchWorkspace.kinds.${kind}` }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Text channel · text-model')
    expect(mocks.generateResearchContent).not.toHaveBeenCalled()
    const confirm = within(dialog).getByRole('button', { name: 'researchWorkspace.confirmGenerate' })
    expect(confirm).toBeDisabled()
    fireEvent.click(within(dialog).getByLabelText('researchWorkspace.confirmCost'))
    fireEvent.click(confirm)
    await screen.findByDisplayValue('Content idea')
    expect(mocks.generateResearchContent).toHaveBeenCalledWith({ sessionId: session.id, resultIds: [result.id], contentKind: kind, sourceProductId: null, confirmedCost: true, expectedChannelId: 'text-only', expectedModel: 'text-model' })
    expect(mocks.saveResearchContent).not.toHaveBeenCalled()
    expect(mocks.image).not.toHaveBeenCalled()
  })

  it('restores an idea, saves edited SocialPost content, and hands the saved ImageBrief to manual workflow', async () => {
    mocks.listResearchContent.mockResolvedValue([record()])
    mount(); await openHistory()
    fireEvent.change(await screen.findByLabelText('researchWorkspace.draftTitle'), { target: { value: 'Edited title' } })
    expect(screen.getByRole('button', { name: 'researchWorkspace.saveDraft' })).toBeDisabled()
    fireEvent.click(screen.getByLabelText('researchWorkspace.reviewed'))
    fireEvent.click(screen.getByRole('button', { name: 'researchWorkspace.saveDraft' }))
    await waitFor(() => expect(mocks.saveResearchContent).toHaveBeenCalledWith(expect.objectContaining({ id: 'draft-1', materialize: true, draft: expect.objectContaining({ title: 'Edited title', sourceSessionId: session.id, sourceResultIds: [result.id] }) })))
    await screen.findByText('social-1')
    fireEvent.click(screen.getByLabelText('researchWorkspace.reviewed'))
    fireEvent.click(screen.getByRole('button', { name: 'researchWorkspace.openImages' }))
    await waitFor(() => expect(mocks.image).toHaveBeenCalledWith(expect.objectContaining({ sourceProductId: null, sourceGenerationId: null, productTitle: 'Edited title', imageBrief: record().draft.imageBrief })))
    expect(mocks.executeResearch).not.toHaveBeenCalled()
    expect(mocks.generateResearchContent).not.toHaveBeenCalled()
  })

  it('requires SKU and price before materializing a Xianyu draft', async () => {
    mocks.listResearchContent.mockResolvedValue([record('xianyu')])
    mount(); await openHistory()
    fireEvent.click(await screen.findByLabelText('researchWorkspace.reviewed'))
    const save = screen.getByRole('button', { name: 'researchWorkspace.saveProduct' })
    expect(save).toBeDisabled()
    fireEvent.change(screen.getByLabelText('researchWorkspace.sku'), { target: { value: 'SKU-1' } })
    fireEvent.change(screen.getByLabelText('researchWorkspace.price'), { target: { value: '20' } })
    fireEvent.click(save)
    await waitFor(() => expect(mocks.saveResearchContent).toHaveBeenCalledWith(expect.objectContaining({ materialize: true, sku: 'SKU-1', price: 20 })))
  })

  it('keeps both locales complete', () => {
    const keys = (value: object, prefix = ''): string[] => Object.entries(value).flatMap(([key, child]) => typeof child === 'object' ? keys(child, `${prefix}${key}.`) : `${prefix}${key}`)
    expect(keys(zh).sort()).toEqual(keys(en).sort())
  })
})
