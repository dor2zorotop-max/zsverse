import { ActionButton } from '../components/GlassControls'
import {label as uiLabel} from '../web/siteLocale'
import { ExternalLink, LoaderCircle, Search } from 'lucide-react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PageHeader } from '../components/PageHeader'
import { Modal } from '../components/Modal'
import { UserFacingError } from '../components/UserFacingError'
import { ResearchDraftEditor } from '../features/research/ResearchDraftEditor'
import { safeSourceUrl } from '../features/research/sourceUrl'
import { api } from '../services/ipc'
import type { AcquisitionDraftKind, GenerateResearchContentInput, ImageStudioSeed, Product, ProviderChannel, ResearchContentPreview, ResearchContentRecord, ResearchExecutionPreview, ResearchRequest, ResearchResult, ResearchSession, ResearchTimeWindow, SaveResearchContentInput, TargetPlatform } from '../types'

const initialForm = { topic: '', customer: '', region: '', purpose: '', platform: 'xiaohongshu' as TargetPlatform, timeWindow: 'last_7_days' as ResearchTimeWindow, maxQueries: 3 }
const windows: ResearchTimeWindow[] = ['last_24_hours', 'last_3_days', 'last_7_days', 'last_15_days', 'last_30_days']
const kinds: AcquisitionDraftKind[] = ['xiaohongshu', 'xianyu']

export function ResearchPage({ onGenerateImage, onViewProduct, onConfigure, onBack, onAddedToToday }: {
  onGenerateImage: (seed: ImageStudioSeed) => void
  onViewProduct: (id: string) => void
  onBack?: () => void
  onAddedToToday?: () => void
  onConfigure: () => void
}) {
  const { t, i18n } = useTranslation()
  const [form, setForm] = useState(initialForm)
  const [sessions, setSessions] = useState<ResearchSession[]>([])
  const [session, setSession] = useState<ResearchSession | null>(null)
  const [request, setRequest] = useState<ResearchRequest | null>(null)
  const [channels, setChannels] = useState<ProviderChannel[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [productId, setProductId] = useState('')
  const [results, setResults] = useState<ResearchResult[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [records, setRecords] = useState<ResearchContentRecord[]>([])
  const [recordId, setRecordId] = useState('')
  const [preview, setPreview] = useState<ResearchExecutionPreview | null>(null)
  const [textPreview, setTextPreview] = useState<{ input: GenerateResearchContentInput; preview: ResearchContentPreview } | null>(null)
  const [cost, setCost] = useState(false)
  const [unverified, setUnverified] = useState(false)
  const [busy, setBusy] = useState(false)
  const locked = useRef(false)
  const [error, setError] = useState<unknown>(null)
  const [notice, setNotice] = useState('')

  const report = useCallback((reason: unknown) => {
    setError(reason)
  }, [])
  const run = async <T,>(action: () => Promise<T>): Promise<T | null> => {
    if (locked.current) return null
    locked.current = true; setBusy(true); setError(''); setNotice('')
    try { return await action() } catch (reason) { report(reason); return null }
    finally { locked.current = false; setBusy(false) }
  }

  useEffect(() => {
    let active = true
    void Promise.all([api.listResearchSessions(), api.listProviderChannels(), api.listProducts()])
      .then(([nextSessions, nextChannels, nextProducts]) => { if (active) { setSessions(nextSessions); setChannels(nextChannels); setProducts(nextProducts) } })
      .catch(reason => { if (active) report(reason) })
    return () => { active = false }
  }, [report])

  const remember = (next: ResearchSession) => { setSession(next); setSessions(values => [next, ...values.filter(x => x.id !== next.id)]) }
  const openSession = (id: string) => run(async () => {
    setPreview(null); setTextPreview(null); setResults([]); setRecords([]); setSession(null); setRequest(null); setSelected([]); setRecordId('')
    const [next, nextRequest, nextResults, nextRecords] = await Promise.all([api.getResearchSession(id), api.getResearchRequest(id), api.getResearchResults(id), api.listResearchContent(id)])
    remember(next); setRequest(nextRequest); setResults(nextResults); setSelected(nextResults.slice(0, 20).map(x => x.id)); setRecords(nextRecords); setRecordId(nextRecords[0]?.id ?? '')
  })
  const createSession = () => run(async () => {
    const nextRequest: ResearchRequest = {
      topic: form.topic.trim(), targetPlatform: form.platform, timeWindow: form.timeWindow,
      language: i18n.resolvedLanguage ?? 'zh-CN', region: form.region.trim(), maxQueries: form.maxQueries,
      userIntent: [form.customer.trim() && `${t('researchWorkspace.customer')}: ${form.customer.trim()}`, form.purpose.trim() && `${t('researchWorkspace.purpose')}: ${form.purpose.trim()}`].filter(Boolean).join('; ') || null,
    }
    const next = await api.createResearchSession({ request: nextRequest, providerChannelId: null })
    remember(next); setRequest(nextRequest); setResults([]); setSelected([]); setRecords([]); setRecordId(''); setPreview(null); setTextPreview(null)
  })
  const requestExecution = () => run(async () => {
    if (!session) return
    const next = await api.previewResearchExecution(session.id)
    setCost(false); setUnverified(false); setPreview(next)
  })
  const execute = () => run(async () => {
    if (!session || !preview || !cost) return
    setPreview(null)
    try {
      const output = await api.executeResearch({ sessionId: session.id, confirmedCost: cost, confirmedUnverified: unverified })
      remember(output.session); setResults(output.results); setSelected(output.results.slice(0, 20).map(x => x.id))
    } catch (reason) {
      const next = await api.getResearchSession(session.id).catch(() => null)
      if (next) remember(next)
      throw reason
    }
  })
  const requestContent = (kind: AcquisitionDraftKind) => run(async () => {
    if (!session) return
    const input: GenerateResearchContentInput = { sessionId: session.id, resultIds: selected, contentKind: kind, confirmedCost: false, sourceProductId: productId || null, expectedChannelId: null, expectedModel: null }
    const next = await api.previewResearchContent(input)
    setCost(false); setTextPreview({ input, preview: next })
  })
  const generate = () => run(async () => {
    if (!textPreview || !cost) return
    const { input, preview: next } = textPreview
    setTextPreview(null)
    const record = await api.generateResearchContent({ ...input, confirmedCost: true, expectedChannelId: next.channelId, expectedModel: next.model })
    setRecords(values => [record, ...values]); setRecordId(record.id)
  })
  const save = (input: SaveResearchContentInput) => run(async () => {
    const saved = await api.saveResearchContent(input)
    setRecords(values => values.map(x => x.id === saved.id ? saved : x)); setNotice(t('researchWorkspace.saved'))
    return saved
  })
  const record = records.find(x => x.id === recordId)
  const currentChannel = channels.find(x => x.id === session?.providerChannelId)
  const needsUnverified = currentChannel?.capabilities.researchCapabilityStatus !== 'verified'
  const selectedProduct = products.find(x => x.id === productId)

  return <div className="page research-workspace">
    {onBack ? <ActionButton className="button button-secondary" onClick={onBack}>{t('c1.back')}</ActionButton> : null}
    <PageHeader title={t('researchWorkspace.title')} subtitle={t('researchWorkspace.subtitle')} />
    <div className="research-toolbar"><label>{t('researchWorkspace.history')}<select disabled={busy} value={session?.id ?? ''} onChange={e => { if (e.target.value) void openSession(e.target.value) }}><option value="">{t('researchWorkspace.chooseSession')}</option>{sessions.map(item => <option key={item.id} value={item.id}>{item.topic} · {t(`researchWorkspace.status.${item.status}`)} · {item.createdAt}</option>)}</select></label><ActionButton className="button button-secondary" type="button" onClick={onConfigure}>{t('researchWorkspace.channels')}</ActionButton></div>
    {error ? <UserFacingError error={error} /> : null}
    {notice ? <p role="status">{notice}</p> : null}
    {busy ? <p role="status"><LoaderCircle className="spin" size={15} /> {t('common.loading')}</p> : null}
    <section className="research-layout">
      <div className="ai-panel ai-form-panel">
        <div className="ai-panel-heading"><div><h2>{t('researchWorkspace.formTitle')}</h2><p>{t('researchWorkspace.formHint')}</p></div><Search size={19} /></div>
        <form onSubmit={e => { e.preventDefault(); void createSession() }}><fieldset disabled={busy} className="research-editor-fields"><div className="form-grid research-form">
          <label className="field-wide">{t('researchWorkspace.topic')}<input required maxLength={500} value={form.topic} onChange={e => setForm({ ...form, topic: e.target.value })} placeholder={t('researchWorkspace.topicPlaceholder')} /></label>
          <label>{t('researchWorkspace.customer')}<input maxLength={180} value={form.customer} onChange={e => setForm({ ...form, customer: e.target.value })} /></label>
          <label>{t('researchWorkspace.region')}<input required maxLength={80} value={form.region} onChange={e => setForm({ ...form, region: e.target.value })} /></label>
          <label>{t('researchWorkspace.platform')}<select value={form.platform} onChange={e => setForm({ ...form, platform: e.target.value as TargetPlatform })}>{(['xiaohongshu', 'xianyu'] as const).map(value => <option key={value} value={value}>{t(`researchWorkspace.platforms.${value}`)}</option>)}</select></label>
          <label>{t('researchWorkspace.timeWindow')}<select value={form.timeWindow} onChange={e => setForm({ ...form, timeWindow: e.target.value as ResearchTimeWindow })}>{windows.map(value => <option key={value} value={value}>{t(`researchWorkspace.windows.${value}`)}</option>)}</select></label>
          <label className="field-wide">{t('researchWorkspace.purpose')}<textarea maxLength={250} value={form.purpose} onChange={e => setForm({ ...form, purpose: e.target.value })} rows={3} /></label>
          <label>{t('researchWorkspace.queryCount')}<input type="number" min={1} max={5} value={form.maxQueries} onChange={e => setForm({ ...form, maxQueries: Math.max(1, Math.min(5, Number(e.target.value) || 1)) })} /></label>
        </div><ActionButton className="button button-primary" type="submit" disabled={!form.topic.trim() || !form.region.trim()}>{t('researchWorkspace.create')}</ActionButton></fieldset></form>
        <p className="field-hint">{t('research.privacy')}</p>
      </div>
      <div>
        <section className="ai-panel research-results"><div className="ai-panel-heading"><div><h2>{t('researchWorkspace.results')}</h2><p>{session ? `${session.topic} · ${t(`researchWorkspace.status.${session.status}`)}` : t('researchWorkspace.noSession')}</p></div></div>
          {request ? <p className="field-hint">{request.region} · {t(`researchWorkspace.platforms.${request.targetPlatform}`)} · {t(`researchWorkspace.windows.${request.timeWindow}`)}<br />{request.userIntent}</p> : null}
          {session?.status === 'draft' ? <ActionButton className="button button-primary" type="button" disabled={busy} onClick={() => void requestExecution()}>{t('researchWorkspace.preview')}</ActionButton> : null}
          {session?.status === 'running' ? <p>{t('researchWorkspace.running')} <ActionButton className="button button-secondary" type="button" disabled={busy} onClick={() => void openSession(session.id)}>{t('researchWorkspace.refresh')}</ActionButton></p> : null}
          {session?.status === 'failed' ? <div role="alert" className="route-failure"><strong>{t('researchWorkspace.failed')}</strong><p>{t(`research.errors.${session.errorCode}`, { defaultValue: t('errors.unknown') })}</p><details><summary>{uiLabel("技术详情")}</summary><code>{session.errorCode}</code></details></div> : null}
          {!results.length ? <p className="no-results">{session?.status === 'completed' ? t('researchWorkspace.noResults') : t('researchWorkspace.empty')}</p> : <div className="research-result-list">{results.map(result => <article key={result.id}>
            <label className="checkbox-line"><input type="checkbox" disabled={busy || (!selected.includes(result.id) && selected.length >= 20)} checked={selected.includes(result.id)} onChange={e => setSelected(values => e.target.checked ? [...values, result.id] : values.filter(id => id !== result.id))} />{result.query}</label>
            <h3>{result.title}</h3><p>{result.snippet ?? t('researchWorkspace.noSummary')}</p>
            <dl className="research-evidence"><div><dt>{t('researchWorkspace.topicLabel')}</dt><dd>{session?.topic}</dd></div><div><dt>{t('researchWorkspace.published')}</dt><dd>{result.publishedAt ?? t('researchWorkspace.unknownDate')}</dd></div><div><dt>{t('researchWorkspace.retrieved')}</dt><dd>{result.retrievedAt}</dd></div><div><dt>{t('researchWorkspace.heat')}</dt><dd>{t('researchWorkspace.noHeat')}</dd></div><div><dt>{t('researchWorkspace.relevance')}</dt><dd>{result.relevance === null ? '—' : `${Math.round(result.relevance * 100)}%`}</dd></div><div><dt>{t('researchWorkspace.businessFit')}</dt><dd>{selectedProduct ? `${selectedProduct.category} · ${selectedProduct.title}` : request?.userIntent || session?.topic} · {t('researchWorkspace.fitHint')}</dd></div></dl>
            <div className="result-source"><span>{result.sourceDomain}</span><span>{t(`researchWorkspace.sourceTypes.${result.sourceType}`)}</span>{safeSourceUrl(result.canonicalUrl) ? <a href={result.canonicalUrl} onClick={e => { e.preventDefault(); void openUrl(result.canonicalUrl).catch(report) }}><ExternalLink size={13} />{result.canonicalUrl}</a> : <span>{t('researchWorkspace.invalidSource')}</span>}</div>
          </article>)}</div>}
        </section>
        {session?.status === 'completed' && results.length > 0 ? <section className="section-block"><div className="section-heading"><div><h2>{t('researchWorkspace.contentTitle')}</h2><p>{t('researchWorkspace.contentHint')}</p></div></div>
          <label className="field-label research-product">{t('researchWorkspace.sourceProduct')}<select disabled={busy} value={productId} onChange={e => setProductId(e.target.value)}><option value="">{t('researchWorkspace.noProduct')}</option>{products.map(product => <option key={product.id} value={product.id}>{product.sku} · {product.title}</option>)}</select></label>
          <ActionButton className="button button-secondary" disabled={busy || !selected.length} onClick={() => void run(async () => { if (!request) return; await api.addAcquisitionCandidate({ platform: request.targetPlatform, topic: record?.draft.title ?? session.topic, contentGoal: request.userIntent, researchSessionId: session.id, resultIds: selected }); setNotice(t('c1.added')); onAddedToToday?.() })}>{t('c1.addToday')}</ActionButton>
          <p className="field-hint">{t('researchWorkspace.selection', { count: selected.length })}</p><div className="inline-actions">{kinds.map(kind => <ActionButton key={kind} className="button button-primary" type="button" disabled={busy || !selected.length} onClick={() => void requestContent(kind)}>{t(`researchWorkspace.kinds.${kind}`)}</ActionButton>)}</div><details><summary>{t('c1.secondaryCopy')}</summary><ActionButton className="button button-secondary" disabled={busy || !selected.length} onClick={() => void requestContent('private_circle')}>{t('researchWorkspace.kinds.private_circle')}</ActionButton></details>
        </section> : null}
        {records.length ? <section className="section-block"><label className="field-label">{t('researchWorkspace.savedIdeas')}<select disabled={busy} value={recordId} onChange={e => setRecordId(e.target.value)}>{records.map(item => <option key={item.id} value={item.id}>{t(`researchWorkspace.kinds.${item.draft.kind}`)} · {item.draft.title}</option>)}</select></label>{record ? <ResearchDraftEditor key={`${record.id}:${record.updatedAt}`} record={record} busy={busy} onSave={save} onGenerateImage={onGenerateImage} onViewProduct={onViewProduct} onCopy={text => void run(async () => { await navigator.clipboard.writeText(text); setNotice(t('researchWorkspace.copied')) })} /> : null}</section> : null}
      </div>
    </section>
    {preview ? <Modal title={t('researchWorkspace.preview')} onClose={() => setPreview(null)} footer={<ActionButton className="button button-primary" disabled={busy || !cost || (needsUnverified && !unverified)} onClick={() => void execute()}>{t('researchWorkspace.execute')}</ActionButton>}>
      <p>{preview.provider} · {preview.model} · {t('researchWorkspace.queries', { count: preview.queryCount })}</p><p>{t('researchWorkspace.costConfirm')}</p>
      {preview.recentSessionId ? <ActionButton className="button button-secondary" type="button" onClick={() => void openSession(preview.recentSessionId!)}>{t('researchWorkspace.reuse')}</ActionButton> : null}
      <label className="checkbox-line"><input type="checkbox" checked={cost} onChange={e => setCost(e.target.checked)} />{t('researchWorkspace.confirmCost')}</label>
      {needsUnverified ? <label className="checkbox-line"><input type="checkbox" checked={unverified} onChange={e => setUnverified(e.target.checked)} />{t('researchWorkspace.confirmUnverified')}</label> : null}
    </Modal> : null}
    {textPreview ? <Modal title={t('researchWorkspace.textPreview')} onClose={() => setTextPreview(null)} footer={<ActionButton className="button button-primary" disabled={busy || !cost} onClick={() => void generate()}>{t('researchWorkspace.confirmGenerate')}</ActionButton>}>
      <p>{textPreview.preview.provider} · {textPreview.preview.model}</p><p>{t(`researchWorkspace.kinds.${textPreview.input.contentKind}`)} · {t('researchWorkspace.selection', { count: textPreview.preview.sourceCount })}</p><p>{t('researchWorkspace.contentCostConfirm')}</p><label className="checkbox-line"><input type="checkbox" checked={cost} onChange={e => setCost(e.target.checked)} />{t('researchWorkspace.confirmCost')}</label>
    </Modal> : null}
  </div>
}

