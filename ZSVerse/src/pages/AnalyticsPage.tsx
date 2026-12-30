import { ActionButton } from '../components/GlassControls'
import { UnifiedAnalytics } from '../features/performance/UnifiedAnalytics'
import type { FeedbackPreview } from '../types'
import { BarChart3, Download, RefreshCw, Rows3 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/PageHeader'
import { useToast } from '../components/ToastContext'
import { MetricSnapshotModal } from '../features/performance/MetricSnapshotModal'
import { PerformanceAggregates } from '../features/performance/PerformanceAggregates'
import { PerformanceProducts } from '../features/performance/PerformanceProducts'
import { PerformanceRecommendations } from '../features/performance/PerformanceRecommendations'
import { QuickMetricUpdate } from '../features/performance/QuickMetricUpdate'
import { api, asAppError } from '../services/ipc'
import type { AnalyticsWindow, CreateMetricSnapshotInput, PerformanceDashboard, PublishedProductPerformance, ScoreGoal } from '../types'

type Tab = 'overview' | 'products' | 'services' | 'recommendations'

export function XianyuAnalytics() {
  const { t } = useTranslation()
  const { notify } = useToast()
  const [dashboard, setDashboard] = useState<PerformanceDashboard | null>(null)
  const [window, setWindow] = useState<AnalyticsWindow>('days14')
  const [goal, setGoal] = useState<ScoreGoal>('balanced')
  const [tab, setTab] = useState<Tab>('overview')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<PublishedProductPerformance | null>(null)
  const [quickUpdate, setQuickUpdate] = useState(false)
  const [busy, setBusy] = useState<string | null>('load')

  const report = useCallback((error: unknown) => {
    const parsed = asAppError(error)
    notify(`${t(parsed.messageKey)}${parsed.detail ? ` ${parsed.detail}` : ''}`, 'error')
  }, [notify, t])

  const load = useCallback(async () => {
    setBusy((current) => current ?? 'load')
    try {
      setDashboard(await api.getPerformanceDashboard(window, goal))
    } catch (error) {
      report(error)
    } finally {
      setBusy(null)
    }
  }, [goal, report, window])

  useEffect(() => { void load() }, [load])

  const toggle = (id: string) => setSelected((current) => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id)
    else if (next.size < 10) next.add(id)
    return next
  })

  const saveSnapshot = async (input: CreateMetricSnapshotInput) => {
    setBusy('save')
    try {
      const snapshot = await api.createMetricSnapshot(input)
      notify(snapshot.anomalyFields.length ? t('m6.anomaly', { fields: snapshot.anomalyFields.join(', ') }) : t('m6.snapshotSaved'), snapshot.anomalyFields.length ? 'info' : 'success')
      setEditing(null)
      await load()
    } catch (error) { report(error) } finally { setBusy(null) }
  }

  const saveQuick = async (inputs: CreateMetricSnapshotInput[]) => {
    setBusy('quick')
    try {
      for (const input of inputs) await api.createMetricSnapshot(input)
      notify(t('m6.snapshotSaved'), 'success')
      setQuickUpdate(false)
      await load()
    } catch (error) { report(error) } finally { setBusy(null) }
  }

  const sync = async () => {
    setBusy('sync')
    try {
      const browser = await api.browserStatus()
      if (!browser.connected) {
        if (browser.processRunning || browser.canReconnect) await api.reconnectXianyuBrowser()
        else await api.launchXianyuBrowser()
      }
      const results = await api.syncXianyuMetrics([...selected])
      const successes = results.filter((item) => item.status === 'success').length
      const failed = results.length - successes
      notify(t('m6.syncSuccess', { success: successes, failed }), failed ? 'info' : 'success')
      const firstFailure = results.find((item) => item.errorMessageKey)
      if (firstFailure?.errorMessageKey) notify(t(firstFailure.errorMessageKey), 'error')
      await load()
    } catch (error) { report(error) } finally { setBusy(null) }
  }

  const exportCsv = async () => {
    setBusy('export')
    try {
      const result = await api.exportPerformanceCsv()
      notify(t('m6.exported', { count: result.rowCount, path: result.path }), 'success')
    } catch (error) { report(error) } finally { setBusy(null) }
  }

  const apply = async (id: string) => {
    setBusy(`apply:${id}`)
    try {
      await api.applyPerformanceRecommendation({ recommendationId: id, confirmed: true })
      notify(t('m6.applied'), 'success')
      await load()
    } catch (error) { report(error) } finally { setBusy(null) }
  }

  const dismiss = async (id: string) => {
    setBusy(`dismiss:${id}`)
    try {
      await api.dismissPerformanceRecommendation(id)
      notify(t('m6.dismissed'), 'info')
      await load()
    } catch (error) { report(error) } finally { setBusy(null) }
  }

  const products = dashboard?.products ?? []
  return <div className="page performance-page">
    <PageHeader title={t('m6.title')} subtitle={t('m6.subtitle')} actions={<div className="performance-header-actions"><ActionButton className="button button-secondary" type="button" disabled={!products.length || busy !== null} onClick={() => setQuickUpdate(true)}><Rows3 size={16} />{t('m6.quickUpdate')}</ActionButton><ActionButton className="button button-secondary" type="button" disabled={!products.length || busy !== null} onClick={() => void exportCsv()}><Download size={16} />{t('m6.export')}</ActionButton></div>} />
    <div className="performance-controls"><nav className="performance-tabs" aria-label={t('m6.title')}>{(['overview', 'products', 'services', 'recommendations'] as Tab[]).map((value) => <ActionButton key={value} type="button" className={tab === value ? 'active' : ''} onClick={() => setTab(value)}>{t(`m6.tabs.${value}`)}</ActionButton>)}</nav><div className="performance-filters"><select value={window} aria-label={t('m6.windows.days14')} onChange={(event) => setWindow(event.target.value as AnalyticsWindow)}>{(['days7', 'days14', 'days30', 'all'] as AnalyticsWindow[]).map((value) => <option key={value} value={value}>{t(`m6.windows.${value}`)}</option>)}</select><select value={goal} aria-label={t('m6.scoreGoal')} onChange={(event) => setGoal(event.target.value as ScoreGoal)}>{(['balanced', 'traffic', 'inquiry', 'orders', 'revenue'] as ScoreGoal[]).map((value) => <option key={value} value={value}>{t(`m6.goals.${value}`)}</option>)}</select></div></div>
    {busy === 'load' && !dashboard ? <div className="loading-row">{t('common.loading')}</div> : null}
    {dashboard && tab === 'overview' ? <Overview dashboard={dashboard} onOpenProducts={() => setTab('products')} /> : null}
    {dashboard && tab === 'products' ? <section><div className="performance-sync-band"><div><strong>{t('m6.syncReadOnly')}</strong><p>{t('m6.syncBoundary')}</p></div><ActionButton className="button button-primary" type="button" disabled={selected.size === 0 || busy !== null} onClick={() => void sync()}>{busy === 'sync' ? <RefreshCw className="spin" size={16} /> : <RefreshCw size={16} />}{t('m6.syncSelected')} ({selected.size}/10)</ActionButton></div><PerformanceProducts products={products} selected={selected} onToggle={toggle} onEdit={setEditing} /></section> : null}
    {dashboard && tab === 'services' ? <div className="aggregate-stack"><PerformanceAggregates title={t('m6.serviceAnalytics')} rows={dashboard.serviceTypes} service /><PerformanceAggregates title={t('m6.themeAnalytics')} rows={dashboard.themes} /></div> : null}
    {dashboard && tab === 'recommendations' ? <PerformanceRecommendations recommendations={dashboard.recommendations} busy={busy} onApply={apply} onDismiss={dismiss} /> : null}
    <p className="performance-privacy">{t('m6.privacy')}</p>
    {editing ? <MetricSnapshotModal product={editing} busy={busy === 'save'} onClose={() => setEditing(null)} onSave={saveSnapshot} /> : null}
    {quickUpdate ? <QuickMetricUpdate products={products} busy={busy === 'quick'} onClose={() => setQuickUpdate(false)} onSave={saveQuick} /> : null}
  </div>
}

function Overview({ dashboard, onOpenProducts }: { dashboard: PerformanceDashboard; onOpenProducts: () => void }) {
  const { t } = useTranslation()
  const metrics: Array<[string, number | null, boolean?]> = [
    ['publishedProducts', dashboard.overview.publishedCount],
    ['activeProducts', dashboard.overview.activeCount],
    ['totalViews', dashboard.overview.knownViews],
    ['totalInquiries', dashboard.overview.knownInquiries],
    ['totalOrders', dashboard.overview.knownOrders],
    ['totalRevenue', dashboard.overview.knownRevenue, true],
  ]
  if (dashboard.products.length === 0) return <EmptyState icon={BarChart3} title={t('m6.emptyTitle')} body={t('m6.emptyBody')} />
  return <><section className="performance-summary">{metrics.map(([key, value, currency]) => <article key={key}><span>{t(`m6.${key}`)}</span><strong className={value === null ? 'unknown-value' : ''}>{value === null ? t('m6.unknown') : currency ? `¥${value.toFixed(2)}` : value}</strong></article>)}</section><div className="performance-data-note"><span>{t('m6.knownOnly')}</span><span>{t('m6.missingInquiries', { count: dashboard.overview.missingInquiriesCount })}</span></div><section className="performance-overview-table"><div className="section-heading"><div><h2>{t('m6.tabs.products')}</h2><p>{t('m6.scoreHint')}</p></div><ActionButton className="button button-secondary" type="button" onClick={onOpenProducts}>{t('m6.update')}</ActionButton></div><PerformanceProducts products={dashboard.products.slice(0, 8)} selected={new Set()} onToggle={() => undefined} onEdit={() => onOpenProducts()} /></section></>
}

export function AnalyticsPage({ onPreviewFeedback }: { onPreviewFeedback?: (preview: FeedbackPreview) => void }) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<'overview' | 'xiaohongshu' | 'topics' | 'recommendations'>('overview')
  return <div className="page d1-analytics-page">
    <PageHeader title="数据表现" subtitle={t('d1.subtitle')} />
    <div className="ai-mode-tabs" role="tablist">{(['overview', 'xiaohongshu', 'topics', 'recommendations'] as const).map(value => <ActionButton role="tab" className={tab === value ? 'active' : ''} aria-selected={tab === value} key={value} onClick={() => setTab(value)}>{t('d1.tabs.' + value)}</ActionButton>)}</div>
    <UnifiedAnalytics tab={tab} onPreview={onPreviewFeedback} />
  </div>
}
