import { ActionButton } from '../components/GlassControls'
import {label as uiLabel} from '../web/siteLocale'
import { Check, ClipboardCheck, ExternalLink, FileSearch, Image, LoaderCircle, MonitorUp, Play, Power, RefreshCw, ShieldAlert, X } from 'lucide-react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '../components/EmptyState'
import { Modal } from '../components/Modal'
import { PostPreviewCarousel } from '../components/PostPreviewCarousel'
import { PageHeader } from '../components/PageHeader'
import { useToast } from '../components/ToastContext'
import { SocialPublishWorkspace } from '../features/publishing/SocialPublishWorkspace'
import { api, asAppError } from '../services/ipc'
import type { AssistedPublishResult, BrowserStatus, FieldDetection, PageInspection, Product, PublishJobDetail, PlatformCapability } from '../types'
import { formatDate } from '../utils/format'

type BusyAction = 'connect' | 'inspect' | 'diagnostic' | 'close' | 'enqueue' | `start:${string}` | `restore:${string}` | `revalidate:${string}` | `refresh:${string}` | `retry:${string}` | `review:${string}` | `detect:${string}` | `confirm:${string}` | `cancel:${string}`
type FillIntent = { job: PublishJobDetail; mode: 'start' | 'restore' }

function canContinueDetection(browser: BrowserStatus | null): boolean {
  return Boolean(browser?.connected || browser?.processRunning || browser?.canReconnect)
}

function XianyuPublishWorkbench({ onViewProduct }: { onViewProduct: (productId: string) => void }) {
  const { t } = useTranslation()
  const { notify } = useToast()
  const [browser, setBrowser] = useState<BrowserStatus | null>(null)
  const [inspection, setInspection] = useState<PageInspection | null>(null)
  const [jobs, setJobs] = useState<PublishJobDetail[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [selectedProductId, setSelectedProductId] = useState('')
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null)
  const [lastResult, setLastResult] = useState<AssistedPublishResult | null>(null)
  const [busy, setBusy] = useState<BusyAction | null>(null)
  const [confirmClose, setConfirmClose] = useState(false)
  const [pendingFill, setPendingFill] = useState<FillIntent | null>(null)
  const [primaryPreview, setPrimaryPreview] = useState<string | null>(null)
  const report = useCallback((error: unknown) => notify(t(asAppError(error).messageKey), 'error'), [notify, t])

  const loadJobs = useCallback(async () => {
    const values = await api.listAssistedPublishJobs()
    setJobs(values)
    return values
  }, [])

  useEffect(() => {
    let active = true
    void Promise.all([api.browserStatus(), api.listAssistedPublishJobs(), api.listProducts()])
      .then(([status, jobValues, productValues]) => {
        if (!active) return
        setBrowser(status)
        setJobs(jobValues)
        setProducts(productValues)
        setSelectedProductId(productValues[0]?.id ?? '')
      })
      .catch((error) => { if (active) report(error) })
    return () => { active = false }
  }, [report])

  const connect = async () => { setBusy('connect'); try { setBrowser(await api.launchXianyuBrowser()); setInspection(null) } catch (error) { report(error) } finally { setBusy(null) } }
  const inspect = async () => { setBusy('inspect'); try { const result = await api.reconnectXianyuBrowser(); setBrowser(result.browser); setInspection(result.inspection) } catch (error) { setBrowser(await api.browserStatus().catch(() => browser)); report(error) } finally { setBusy(null) } }
  const diagnostic = async () => { setBusy('diagnostic'); try { const result = await api.createXianyuDiagnostic(); setBrowser(result.browser); setInspection(result.inspection); notify(t('m5.diagnosticCreated', { path: result.directory }), 'success') } catch (error) { report(error) } finally { setBusy(null) } }
  const close = async () => { setConfirmClose(false); setBusy('close'); try { await api.closeXianyuBrowser(); setBrowser(await api.browserStatus()); setInspection(null); notify(t('m5.browserClosed'), 'info') } catch (error) { report(error) } finally { setBusy(null) } }
  const enqueue = async () => {
    if (!selectedProductId) return
    setBusy('enqueue')
    try {
      const job = await api.enqueueAssistedPublishJob(selectedProductId)
      await loadJobs()
      setSelectedJobId(job.jobId)
      notify(t('m5.jobCreated'), 'success')
    } catch (error) { report(error) } finally { setBusy(null) }
  }
  const refreshSnapshot = async (jobId: string) => {
    setBusy(`refresh:${jobId}`)
    try {
      await api.refreshPublishSnapshot(jobId)
      await loadJobs()
      setLastResult(null)
      notify(t('m5.snapshotUpdated'), 'success')
    } catch (error) { report(error) } finally { setBusy(null) }
  }
  const requestStart = async (jobId: string) => {
    const job = jobs.find((item) => item.jobId === jobId)
    if (!job?.snapshot) return
    setPendingFill({ job, mode: 'start' })
    setPrimaryPreview(null)
    const primary = job.snapshot.images.find((image) => image.primary) ?? job.snapshot.images[0]
    if (primary) setPrimaryPreview(await api.readAssetPreview(primary.assetId).catch(() => null))
  }
  const start = async (jobId: string) => {
    setBusy(`start:${jobId}`)
    try {
      const result = await api.startAssistedPublish(jobId, true)
      setLastResult(result)
      setSelectedJobId(jobId)
      setJobs((current) => current.map((job) => job.jobId === jobId ? result.job : job))
      if (result.validation) notify(t('m5.fillComplete'), 'success')
    } catch (error) {
      await loadJobs().catch(() => undefined)
      report(error)
    } finally { setBusy(null) }
  }
  const requestRestore = async (jobId: string) => {
    const job = jobs.find((item) => item.jobId === jobId)
    if (!job?.snapshot) return
    setPendingFill({ job, mode: 'restore' })
    setPrimaryPreview(null)
    const primary = job.snapshot.images.find((image) => image.primary) ?? job.snapshot.images[0]
    if (primary) setPrimaryPreview(await api.readAssetPreview(primary.assetId).catch(() => null))
  }
  const restore = async (jobId: string) => {
    setBusy(`restore:${jobId}`)
    try {
      const result = await api.restoreAssistedPublish(jobId, true)
      setLastResult(result)
      setJobs((current) => current.map((job) => job.jobId === jobId ? result.job : job))
      if (result.validation) notify(t('m5.restoreComplete'), 'success')
    } catch (error) {
      await loadJobs().catch(() => undefined)
      report(error)
    } finally { setBusy(null) }
  }
  const retry = async (jobId: string) => {
    setBusy(`retry:${jobId}`)
    try {
      const job = await api.retryAssistedPublish(jobId)
      setJobs((current) => current.map((item) => item.jobId === jobId ? job : item))
      setLastResult(null)
    } catch (error) { report(error) } finally { setBusy(null) }
  }
  const revalidate = async (jobId: string) => {
    setBusy(`revalidate:${jobId}`)
    try {
      const result = await api.revalidateAssistedPublish(jobId)
      setLastResult(result)
      setJobs((current) => current.map((job) => job.jobId === jobId ? result.job : job))
      if (result.job.workflowStatus === 'awaiting_manual_review') notify(t('m5.revalidationComplete'), 'success')
    } catch (error) { report(error) } finally { setBusy(null) }
  }
  const markReviewed = async (jobId: string) => {
    setBusy(`review:${jobId}`)
    try {
      const job = await api.markAssistedReviewed(jobId)
      setJobs((current) => current.map((item) => item.jobId === jobId ? job : item))
    } catch (error) { report(error) } finally { setBusy(null) }
  }
  const detectResult = async (jobId: string) => {
    setBusy(`detect:${jobId}`)
    try {
      const result = await api.detectAssistedPublishResult(jobId)
      setJobs((current) => current.map((item) => item.jobId === jobId ? result.job : item))
      setInspection(null)
      notify(t(`m5.resultDetection.${result.evidence.state}`), result.evidence.state === 'success' ? 'success' : result.evidence.state === 'failure' ? 'error' : 'info')
    } catch (error) { report(error) } finally { setBusy(null) }
  }
  const confirmOutcome = async (jobId: string, outcome: 'published' | 'failed', publishedUrl: string | null) => {
    setBusy(`confirm:${jobId}`)
    try {
      const job = await api.confirmAssistedOutcome(jobId, outcome, publishedUrl)
      setJobs((current) => current.map((item) => item.jobId === jobId ? job : item))
      notify(t(outcome === 'published' ? 'm5.publishedConfirmed' : 'm5.publishFailureRecorded'), outcome === 'published' ? 'success' : 'info')
    } catch (error) { report(error) } finally { setBusy(null) }
  }
  const cancel = async (jobId: string) => {
    setBusy(`cancel:${jobId}`)
    try {
      const job = await api.cancelAssistedPublish(jobId)
      setJobs((current) => current.map((item) => item.jobId === jobId ? job : item))
      notify(t('m5.cancelledConfirmed'), 'info')
    } catch (error) { report(error) } finally { setBusy(null) }
  }
  const selectedJob = jobs.find((job) => job.jobId === selectedJobId) ?? null

  return <div className="page publish-workbench">
    <section className="publish-mode-band"><span><ClipboardCheck size={21} /></span><div><small>{t('publish.mode')}</small><h2>{t('publish.assisted')}</h2><p>{t('m5.manualPublishBoundary')}</p></div></section>
    <section className="browser-foundation section-block">
      <div className="section-heading"><div><h2>{t('m5.foundationTitle')}</h2><p>{t('m5.foundationBody')}</p></div><div className="publish-browser-actions"><ActionButton className="button button-primary" type="button" disabled={!browser?.available || Boolean(browser?.processRunning) || busy !== null} onClick={() => void connect()}>{busy === 'connect' ? <LoaderCircle className="spin" size={16} /> : <MonitorUp size={16} />}{busy === 'connect' ? t('m5.connecting') : t('m5.connect')}</ActionButton><ActionButton className="button button-secondary" type="button" disabled={!canContinueDetection(browser) || busy !== null} onClick={() => void inspect()}>{busy === 'inspect' ? <LoaderCircle className="spin" size={16} /> : <RefreshCw size={16} />}{busy === 'inspect' ? t('m5.inspecting') : browser?.connected ? t('m5.inspect') : t('m5.reconnect')}</ActionButton><ActionButton className="icon-button" type="button" disabled={!browser?.connected || busy !== null} onClick={() => void diagnostic()} title={t('m5.diagnostic')}><FileSearch size={16} /></ActionButton><ActionButton className="icon-button" type="button" disabled={!browser?.processRunning || busy !== null} onClick={() => setConfirmClose(true)} title={t('m5.closeBrowser')}><Power size={16} /></ActionButton></div></div>
      <div className="browser-status-grid"><StatusMetric label={t('m5.processState')} value={browser?.processRunning ? t('m5.processRunning') : t('m5.processStopped')} active={Boolean(browser?.processRunning)} /><StatusMetric label={t('m5.cdpState')} value={browser?.cdpReachable ? t('m5.cdpConnected') : t('m5.cdpDisconnected')} active={Boolean(browser?.cdpReachable)} /><StatusMetric label={t('m5.pageState')} value={inspection ? t(`m5.states.${inspection.pageState}`) : browser?.currentUrl ? t('m5.pageDetected') : t('m5.states.unknown')} /><StatusMetric label={t('m5.loginState')} value={inspection ? t(`m5.states.${inspection.loginState}`) : t('m5.states.unknown')} /></div>
      <div className="detail-list browser-paths"><div><span>{t('m5.profile')}</span><code>{browser?.profilePath ?? '—'}</code></div><div><span>{t('m5.downloads')}</span><code>{browser?.downloadsPath ?? '—'}</code></div><div><span>{t('m5.diagnostics')}</span><code>{browser?.diagnosticsPath ?? '—'}</code></div></div>
      {browser?.processRunning && !browser.cdpReachable ? <p className="browser-guidance browser-connection-warning">{t('m5.automationNotConnected')}</p> : !browser?.connected ? <p className="browser-guidance">{t('m5.loginInstruction')}</p> : null}
      {inspection?.securityChallenge ? <div className="browser-stop-message"><ShieldAlert size={18} /><span>{t('m5.securityStop')}</span></div> : null}
      {inspection?.pageState === 'unsupported' ? <div className="browser-stop-message"><ShieldAlert size={18} /><span>{t('m5.unsupported')}</span></div> : null}
      {inspection ? <InspectionPanel inspection={inspection} /> : null}
    </section>
    <section className="section-block">
      <div className="section-heading publish-queue-heading"><div><h2>{t('publish.queueTitle')}</h2><p>{t('m5.singleProductHint')}</p></div><div className="publish-enqueue"><select value={selectedProductId} onChange={(event) => setSelectedProductId(event.target.value)} aria-label={t('m5.chooseProduct')}><option value="">{t('m5.chooseProduct')}</option>{products.map((product) => <option key={product.id} value={product.id}>{product.sku} · {product.title}</option>)}</select><ActionButton className="button button-secondary" type="button" disabled={!selectedProductId || busy !== null} onClick={() => void enqueue()}>{busy === 'enqueue' ? <LoaderCircle className="spin" size={15} /> : <ClipboardCheck size={15} />}{t('m5.enqueue')}</ActionButton></div></div>
      <QueueMetrics jobs={jobs} />
      <QueueSection jobs={jobs} busy={busy} selectedJobId={selectedJobId} onSelect={setSelectedJobId} onStart={requestStart} onRetry={retry} onRefresh={refreshSnapshot} onCancel={cancel} onViewProduct={onViewProduct} />
      {selectedJob ? <JobDetail job={selectedJob} result={lastResult?.job.jobId === selectedJob.jobId ? lastResult : null} busy={busy} onRevalidate={revalidate} onRestore={requestRestore} onReview={markReviewed} onDetect={detectResult} onConfirm={confirmOutcome} /> : null}
    </section>
    {confirmClose ? <Modal title={t('m5.closeConfirmTitle')} onClose={() => setConfirmClose(false)} footer={<><ActionButton className="button button-secondary" type="button" onClick={() => setConfirmClose(false)}>{t('common.cancel')}</ActionButton><ActionButton className="button button-primary" type="button" onClick={() => void close()}>{t('m5.closeConfirmAction')}</ActionButton></>}><p className="confirmation-copy">{t('m5.closeConfirmBody')}</p></Modal> : null}
    {pendingFill?.job.snapshot ? <StartFillConfirmation job={pendingFill.job} primaryPreview={primaryPreview} busy={busy !== null} mode={pendingFill.mode} onCancel={() => setPendingFill(null)} onConfirm={() => { const { job, mode } = pendingFill; setPendingFill(null); void (mode === 'restore' ? restore(job.jobId) : start(job.jobId)) }} /> : null}
  </div>
}

function StartFillConfirmation({ job, primaryPreview, busy, mode, onCancel, onConfirm }: { job: PublishJobDetail; primaryPreview: string | null; busy: boolean; mode: 'start' | 'restore'; onCancel: () => void; onConfirm: () => void }) {
  const { t, i18n } = useTranslation()
  const snapshot = job.snapshot
  if (!snapshot) return null
  const primary = snapshot.images.find((image) => image.primary) ?? null
  const detailCount = snapshot.images.filter((image) => image.role === 'detail').length
  return <Modal title={t(mode === 'restore' ? 'm5.restoreConfirmTitle' : 'm5.startConfirmTitle')} onClose={onCancel} footer={<><ActionButton className="button button-secondary" type="button" disabled={busy} onClick={onCancel}>{t('common.cancel')}</ActionButton><ActionButton className="button button-primary" type="button" disabled={busy} onClick={onConfirm}><Play size={15} />{t(mode === 'restore' ? 'm5.restoreConfirmAction' : 'm5.startConfirmAction')}</ActionButton></>}><div className="start-fill-confirmation">{primaryPreview ? <PostPreviewCarousel platform="xianyu" title="" body={snapshot.description} images={[primaryPreview]} /> : <div className="start-fill-cover-empty"><Image size={24} /><span>{primary ? t('m5.previewUnavailable') : t('m5.primaryCoverMissing')}</span></div>}<dl><div><dt>{t('m5.snapshotTitle')}</dt><dd>{snapshot.title}</dd></div><div><dt>{t('m5.snapshotPrice')}</dt><dd>¥ {snapshot.price.toFixed(2)}</dd></div><div><dt>{t('m5.snapshotImages')}</dt><dd>{snapshot.images.length}</dd></div><div><dt>{t('m5.primaryCover')}</dt><dd>{primary ? t('m5.configured') : t('m5.notConfigured')}</dd></div><div><dt>{t('m5.detailImages')}</dt><dd>{detailCount}</dd></div><div><dt>{t('m5.productUpdatedAt')}</dt><dd>{formatDate(snapshot.sourceProductUpdatedAt, i18n.language)}</dd></div></dl><p>{t(mode === 'restore' ? 'm5.restoreConfirmBoundary' : 'm5.startConfirmBoundary')}</p></div></Modal>
}

function QueueMetrics({ jobs }: { jobs: PublishJobDetail[] }) {
  const { t } = useTranslation()
  const counts = {
    queued: jobs.filter((job) => job.workflowStatus === 'queued').length,
    active: jobs.filter((job) => ['waiting_for_browser', 'browser_ready', 'filling', 'filled'].includes(job.workflowStatus)).length,
    attention: jobs.filter((job) => ['login_required', 'awaiting_manual_review', 'security_verification_required', 'awaiting_manual_publish'].includes(job.workflowStatus)).length,
    confirmed: jobs.filter((job) => job.workflowStatus === 'published_confirmed').length,
    failed: jobs.filter((job) => ['preflight_failed', 'browser_closed', 'network_error', 'failed'].includes(job.workflowStatus)).length,
  }
  return <div className="publish-queue-metrics">{Object.entries(counts).map(([key, value]) => <div key={key}><strong>{value}</strong><span>{t(`m5.queueMetrics.${key}`)}</span></div>)}</div>
}

function InspectionPanel({ inspection }: { inspection: PageInspection }) {
  const { t } = useTranslation()
  const fields: Array<[string, FieldDetection]> = [[t('m5.fieldTitle'), inspection.titleField], [t('m5.fieldDescription'), inspection.descriptionField], [t('m5.fieldPrice'), inspection.priceField], [t('m5.fieldImages'), inspection.imageUpload], [t('m5.fieldSubmit'), inspection.finalSubmit]]
  return <div className="inspection-panel"><div className="inspection-page"><span>{t('m5.currentUrl')}</span><code>{inspection.url}</code></div><div className="inspection-fields">{fields.map(([label, field], index) => { const manual = index === 0 && inspection.pageState === 'publish_form' && !field.detected; return <div key={label}><span className={field.detected ? 'detected' : manual ? 'manual' : 'missing'}>{field.detected ? <Check size={14} /> : <X size={14} />}</span><strong>{label}</strong><small>{field.detected ? t('m5.detected') : manual ? t('m5.manual') : t('m5.notDetected')}</small>{field.selectorType ? <em>{t('m5.selector', { value: field.selectorType })}</em> : manual ? <em>{t('m5.titleNotProvided')}</em> : null}</div> })}</div></div>
}

function QueueSection({ jobs, busy, selectedJobId, onSelect, onStart, onRetry, onRefresh, onCancel, onViewProduct }: { jobs: PublishJobDetail[]; busy: BusyAction | null; selectedJobId: string | null; onSelect: (id: string) => void; onStart: (id: string) => Promise<void>; onRetry: (id: string) => Promise<void>; onRefresh: (id: string) => Promise<void>; onCancel: (id: string) => Promise<void>; onViewProduct: (id: string) => void }) {
  const { t } = useTranslation()
  if (jobs.length === 0) return <EmptyState icon={MonitorUp} title={t('publish.queueEmpty')} body={t('m5.singleProductHint')} />
  return <div className="assisted-queue" role="table"><div className="assisted-queue-row assisted-queue-header" role="row"><span>{t('products.titleField')}</span><span>{t('products.sku')}</span><span>{t('m5.images')}</span><span>{t('m5.workflow')}</span><span>{t('m4.publish.source')}</span><span /></div>{jobs.map((job) => { const canStart = !['filling', 'awaiting_manual_review', 'awaiting_manual_publish', 'awaiting_user_confirmation', 'security_verification_required', 'published_confirmed', 'cancelled'].includes(job.workflowStatus); const canRetry = ['failed', 'browser_closed', 'network_error', 'login_required', 'preflight_failed'].includes(job.workflowStatus); return <div className={`assisted-queue-row ${selectedJobId === job.jobId ? 'selected' : ''}`} role="row" key={job.jobId} onClick={() => onSelect(job.jobId)}><strong>{job.title}</strong><code>{job.sku}</code><span className="image-count"><Image size={13} />{job.imageCount}</span><span className={`workflow-status workflow-${job.workflowStatus}`}>{t(`m5.workflowStates.${job.workflowStatus}`)}</span><span>{t(job.sourceType === 'daily_plan' ? 'm4.publish.sourceDaily' : 'm4.publish.sourceManual')}</span><div className="publish-row-actions">{canRetry ? <ActionButton className="button button-secondary" type="button" disabled={busy !== null} onClick={(event) => { event.stopPropagation(); void onRetry(job.jobId) }}>{busy === `retry:${job.jobId}` ? <LoaderCircle className="spin" size={14} /> : <RefreshCw size={14} />}{t('m5.retryFill')}</ActionButton> : canStart ? <ActionButton className="button button-primary" type="button" disabled={busy !== null || job.productChangedAfterSnapshot} onClick={(event) => { event.stopPropagation(); void onStart(job.jobId) }}>{busy === `start:${job.jobId}` ? <LoaderCircle className="spin" size={14} /> : <Play size={14} />}{t('m5.startFill')}</ActionButton> : null}{job.productChangedAfterSnapshot ? <ActionButton className="icon-button" type="button" disabled={busy !== null} onClick={(event) => { event.stopPropagation(); void onRefresh(job.jobId) }} title={t('m5.refreshSnapshot')}>{busy === `refresh:${job.jobId}` ? <LoaderCircle className="spin" size={14} /> : <RefreshCw size={14} />}</ActionButton> : null}{!['published_confirmed', 'cancelled'].includes(job.workflowStatus) ? <ActionButton className="icon-button" type="button" disabled={busy !== null} onClick={(event) => { event.stopPropagation(); void onCancel(job.jobId) }} title={t('m5.cancelJob')}><X size={15} /></ActionButton> : null}<ActionButton className="icon-button" type="button" onClick={(event) => { event.stopPropagation(); onViewProduct(job.productId) }} title={t('m4.viewProduct')}><ExternalLink size={15} /></ActionButton></div></div> })}</div>
}

function JobDetail({ job, result, busy, onRevalidate, onRestore, onReview, onDetect, onConfirm }: { job: PublishJobDetail; result: AssistedPublishResult | null; busy: BusyAction | null; onRevalidate: (id: string) => Promise<void>; onRestore: (id: string) => Promise<void>; onReview: (id: string) => Promise<void>; onDetect: (id: string) => Promise<void>; onConfirm: (id: string, outcome: 'published' | 'failed', publishedUrl: string | null) => Promise<void> }) {
  const { t, i18n } = useTranslation()
  const [publishedUrl, setPublishedUrl] = useState('')
  const snapshot = job.snapshot
  return <div className="publish-job-detail"><div className="section-heading"><div><h2>{t('m5.jobDetail')}</h2><p>{job.productChangedAfterSnapshot ? t('m5.productChanged') : t('m5.snapshotStable')}</p></div><span className={`workflow-status workflow-${job.workflowStatus}`}>{t(`m5.workflowStates.${job.workflowStatus}`)}</span></div>{snapshot ? <dl><div><dt>{t('m5.snapshotTitle')}</dt><dd>{snapshot.title}</dd></div><div><dt>{t('m5.snapshotPrice')}</dt><dd>¥ {snapshot.price.toFixed(2)}</dd></div><div><dt>{t('m5.snapshotDescription')}</dt><dd>{snapshot.description}</dd></div><div><dt>{t('m5.snapshotImages')}</dt><dd>{snapshot.images.length}</dd></div></dl> : <p className="browser-guidance">{t('m5.snapshotPending')}</p>}{result ? <ValidationPanel result={result} /> : null}{['failed', 'awaiting_manual_review'].includes(job.workflowStatus) ? <div className="review-actions"><p>{t(job.workflowStatus === 'awaiting_manual_review' ? 'm5.reviewPrompt' : 'm5.revalidationPrompt')}</p><div><ActionButton className="button button-secondary" type="button" disabled={busy !== null} onClick={() => void onRevalidate(job.jobId)}>{busy === `revalidate:${job.jobId}` ? <LoaderCircle className="spin" size={14} /> : <RefreshCw size={14} />}{t('m5.revalidatePage')}</ActionButton>{job.workflowStatus === 'awaiting_manual_review' ? <><ActionButton className="button button-secondary" type="button" disabled={busy !== null} onClick={() => void onRestore(job.jobId)}>{busy === `restore:${job.jobId}` ? <LoaderCircle className="spin" size={14} /> : <RefreshCw size={14} />}{t('m5.restoreDraft')}</ActionButton><ActionButton className="button button-primary" type="button" disabled={busy !== null} onClick={() => void onReview(job.jobId)}>{busy === `review:${job.jobId}` ? <LoaderCircle className="spin" size={14} /> : <Check size={14} />}{t('m5.reviewComplete')}</ActionButton></> : null}</div></div> : null}{job.workflowStatus === 'awaiting_manual_publish' || job.workflowStatus === 'security_verification_required' ? <div className="review-actions"><p>{t(job.workflowStatus === 'security_verification_required' ? 'm5.securityContinuePrompt' : 'm5.manualPublishPrompt')}</p><ActionButton className="button button-primary" type="button" disabled={busy !== null} onClick={() => void onDetect(job.jobId)}>{busy === `detect:${job.jobId}` ? <LoaderCircle className="spin" size={14} /> : <FileSearch size={14} />}{t(job.workflowStatus === 'security_verification_required' ? 'm5.continueResultDetection' : 'm5.detectPublishResult')}</ActionButton></div> : null}{job.workflowStatus === 'awaiting_user_confirmation' ? <div className="review-actions"><p>{t('m5.ambiguousResultPrompt')}</p><input value={publishedUrl} onChange={(event) => setPublishedUrl(event.target.value)} placeholder={t('m5.publishedUrlPlaceholder')} /><div><ActionButton className="button button-primary" type="button" disabled={busy !== null} onClick={() => void onConfirm(job.jobId, 'published', publishedUrl.trim() || null)}>{busy === `confirm:${job.jobId}` ? <LoaderCircle className="spin" size={14} /> : <Check size={14} />}{t('m5.confirmPublished')}</ActionButton><ActionButton className="button button-secondary" type="button" disabled={busy !== null} onClick={() => void onConfirm(job.jobId, 'failed', null)}><X size={14} />{t('m5.confirmFailed')}</ActionButton></div></div> : null}{job.workflowStatus === 'published_confirmed' ? <div className="published-result"><Check size={18} /><div><strong>{t('m5.publishedConfirmed')}</strong><p>{t('m5.confirmationSource', { value: t(`m5.confirmationSources.${job.confirmationSource ?? 'user_confirmed'}`) })}</p>{job.publishedAt ? <small>{formatDate(job.publishedAt, i18n.language)}</small> : null}{job.publishedUrl ? <ActionButton className="button button-secondary" type="button" onClick={() => void openUrl(job.publishedUrl!)}><ExternalLink size={14} />{t('m5.openPublishedItem')}</ActionButton> : null}</div></div> : null}{job.lastErrorCode ? <div className="browser-stop-message"><ShieldAlert size={17} /><span>{t(`m5.errorsByCode.${job.lastErrorCode}`, { defaultValue: job.lastErrorMessage ?? job.lastErrorCode })}</span></div> : null}</div>
}

function ValidationPanel({ result }: { result: AssistedPublishResult }) {
  const { t } = useTranslation()
  const validation = result.validation
  if (!validation) return <div className="publish-preflight"><strong>{t(`m5.preflight.${result.preflight.status}`)}</strong>{result.preflight.issues.length ? <ul>{result.preflight.issues.map((issue) => <li key={issue}>{t(`m5.preflightIssues.${issue}`)}</li>)}</ul> : null}</div>
  const checks: Array<[string, 'passed' | 'failed' | 'manual', string | null]> = [
    [t('m5.fieldTitle'), validation.titleSupported ? validation.titleMatches ? 'passed' : 'failed' : 'manual', null],
    [t('m5.fieldDescription'), validation.descriptionMatches ? 'passed' : 'failed', null],
    [t('m5.fieldPrice'), validation.priceMatches ? 'passed' : 'failed', null],
    [t('m5.fieldImages'), validation.imagePreviewDetected ? 'passed' : 'failed', String(validation.imagePreviewCount)],
    [t('m5.fieldSubmit'), validation.finalSubmitDetected ? 'passed' : 'failed', null],
  ]
  return <div className="draft-validation"><div className="validation-heading"><strong>{t('m5.draftValidation')}</strong><span>{t('m5.noSubmitPerformed')}</span></div><div>{checks.map(([label, status, detail]) => <span key={label} className={status}>{status === 'passed' ? <Check size={14} /> : <X size={14} />}<strong>{label}</strong>{status === 'manual' ? <small>{t('m5.manual')}</small> : detail ? <small>{detail}</small> : null}</span>)}</div><p>{t('m5.manualFields', { value: validation.manualFields.map((field) => t(`m5.manualFieldNames.${field}`)).join('、') })}</p></div>
}

function StatusMetric({ label, value, active = false }: { label: string; value: string; active?: boolean }) { return <div className={active ? 'active' : ''}><small>{label}</small><strong>{value}</strong></div> }

export function PublishPage({ onViewProduct, onViewSocial, socialPostId = null }: {
  onViewProduct: (id: string) => void; onViewSocial?: (id: string) => void; socialPostId?: string | null
}) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<'xianyu' | 'xiaohongshu'>(socialPostId ? 'xiaohongshu' : 'xianyu')
  const [capabilities, setCapabilities] = useState<PlatformCapability[]>([])
  useEffect(() => {
    let active = true
    const load = api.publishingCapabilities ? api.publishingCapabilities() : Promise.resolve([])
    void load.then(value => { if (active) setCapabilities(value) }).catch(() => { if (active) setCapabilities([]) })
    return () => { active = false }
  }, [])
  const activeCapability = capabilities.find(value => value.platform === tab)
  return <div className="page unified-publish-center">
    <PageHeader title={t('publish.title')} subtitle={t('c2.subtitle')} />
    <div className="ai-mode-tabs" role="tablist">{(['xianyu', 'xiaohongshu'] as const).map(platform => <ActionButton type="button" key={platform} role="tab" aria-selected={tab === platform} className={tab === platform ? 'active' : ''} onClick={() => setTab(platform)}>{t('researchWorkspace.platforms.' + platform)}</ActionButton>)}</div>
    {activeCapability ? <PlatformCapabilityBanner capability={activeCapability} /> : null}
    {tab === 'xianyu' ? <XianyuPublishWorkbench onViewProduct={onViewProduct} /> : <SocialPublishWorkspace focusedId={socialPostId} onView={onViewSocial} />}
  </div>
}

export function PlatformCapabilityBanner({ capability }: { capability: PlatformCapability }) {
  const title = capability.platform === 'xianyu' ? '闲鱼发布能力' : '小红书发布能力'
  return <section className="publish-capability-banner" aria-label={title}>
    <div><strong>{title}</strong><p>{capability.reason}</p></div>
    <dl><div><dt>账号</dt><dd>{capability.connected ? uiLabel("已连接") : uiLabel("未连接")}</dd></div><div><dt>授权</dt><dd>{capability.authorized ? '已授权' : '未授权'}</dd></div><div><dt>自动发布</dt><dd>{capability.automaticPublish ? '已获批' : '不可用'}</dd></div><div><dt>当前模式</dt><dd>{capability.executionMode === 'approved_api' ? '获批 API' : '人工确认'}</dd></div></dl>
  </section>
}
