import { createElement } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PublishPage } from './PublishPage'
import type { BrowserStatus, PageInspection } from '../types'

const mocks = vi.hoisted(() => ({
  browserStatus: vi.fn(),
  reconnectXianyuBrowser: vi.fn(),
  listAssistedPublishJobs: vi.fn(),
  listProducts: vi.fn(),
  closeXianyuBrowser: vi.fn(),
  readAssetPreview: vi.fn(),
  startAssistedPublish: vi.fn(),
  restoreAssistedPublish: vi.fn(),
  detectAssistedPublishResult: vi.fn(),
  notify: vi.fn(),
}))

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'zh-CN' } }) }))
vi.mock('../components/ToastContext', () => ({ useToast: () => ({ notify: mocks.notify }) }))
vi.mock('../services/ipc', () => ({
  api: mocks,
  asAppError: (error: unknown) => error,
}))

const status = (values: Partial<BrowserStatus>): BrowserStatus => ({
  available: true,
  state: 'ready',
  engine: 'system_edge',
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  profilePath: 'D:\\BusinessData\\browser\\profile\\xianyu',
  binariesPath: 'D:\\BusinessData\\browser\\browsers',
  downloadsPath: 'D:\\BusinessData\\browser\\downloads',
  diagnosticsPath: 'D:\\BusinessData\\browser\\diagnostics',
  tempPath: 'D:\\BusinessData\\browser\\temp',
  publishMode: 'assisted_manual_confirmation',
  adapterVersion: 'xianyu-web.v1',
  connected: false,
  processRunning: false,
  processId: null,
  launchTimestamp: null,
  cdpHost: '127.0.0.1',
  cdpPort: null,
  cdpReachable: false,
  pageCount: 0,
  currentUrl: null,
  adapterDetectable: false,
  canReconnect: false,
  errorCode: null,
  ...values,
})

const loggedInHome: PageInspection = {
  adapterVersion: 'xianyu-web.v1',
  pageState: 'home',
  loginState: 'logged_in',
  url: 'https://www.goofish.com/',
  title: '闲鱼',
  titleField: { detected: false, selectorType: null, accessibleName: null },
  descriptionField: { detected: false, selectorType: null, accessibleName: null },
  priceField: { detected: false, selectorType: null, accessibleName: null },
  imageUpload: { detected: false, selectorType: null, accessibleName: null },
  finalSubmit: { detected: false, selectorType: null, accessibleName: null },
  fingerprint: {
    pathMatches: false,
    imageSignal: false,
    descriptionSignal: false,
    priceSignal: false,
    finalSubmitSignal: false,
    matched: false,
  },
  structureChanged: false,
  securityChallenge: false,
}

const publishJob = (workflowStatus: 'awaiting_manual_review' | 'awaiting_manual_publish' | 'awaiting_user_confirmation' | 'security_verification_required' | 'published_confirmed') => ({
  jobId: 'job-result', productId: 'product-result', sku: 'SKU-R', title: 'Result item', serviceType: 'custom', sourceType: 'manual' as const,
  workflowStatus, imageCount: 1, readyToPublish: true, productChangedAfterSnapshot: false,
  lastErrorCode: null, lastErrorMessage: null, publishedAt: workflowStatus === 'published_confirmed' ? '2026-08-13T00:00:00Z' : null,
  publishedUrl: workflowStatus === 'published_confirmed' ? 'https://www.goofish.com/item/123' : null,
  confirmationSource: workflowStatus === 'published_confirmed' ? 'auto_detected' as const : null,
  createdAt: '2026-08-13T00:00:00Z', updatedAt: '2026-08-13T00:00:00Z',
  snapshot: { id: 'snapshot-r', jobId: 'job-result', productId: 'product-result', sku: 'SKU-R', serviceType: 'custom', title: 'Result item', description: 'Description', price: 49, images: [], primaryCoverAssetId: null, sourceProductUpdatedAt: '2026-08-13T00:00:00Z', createdAt: '2026-08-13T00:00:00Z' },
})

describe('publishing browser detection controls', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listAssistedPublishJobs.mockResolvedValue([])
    mocks.listProducts.mockResolvedValue([])
  })

  it('recovers stale frontend state through the reconnect action', async () => {
    const stale = status({ processRunning: true, processId: 1200, cdpPort: 43123 })
    const connected = status({
      state: 'connected',
      connected: true,
      processRunning: true,
      processId: 1200,
      cdpPort: 43123,
      cdpReachable: true,
      pageCount: 1,
      currentUrl: 'https://www.goofish.com/',
      adapterDetectable: true,
      canReconnect: true,
    })
    mocks.browserStatus.mockResolvedValue(stale)
    mocks.reconnectXianyuBrowser.mockResolvedValue({ browser: connected, inspection: loggedInHome })

    render(createElement(PublishPage, { onViewProduct: vi.fn() }))
    const reconnect = await screen.findByRole('button', { name: 'm5.reconnect' })
    expect(reconnect).toBeEnabled()
    fireEvent.click(reconnect)

    await waitFor(() => expect(mocks.reconnectXianyuBrowser).toHaveBeenCalledOnce())
    expect(await screen.findByText('m5.states.home')).toBeInTheDocument()
    expect(screen.getByText('m5.states.logged_in')).toBeInTheDocument()
  })

  it('keeps detection disabled when only Edge is installed and no dedicated session exists', async () => {
    mocks.browserStatus.mockResolvedValue(status({}))
    render(createElement(PublishPage, { onViewProduct: vi.fn() }))
    expect(await screen.findByRole('button', { name: 'm5.reconnect' })).toBeDisabled()
  })

  it('requires confirmation before closing the dedicated browser', async () => {
    const running = status({ processRunning: true, processId: 1200, cdpPort: 43123 })
    mocks.browserStatus.mockResolvedValueOnce(running).mockResolvedValue(status({}))
    mocks.closeXianyuBrowser.mockResolvedValue(undefined)

    render(createElement(PublishPage, { onViewProduct: vi.fn() }))
    fireEvent.click(await screen.findByTitle('m5.closeBrowser'))
    expect(mocks.closeXianyuBrowser).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'm5.closeConfirmTitle' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'm5.closeConfirmAction' }))
    await waitFor(() => expect(mocks.closeXianyuBrowser).toHaveBeenCalledOnce())
  })

  it('shows the fixed snapshot before sending an explicit fill confirmation', async () => {
      const job = {
      jobId: 'job-1', productId: 'product-1', sku: 'SKU-1', title: '门店海报设计', serviceType: 'custom', sourceType: 'manual' as const,
      workflowStatus: 'queued' as const, imageCount: 1, readyToPublish: true, productChangedAfterSnapshot: false,
       lastErrorCode: null, lastErrorMessage: null, createdAt: '2026-08-13T00:00:00Z', updatedAt: '2026-08-13T00:00:00Z',
       publishedAt: null, publishedUrl: null, confirmationSource: null,
      snapshot: {
        id: 'snapshot-1', jobId: 'job-1', productId: 'product-1', sku: 'SKU-1', serviceType: 'custom', title: '门店海报设计', description: '定制门店宣传图', price: 49,
        images: [{ assetId: 'asset-1', path: 'D:\\BusinessData\\generated\\cover.png', mimeType: 'image/png', role: 'cover', sortOrder: 0, primary: true }],
        primaryCoverAssetId: 'asset-1', sourceProductUpdatedAt: '2026-08-13T00:00:00Z', createdAt: '2026-08-13T00:00:00Z',
      },
    }
    mocks.browserStatus.mockResolvedValue(status({ connected: true, processRunning: true, cdpReachable: true }))
    mocks.listAssistedPublishJobs.mockResolvedValue([job])
    mocks.listProducts.mockResolvedValue([])
    mocks.readAssetPreview.mockResolvedValue('data:image/png;base64,preview')
    mocks.startAssistedPublish.mockResolvedValue({ job: { ...job, workflowStatus: 'awaiting_manual_review' }, preflight: { status: 'ready', issues: [], imageCount: 1 }, validation: null })

    render(createElement(PublishPage, { onViewProduct: vi.fn() }))
    fireEvent.click(await screen.findByRole('button', { name: 'm5.startFill' }))
    expect(mocks.startAssistedPublish).not.toHaveBeenCalled()
    expect(await screen.findByRole('dialog', { name: 'm5.startConfirmTitle' })).toBeInTheDocument()
    expect(screen.getAllByText('门店海报设计')).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', { name: 'm5.startConfirmAction' }))
    await waitFor(() => expect(mocks.startAssistedPublish).toHaveBeenCalledWith('job-1', true))
  })

  it('only detects a result after the user reports a manual Edge action', async () => {
    const waiting = publishJob('awaiting_manual_publish')
    const confirmed = publishJob('published_confirmed')
    mocks.browserStatus.mockResolvedValue(status({ connected: true, processRunning: true, cdpReachable: true }))
    mocks.listAssistedPublishJobs.mockResolvedValue([waiting])
    mocks.listProducts.mockResolvedValue([])
    mocks.detectAssistedPublishResult.mockResolvedValue({
      job: confirmed,
      evidence: { state: 'success', pageUrl: 'https://www.goofish.com/item/123', publishedUrl: 'https://www.goofish.com/item/123', signal: '发布成功', securityChallenge: false },
    })

    render(createElement(PublishPage, { onViewProduct: vi.fn() }))
    fireEvent.click(await screen.findByText('Result item'))
    const detect = await screen.findByRole('button', { name: 'm5.detectPublishResult' })
    expect(screen.queryByRole('button', { name: /自动发布/i })).not.toBeInTheDocument()
    fireEvent.click(detect)

    await waitFor(() => expect(mocks.detectAssistedPublishResult).toHaveBeenCalledWith('job-result'))
    expect(mocks.notify).toHaveBeenCalledWith('m5.resultDetection.success', 'success')
  })

  it('requires snapshot confirmation before restoring a missing review draft', async () => {
    const waiting = publishJob('awaiting_manual_review')
    mocks.browserStatus.mockResolvedValue(status({ connected: true, processRunning: true, cdpReachable: true }))
    mocks.listAssistedPublishJobs.mockResolvedValue([waiting])
    mocks.listProducts.mockResolvedValue([])
    mocks.restoreAssistedPublish.mockResolvedValue({ job: waiting, preflight: { status: 'ready', issues: [], imageCount: 1 }, validation: null })

    render(createElement(PublishPage, { onViewProduct: vi.fn() }))
    fireEvent.click(await screen.findByText('Result item'))
    fireEvent.click(await screen.findByRole('button', { name: 'm5.restoreDraft' }))
    expect(mocks.restoreAssistedPublish).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'm5.restoreConfirmTitle' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'm5.restoreConfirmAction' }))
    await waitFor(() => expect(mocks.restoreAssistedPublish).toHaveBeenCalledWith('job-result', true))
  })

  it('shows persisted confirmation source and the trusted item action', async () => {
    mocks.browserStatus.mockResolvedValue(status({ connected: true, processRunning: true, cdpReachable: true }))
    mocks.listAssistedPublishJobs.mockResolvedValue([publishJob('published_confirmed')])
    mocks.listProducts.mockResolvedValue([])

    render(createElement(PublishPage, { onViewProduct: vi.fn() }))
    fireEvent.click(await screen.findByText('Result item'))
    expect(await screen.findByText('m5.publishedConfirmed')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'm5.openPublishedItem' })).toBeInTheDocument()
  })

  it('shows manual confirmation only after result detection is ambiguous', async () => {
    mocks.browserStatus.mockResolvedValue(status({ connected: true, processRunning: true, cdpReachable: true }))
    mocks.listAssistedPublishJobs.mockResolvedValue([publishJob('awaiting_user_confirmation')])
    mocks.listProducts.mockResolvedValue([])

    render(createElement(PublishPage, { onViewProduct: vi.fn() }))
    fireEvent.click(await screen.findByText('Result item'))
    expect(await screen.findByRole('button', { name: 'm5.confirmPublished' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'm5.confirmFailed' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'm5.detectPublishResult' })).not.toBeInTheDocument()
  })

  it.each(['awaiting_user_confirmation', 'security_verification_required'] as const)('never offers another form fill while result handling is %s', async (workflowStatus) => {
    mocks.browserStatus.mockResolvedValue(status({ connected: true, processRunning: true, cdpReachable: true }))
    mocks.listAssistedPublishJobs.mockResolvedValue([publishJob(workflowStatus)])

    render(createElement(PublishPage, { onViewProduct: vi.fn() }))
    await screen.findByText('Result item')
    expect(screen.queryByRole('button', { name: 'm5.startFill' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'm5.retryFill' })).not.toBeInTheDocument()
  })
})
