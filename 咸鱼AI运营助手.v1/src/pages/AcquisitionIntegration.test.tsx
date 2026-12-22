import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AppShell } from '../components/AppShell'
import { AcquisitionCandidates } from '../features/daily/AcquisitionCandidates'
import { AcquisitionComposer } from '../features/research/AcquisitionComposer'
import { AIPage } from './AIPage'
import { ProductsPage } from './ProductsPage'
import type { AcquisitionCandidate, Product, ResearchContentRecord, SocialContentDetail } from '../types'
import zh from '../locales/c1-zh-CN.json'
import en from '../locales/c1-en-US.json'

const mocks = vi.hoisted(() => ({
  getSocialPublishPost: vi.fn(), setSocialPublishAsset: vi.fn(),
  listAcquisitionDrafts: vi.fn(),
  addAcquisitionCandidate: vi.fn(), previewResearchContent: vi.fn(), generateResearchContent: vi.fn(), saveResearchContent: vi.fn(), getAcquisitionDraft: vi.fn(),
  listProducts: vi.fn(), listAcquisitionContentItems: vi.fn(), getProductDetail: vi.fn(), getSocialContentDetail: vi.fn(), saveSocialContent: vi.fn(), listAssets: vi.fn(), linkSocialPostAsset: vi.fn(),
  credentialStatus: vi.fn(), listProviderChannels: vi.fn(), listAiGenerations: vi.fn(), generateProductContent: vi.fn(),
  notify: vi.fn(), image: vi.fn(), research: vi.fn(), openUrl: vi.fn(), changed: vi.fn(),
  t: (key: string) => key,
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: mocks.t, i18n: { language: 'en-US' } }) }))
vi.mock('../components/ToastContext', () => ({ useToast: () => ({ notify: mocks.notify }) }))
vi.mock('../services/ipc', () => ({ api: mocks, asAppError: (e: unknown) => e }))
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: mocks.openUrl }))

const candidate: AcquisitionCandidate = { id: 'candidate', dailyPlanId: 'today', platform: 'xiaohongshu', topic: 'APP development', contentGoal: 'Local businesses', sourceType: 'manual_topic', serviceType: null, researchSessionId: null, resultIds: [], draftId: null }
const product: Product = { id: 'product', sku: 'SKU', category: 'Design', title: 'Existing product', description: 'Original description', price: 25, status: 'active', serviceType: 'store_poster', publishStatus: 'published', publishedUrl: 'https://www.goofish.com/item?id=1072896855769', publishedAt: '2026-10-01', createdAt: '2026-10-01', updatedAt: '2026-10-01' }
const record: ResearchContentRecord = { id: 'draft', sourceProductId: null, productId: null, socialPostId: null, providerName: 'Default text', model: 'text-model', createdAt: '2026-10-01', updatedAt: '2026-10-01', draft: {
  kind: 'xiaohongshu', title: 'Title A', titles: ['Title A', 'Title B', 'Title C'], hook: 'A useful hook', body: 'Helpful tutorial', coverTitle: 'Cover title', tags: ['APP'], keywords: ['design'], cta: 'Save this tutorial', coverSuggestion: 'Clean layout', sourceSessionId: null, sourceResultIds: [],
  imageBrief: { purpose: 'Cover', recommendedAspectRatio: '3:4', visualDirection: 'Minimal', mainSubject: 'App', composition: 'Centered', environment: 'Studio', lighting: 'Soft', textOverlaySuggestions: [], requiredAssets: [], avoidElements: [] },
} }
const social: SocialContentDetail = { detail: { post: { id: 'post', platform: 'xiaohongshu', title: record.draft.title, body: record.draft.body, cta: record.draft.cta, topic: 'APP development', contentGoal: null, style: null, sourceType: 'trend_research', status: 'draft', createdAt: '2026-10-01', updatedAt: '2026-10-01', publishedAt: null }, variants: [] }, record: { ...record, socialPostId: 'post' }, assetIds: [], sources: [{ id: 'source', researchSessionId: 'session', title: 'Verified source', canonicalUrl: 'https://example.org/source', sourceDomain: 'example.org', publishedAt: null, retrievedAt: '2026-10-01', query: 'APP', snippet: 'Source summary', relevance: null, sourceType: 'official', createdAt: '2026-10-01' }] }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.listAcquisitionDrafts.mockResolvedValue([])
  mocks.addAcquisitionCandidate.mockResolvedValue(candidate)
  mocks.changed.mockResolvedValue(undefined)
  mocks.previewResearchContent.mockResolvedValue({ channelId: 'text', provider: 'Default text', model: 'text-model', mayIncurCost: true, sourceCount: 0 })
  mocks.generateResearchContent.mockResolvedValue(record)
  mocks.saveResearchContent.mockImplementation(async input => ({ ...record, draft: input.draft, socialPostId: input.materialize ? 'post' : null, updatedAt: 'saved' }))
  mocks.listProducts.mockResolvedValue([product])
  mocks.listAcquisitionContentItems.mockResolvedValue([
    { ...product, platform: 'xianyu', contentKind: 'product', topic: 'Design', sourceType: 'existing_content' },
    { id: 'post', platform: 'xiaohongshu', contentKind: 'social_post', title: 'Social post', topic: 'APP development', serviceType: null, sourceType: 'trend_research', status: 'draft', createdAt: '2026-10-01', updatedAt: '2026-10-01' },
  ])
  mocks.getProductDetail.mockResolvedValue({ product, keywords: [], variants: [], aiContent: null })
  mocks.getSocialContentDetail.mockResolvedValue(social)
  mocks.listAssets.mockResolvedValue([{ id: 'asset', originalName: 'Shared image.png', assetType: 'image' }])
  mocks.getSocialPublishPost.mockResolvedValue({ status: 'draft', assets: [], publishedAt: null, publishedUrl: null })
  mocks.setSocialPublishAsset.mockResolvedValue({ status: 'draft', assets: [{ assetId: 'asset', role: 'xhs_carousel' }] })
  mocks.saveSocialContent.mockResolvedValue(social.record)
  mocks.linkSocialPostAsset.mockResolvedValue(undefined)
  mocks.credentialStatus.mockResolvedValue({ configured: true, maskedPreview: null })
  mocks.listProviderChannels.mockResolvedValue([])
  mocks.listAiGenerations.mockResolvedValue([])
})

describe('Unified acquisition UI smoke', () => {
  it('keeps the reorganized seven navigation entries without standalone Research', () => {
    render(<AppShell page="today" onNavigate={vi.fn()}><p>Workspace</p></AppShell>)
    expect(screen.getAllByRole('button').map(b => b.textContent)).toEqual(['nav.discovery', 'nav.today', 'nav.templates', 'nav.center', 'nav.assistant', 'nav.privacy', 'nav.settings'])
    expect(screen.queryByText('nav.products')).not.toBeInTheDocument()
    expect(screen.queryByText('nav.assets')).not.toBeInTheDocument()
    expect(screen.queryByText('nav.publish')).not.toBeInTheDocument()
    expect(screen.queryByText('nav.analytics')).not.toBeInTheDocument()
    expect(screen.queryByText('nav.research')).not.toBeInTheDocument()
  })

  it('adds an arbitrary manual Xiaohongshu topic without requesting research', async () => {
    render(<AcquisitionCandidates candidates={[]} onChanged={mocks.changed} onOpenCandidate={vi.fn()} onResearch={mocks.research} />)
    fireEvent.change(screen.getByLabelText('researchWorkspace.topic'), { target: { value: 'APP development' } })
    fireEvent.click(screen.getByRole('button', { name: 'c1.addTopic' }))
    await waitFor(() => expect(mocks.changed).toHaveBeenCalled())
    expect(mocks.addAcquisitionCandidate).toHaveBeenCalledWith({ platform: 'xiaohongshu', topic: 'APP development', contentGoal: null, researchSessionId: null, resultIds: [] })
    expect(mocks.research).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'c1.findTrends' }))
    expect(mocks.research).toHaveBeenCalledOnce()
  })

  it('requires text cost confirmation, shows all social fields and hands off only after review', async () => {
    render(<AcquisitionComposer onGenerateImage={mocks.image} onViewProduct={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('researchWorkspace.topic'), { target: { value: 'APP development' } })
    fireEvent.click(screen.getByRole('button', { name: 'c1.previewDraft' }))
    const dialog = await screen.findByRole('dialog')
    expect(mocks.generateResearchContent).not.toHaveBeenCalled()
    expect(within(dialog).getByRole('button', { name: 'researchWorkspace.confirmGenerate' })).toBeDisabled()
    fireEvent.click(within(dialog).getByLabelText('researchWorkspace.confirmCost'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'researchWorkspace.confirmGenerate' }))
    await screen.findByRole('button', { name: 'Title C' })
    expect(mocks.generateResearchContent).toHaveBeenCalledWith(expect.objectContaining({ sessionId: null, resultIds: [], topic: 'APP development', expectedChannelId: 'text', confirmedCost: true }))
    expect(screen.getByLabelText('c1.hook')).toHaveValue('A useful hook')
    expect(screen.getByLabelText('c1.coverTitle')).toHaveValue('Cover title')
    expect(mocks.image).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Title B' }))
    expect(screen.getByLabelText('researchWorkspace.draftTitle')).toHaveValue('Title B')
    fireEvent.click(screen.getByLabelText('researchWorkspace.reviewed'))
    fireEvent.click(screen.getByRole('button', { name: 'researchWorkspace.saveDraft' }))
    await waitFor(() => expect(mocks.saveResearchContent).toHaveBeenCalledWith(expect.objectContaining({ materialize: true, draft: expect.objectContaining({ title: 'Title B' }) })))
    await screen.findByText(/researchWorkspace.socialSaved/)
    fireEvent.click(screen.getByLabelText('researchWorkspace.reviewed'))
    fireEvent.click(screen.getByRole('button', { name: 'researchWorkspace.openImages' }))
    await waitFor(() => expect(mocks.image).toHaveBeenCalledWith(expect.objectContaining({ imageBrief: record.draft.imageBrief })))
  })

  it('carries research candidate trace into the shared preview contract', async () => {
    render(<AcquisitionComposer candidate={{ ...candidate, sourceType: 'trend_research', researchSessionId: 'session', resultIds: ['source'] }} onGenerateImage={mocks.image} onViewProduct={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'c1.previewDraft' }))
    await screen.findByRole('dialog')
    expect(mocks.previewResearchContent).toHaveBeenCalledWith(expect.objectContaining({ candidateId: 'candidate', sessionId: 'session', resultIds: ['source'] }))
  })

  it('aggregates both objects, filters platforms and opens the original Product detail', async () => {
    render(<ProductsPage />)
    await screen.findByRole('button', { name: 'Social post' })
    fireEvent.click(screen.getByRole('button', { name: 'Existing product' }))
    expect(await screen.findByText('Original description')).toBeInTheDocument()
    expect(mocks.getProductDetail).toHaveBeenCalledWith('product')
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'common.close' }))
    fireEvent.click(screen.getByRole('tab', { name: 'c1.libraryTabs.xiaohongshu' }))
    expect(screen.queryByRole('button', { name: 'Existing product' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Social post' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: 'c1.libraryTabs.xianyu' }))
    expect(screen.getByText('Existing product')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Social post' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'products.openPublished' })).toBeInTheDocument()
  })

  it('edits SocialPost details, retains separate real source links and uses the shared asset library', async () => {
    render(<ProductsPage onGenerateImage={mocks.image} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Social post' }))
    await screen.findByText('Verified source')
    expect(screen.getByLabelText('researchWorkspace.body')).toHaveValue('Helpful tutorial')
    expect(screen.getByRole('link', { name: 'https://example.org/source' })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('researchWorkspace.body'), { target: { value: 'Edited tutorial' } })
    fireEvent.click(screen.getByRole('button', { name: 'researchWorkspace.saveEdits' }))
    await waitFor(() => expect(mocks.saveSocialContent).toHaveBeenCalledWith('post', expect.objectContaining({ body: 'Edited tutorial' })))
    await waitFor(() => expect(screen.getByLabelText('Shared image.png')).not.toBeDisabled())
    fireEvent.change(screen.getByLabelText('Shared image.png'), { target: { value: 'xhs_carousel' } })
    await waitFor(() => expect(mocks.setSocialPublishAsset).toHaveBeenCalledWith('post', 'asset', 'xhs_carousel'))
    expect(mocks.image).not.toHaveBeenCalled()
  })

  it('exposes the three AI tabs, retains manual Xianyu inputs and opens nested research', async () => {
    render(<AIPage models={{ operationsModel: 'text', advancedModel: 'advanced', imageModel: 'image' }} imageSeed={null} onConfigure={vi.fn()} onViewProduct={vi.fn()} onResearch={mocks.research} />)
    expect(screen.getAllByRole('tab')).toHaveLength(3)
    expect(screen.getByRole('tab', { name: 'c1.xianyuTab' })).toHaveAttribute('aria-selected', 'true')
    fireEvent.click(screen.getByRole('tab', { name: 'c1.socialTab' }))
    expect(screen.getByRole('heading', { name: 'c1.manualDraft' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'c1.startTrends' }))
    expect(mocks.research).toHaveBeenCalledOnce()
    expect(mocks.generateProductContent).not.toHaveBeenCalled()
  })

  it('sends a manual Xianyu request through the original M2 generator', async () => {
    mocks.generateProductContent.mockRejectedValue({ messageKey: 'mock.failure' })
    render(<AIPage models={{ operationsModel: 'text', advancedModel: 'advanced', imageModel: 'image' }} imageSeed={null} onConfigure={vi.fn()} onViewProduct={vi.fn()} />)
    fireEvent.change(screen.getByLabelText(/m2.ai.brief/), { target: { value: 'A custom poster for my store' } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'm2.ai.generate' })).not.toBeDisabled())
    fireEvent.click(screen.getByRole('button', { name: 'm2.ai.generate' }))
    await waitFor(() => expect(mocks.generateProductContent).toHaveBeenCalledWith(expect.objectContaining({ brief: 'A custom poster for my store', mode: 'create', sourceProductId: null })))
    expect(mocks.generateResearchContent).not.toHaveBeenCalled()
  })

  it('keeps every C1 label translated in both locales', () => {
    const paths = (value: object, prefix = ''): string[] => Object.entries(value).flatMap(([key, item]) => typeof item === 'object' ? paths(item, prefix + key + '.') : [prefix + key])
    expect(paths(zh)).toEqual(paths(en))
  })
})
