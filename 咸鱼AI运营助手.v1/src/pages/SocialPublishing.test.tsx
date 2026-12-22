import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PublishPage } from './PublishPage'
import { AcquisitionCandidates } from '../features/daily/AcquisitionCandidates'
import { SocialPostDetails } from '../features/research/SocialPostDetails'
import type { AcquisitionCandidate, SocialPublishDetail } from '../types'
import zh from '../locales/c2-zh-CN.json'
import en from '../locales/c2-en-US.json'

const mock = vi.hoisted(() => ({
  listSocialPublishPosts: vi.fn(), listAssets: vi.fn(), getSocialPublishPost: vi.fn(), transitionSocialPublish: vi.fn(),
  recordSocialPublication: vi.fn(), exportSocialPublishPackage: vi.fn(), getSocialExportDirectory: vi.fn(), setSocialPublishAsset: vi.fn(),
  getSocialContentDetail: vi.fn(), saveSocialContent: vi.fn(),
  browserStatus: vi.fn(), listAssistedPublishJobs: vi.fn(), listProducts: vi.fn(), launchXianyuBrowser: vi.fn(),
  openLocalFolder: vi.fn(), openUrl: vi.fn(), clipboard: vi.fn(), notify: vi.fn(), t: (key: string) => key.startsWith('c2.errors.') ? `Translated: ${key}` : key,
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: mock.t, i18n: { language: 'en-US' } }) }))
vi.mock('../services/ipc', () => ({ api: mock, asAppError: (e: unknown) => e }))
vi.mock('../components/ToastContext', () => ({ useToast: () => ({ notify: mock.notify }) }))
vi.mock('@tauri-apps/plugin-opener', () => ({ openPath: mock.openLocalFolder, openUrl: mock.openUrl }))

const base: SocialPublishDetail = {
  item: { id: 'post', platform: 'xiaohongshu', contentKind: 'social_post', title: 'Reviewed title', topic: 'Beauty', serviceType: null, sourceType: 'manual_topic', status: 'ready', createdAt: '2026-10-02', updatedAt: '2026-10-02' },
  status: 'ready', body: 'Body without source URLs', hashtags: '#Beauty #Hangzhou', publishedAt: null, publishedUrl: null, queuedAt: null,
  lastExportedAt: null, exportOutdated: false, assets: [], sources: [], events: [],
}
let current: SocialPublishDetail
const open = () => render(<PublishPage onViewProduct={vi.fn()} socialPostId="post" />)
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

beforeEach(() => {
  vi.clearAllMocks(); current = structuredClone(base)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: mock.clipboard } })
  mock.clipboard.mockResolvedValue(undefined); mock.openLocalFolder.mockResolvedValue(undefined)
  mock.listSocialPublishPosts.mockImplementation(async () => [current])
  mock.getSocialPublishPost.mockImplementation(async () => current)
  mock.listAssets.mockResolvedValue([{ id: 'asset', originalName: 'Shared image.png', assetType: 'image', mimeType: 'image/png' }])
  mock.transitionSocialPublish.mockImplementation(async (_id, action) => {
    current = { ...current, status: action === 'prepare' ? 'ready' : action === 'revert_publication' && !current.queuedAt ? 'ready' : 'queued', queuedAt: action === 'queue' ? '2026-10-02' : current.queuedAt, publishedAt: null, publishedUrl: null }
    return current
  })
  mock.recordSocialPublication.mockImplementation(async input => {
    current = { ...current, status: 'published', publishedAt: input.publishedAt, publishedUrl: input.publishedUrl }
    return current
  })
  mock.exportSocialPublishPackage.mockResolvedValue({ directory: 'D:\\data\\exports\\social\\post', exportedAt: '2026-10-02', assetCount: 0, sourceCount: 0 })
  mock.getSocialExportDirectory.mockResolvedValue('D:\\data\\exports\\social\\post')
  mock.setSocialPublishAsset.mockImplementation(async (_id, assetId, role) => { current = { ...current, assets: [{ assetId, role }], exportOutdated: true }; return current })
  mock.browserStatus.mockResolvedValue({ connected: false, processRunning: false, canReconnect: false })
  mock.listAssistedPublishJobs.mockResolvedValue([]); mock.listProducts.mockResolvedValue([])
})

describe('C2 manual publishing workflow', () => {
  it('uses exactly two tabs and retains the M5 workbench without launching a browser', async () => {
    render(<PublishPage onViewProduct={vi.fn()} />)
    await waitFor(() => expect(mock.browserStatus).toHaveBeenCalledOnce())
    expect(screen.getAllByRole('tab')).toHaveLength(2)
    expect(screen.getByRole('tab', { name: 'researchWorkspace.platforms.xianyu' })).toHaveAttribute('aria-selected', 'true')
    fireEvent.click(screen.getByRole('tab', { name: 'researchWorkspace.platforms.xiaohongshu' }))
    await screen.findByRole('article', { name: 'Reviewed title' })
    expect(mock.launchXianyuBrowser).not.toHaveBeenCalled()
    expect(screen.queryByText('private_circle')).not.toBeInTheDocument()
  })

  it('only copies on explicit clicks; direct social entry never queries or launches browsers', async () => {
    open(); await screen.findByRole('article')
    expect(mock.clipboard).not.toHaveBeenCalled(); expect(mock.browserStatus).not.toHaveBeenCalled()
    for (const name of ['c2.copyTitle', 'c2.copyBody', 'c2.copyTags']) { click(name); await waitFor(() => expect(screen.getByRole('button', { name })).not.toBeDisabled()) }
    expect(mock.clipboard.mock.calls.map(call => call[0])).toEqual([base.item.title, base.body, base.hashtags])
    expect(mock.recordSocialPublication).not.toHaveBeenCalled(); expect(mock.transitionSocialPublish).not.toHaveBeenCalled()
  })

  it('queues explicitly, exports and opens validated directory without marking published', async () => {
    open(); await screen.findByRole('article')
    expect(mock.transitionSocialPublish).not.toHaveBeenCalled()
    click('c2.queue'); await screen.findByText('c2.statuses.queued', { selector: 'span' })
    expect(mock.transitionSocialPublish).toHaveBeenCalledWith('post', 'queue', true)
    click('c2.export'); await screen.findByRole('status')
    expect(mock.exportSocialPublishPackage).toHaveBeenCalledWith('post')
    click('c2.openDirectory'); await waitFor(() => expect(mock.openLocalFolder).toHaveBeenCalledWith('D:\\data\\exports\\social\\post'))
    expect(mock.recordSocialPublication).not.toHaveBeenCalled(); expect(mock.openUrl).not.toHaveBeenCalled()
    expect(current.status).toBe('queued')
  })

  it('reports export-first and export failures without opening folders or silently publishing', async () => {
    mock.getSocialExportDirectory.mockRejectedValueOnce({ messageKey: 'c2.errors.exportFirst' })
    mock.exportSocialPublishPackage.mockRejectedValueOnce({ messageKey: 'c2.errors.asset' })
    open(); await screen.findByRole('article'); click('c2.openDirectory')
    expect(await screen.findByRole('alert')).toHaveTextContent('c2.errors.exportFirst')
    expect(mock.openLocalFolder).not.toHaveBeenCalled()
    click('c2.export'); expect(await screen.findByRole('alert')).toHaveTextContent('c2.errors.asset')
    expect(mock.recordSocialPublication).not.toHaveBeenCalled()
  })

  it('requires explicit publication confirmation, accepts no URL, supports correction and revert', async () => {
    open(); await screen.findByRole('article'); click('c2.markPublished')
    let dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'common.confirm' })).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText('c2.publishedAt'), { target: { value: '2026-10-01T10:30' } })
    fireEvent.click(within(dialog).getByLabelText('c2.alreadyPublished'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'common.confirm' }))
    await screen.findByRole('button', { name: 'c2.correct' })
    expect(mock.recordSocialPublication).toHaveBeenCalledWith({ id: 'post', publishedAt: new Date('2026-10-01T10:30').toISOString(), publishedUrl: null, confirmed: true })
    click('c2.correct'); dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('c2.publishedUrl'), { target: { value: 'https://www.xiaohongshu.com/explore/manual' } })
    fireEvent.click(within(dialog).getByLabelText('c2.confirmCorrection'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'common.confirm' }))
    await screen.findByRole('link', { name: 'https://www.xiaohongshu.com/explore/manual' })
    click('c2.revert'); expect(mock.transitionSocialPublish).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'c2.confirmRevert' }))
    await screen.findByRole('button', { name: 'c2.queue' })
    expect(mock.transitionSocialPublish).toHaveBeenCalledWith('post', 'revert_publication', true)
    expect(mock.openUrl).not.toHaveBeenCalled()
  })

  it('selects existing cover assets and reexports, retaining source links outside body', async () => {
    current.sources = [{ id: 'source', researchSessionId: 'session', title: 'Evidence', canonicalUrl: 'https://example.org/source', sourceDomain: 'example.org', publishedAt: null, retrievedAt: '2026-10-02', query: 'Beauty', snippet: 'Source', relevance: null, sourceType: 'official', createdAt: '2026-10-02' }]
    open(); await screen.findByRole('article')
    expect(screen.getByText('c2.noCover')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Shared image.png'), { target: { value: 'xhs_cover' } })
    await screen.findByText('c2.exportOutdated')
    expect(mock.setSocialPublishAsset).toHaveBeenCalledWith('post', 'asset', 'xhs_cover')
    expect(screen.queryByText('c2.noCover')).not.toBeInTheDocument()
    click('c2.export'); await screen.findByRole('status')
    expect(screen.getByText('https://example.org/source')).toHaveAttribute('href', 'https://example.org/source')
    expect(mock.openUrl).not.toHaveBeenCalled()
  })

  it('Today hands off a ready post only after the user queues it', async () => {
    const candidate: AcquisitionCandidate = { id: 'candidate', dailyPlanId: 'today', platform: 'xiaohongshu', topic: 'Beauty', serviceType: null, sourceType: 'manual_topic', researchSessionId: null, resultIds: [], contentGoal: null, draftId: 'draft', socialPostId: 'post', socialPublishStatus: 'ready' }
    const onOpenPublish = vi.fn(); const changed = vi.fn().mockResolvedValue(undefined)
    render(<AcquisitionCandidates candidates={[candidate]} onChanged={changed} onOpenCandidate={vi.fn()} onResearch={vi.fn()} onOpenPublish={onOpenPublish} />)
    expect(mock.transitionSocialPublish).not.toHaveBeenCalled(); click('c2.queue')
    await waitFor(() => expect(onOpenPublish).toHaveBeenCalledWith('post'))
    expect(changed).toHaveBeenCalledOnce()
  })

  it('content library prepares and hands off without duplicating export controls', async () => {
    current.status = 'draft'
    mock.getSocialContentDetail.mockImplementation(async () => ({ detail: { post: { ...current.item, status: current.status }, variants: [] }, record: { id: 'draft', updatedAt: '2026-10-02', socialPostId: 'post', draft: { kind: 'xiaohongshu', title: current.item.title, titles: [], body: current.body, tags: [], keywords: [], hook: '', coverTitle: '', sourceResultIds: [] } }, assetIds: [], sources: [] }))
    const onOpenPublish = vi.fn()
    render(<SocialPostDetails id="post" onClose={vi.fn()} onChanged={vi.fn().mockResolvedValue(undefined)} onOpenPublish={onOpenPublish} />)
    await screen.findByRole('button', { name: 'c2.prepare' })
    expect(screen.queryByRole('button', { name: 'c2.export' })).not.toBeInTheDocument()
    click('c2.prepare'); await screen.findByRole('button', { name: 'c2.queue' }); click('c2.queue')
    await waitFor(() => expect(onOpenPublish).toHaveBeenCalledWith('post'))
  })

  it('has locale parity for every status, action, history event and error', () => {
    const keys = (value: object, prefix = ''): string[] => Object.entries(value).flatMap(([key, item]) => typeof item === 'object' ? keys(item, `${prefix}${key}.`) : [`${prefix}${key}`]).sort()
    expect(keys(zh)).toEqual(keys(en))
  })
})
