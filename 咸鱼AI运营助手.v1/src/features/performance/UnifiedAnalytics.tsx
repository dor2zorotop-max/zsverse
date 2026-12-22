import { ActionButton } from '../../components/GlassControls'
import { socialMetricFields } from './socialMetrics'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../services/ipc'
import type { AnalyticsWindow, FeedbackPreview, FunnelTotals, SubjectPerformance, UnifiedDashboard } from '../../types'
import { SocialMetricModal, SnapshotHistory } from './SocialMetricModal'
import { FeedbackPreviewModal } from './FeedbackPreviewModal'
import { UserFacingError } from '../../components/UserFacingError'
import { EmptyState } from '../../components/EmptyState'
import { BarChart3 } from 'lucide-react'

export function UnifiedAnalytics({ tab, onPreview }: { tab: 'overview' | 'xiaohongshu' | 'topics' | 'recommendations'; onPreview?: (preview: FeedbackPreview) => void }) {
  const { t } = useTranslation()
  const [window, setWindow] = useState<AnalyticsWindow>('days30')
  const [dashboard, setDashboard] = useState<UnifiedDashboard | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<SubjectPerformance | null>(null)
  const [preview, setPreview] = useState<FeedbackPreview | null>(null)
  const [dimension, setDimension] = useState('topic')
  const load = useCallback(async () => { setError(''); setDashboard(await api.getUnifiedAnalytics(window)) }, [window])
  useEffect(() => { let active = true; setError(''); setDashboard(null); void api.getUnifiedAnalytics(window).then(d => { if (active) setDashboard(d) }).catch(e => { if (active) setError(e) }); return () => { active = false } }, [window, t])
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(''); try { await work() } catch (e) { setError(e) } finally { setBusy(false) } }
  const number = (n: number | null | undefined) => n == null ? t('m6.unknown') : n.toLocaleString()
  const rate = (n: number | null | undefined) => n == null ? t('m6.unknown') : `${(n * 100).toFixed(2)}%`
  return <section className="unified-analytics">
    <div className="inline-actions"><label>{t('d1.window')}<select value={window} onChange={e => setWindow(e.target.value as AnalyticsWindow)}>{(['days7', 'days30', 'days90', 'all'] as const).map(key => <option key={key} value={key}>{t('d1.windows.' + key)}</option>)}</select></label><ActionButton className="button button-secondary" disabled={busy || !dashboard} onClick={() => void run(async () => { const result = await api.exportUnifiedAnalytics(window, tab === 'xiaohongshu' ? 'xiaohongshu' : 'summary'); setNotice(t('m6.exported', { path: result.path, count: result.rowCount })) })}>{t('m6.export')}</ActionButton></div>
    <p className="field-hint">{t('d1.windowSemantics')}</p>
    {error ? <UserFacingError error={error} /> : null}{notice ? <p role="status">{notice}</p> : null}
    {!dashboard && !error ? <p>{t('common.loading')}</p> : null}
    {dashboard && tab === 'overview' && dashboard.publishedCount === 0 ? <EmptyState icon={BarChart3} title="还没有可分析的发布数据" body="发布内容或录入/同步数据后将在这里展示趋势。" /> : null}
    {dashboard && tab === 'overview' && dashboard.publishedCount > 0 ? <><h2>{t('d1.publishedCount', { count: dashboard.publishedCount })}</h2><Totals totals={dashboard.totals} /><TrendPanel subjects={dashboard.subjects} /><p>{t('d1.funnelHint')}</p><div className="d1-platforms">{dashboard.groups.filter(g => g.dimension === 'platform').map(group => <article className="ai-panel" key={group.platform}><h3>{t('researchWorkspace.platforms.' + group.platform)} · {group.publishedCount}</h3><Totals totals={group.totals} /></article>)}</div><h3>{t('d1.tabs.topics')}</h3><ul>{dashboard.groups.filter(g => ['service_type', 'topic'].includes(g.dimension)).map(g => <li key={`${g.platform}:${g.dimension}:${g.key}`}>{t('researchWorkspace.platforms.' + g.platform)} · {t('d1.dimensions.' + g.dimension)} · {g.key} · {g.publishedCount}</li>)}</ul></> : null}
    {dashboard && tab === 'xiaohongshu' ? <><p>{t('d1.manualHint')}</p><TrendPanel subjects={dashboard.subjects.filter(s => s.platform === 'xiaohongshu')} />{!dashboard.subjects.some(s => s.platform === 'xiaohongshu') ? <p>{t('d1.noData')}</p> : null}{dashboard.subjects.filter(s => s.platform === 'xiaohongshu').map(row => <article className="ai-panel d1-subject" key={row.subject.id}><div className="section-heading"><h3>{row.title}</h3><ActionButton className="button button-primary" onClick={() => setEditing(row)}>{t('d1.enterMetrics')}</ActionButton></div>{!row.snapshots.length ? <p>{t('d1.noData')}</p> : <><dl className="d1-raw">{socialMetricFields.map(key => <div key={key}><dt>{t('d1.metrics.' + key)}</dt><dd>{number(row.snapshots[0]?.metrics[key])}</dd></div>)}</dl><p>{t('d1.latest')}: {new Date(row.snapshots[0]!.capturedAt).toLocaleString()}</p><p>{t('d1.exposureBasis')}: {row.funnel.exposureBasis ? t('d1.metrics.' + row.funnel.exposureBasis) : t('m6.unknown')}</p><p>{t('d1.engagementRate')}: {rate(row.funnel.engagementRate)} · {t('d1.inquiryRate')}: {rate(row.funnel.inquiryRate)} · {t('d1.conversionRate')}: {rate(row.funnel.conversionRate)}</p><p>{t('d1.rateDefinition')}</p><details><summary>{t('d1.trend')}</summary><p>{t('d1.trendHint')}</p><SnapshotHistory rows={row.snapshots} /></details></>}</article>)}</> : null}
    {dashboard && tab === 'topics' ? <><label>{t('d1.dimension')}<select value={dimension} onChange={e => setDimension(e.target.value)}>{['service_type', 'topic', 'content_goal', 'content_style', 'source_type', 'platform', 'research_session', 'trend_cluster'].map(d => <option key={d} value={d}>{t('d1.dimensions.' + d)}</option>)}</select></label><p>{t('d1.sourceCaution')}</p><div className="table-wrap"><table><thead><tr>{['platform', 'group', 'published', 'exposure', 'inquiries', 'orders', 'revenue', 'inquiryRate', 'confidence'].map(k => <th key={k}>{t('d1.' + k)}</th>)}</tr></thead><tbody>{dashboard.groups.filter(g => g.dimension === dimension).map(g => <tr key={`${g.platform}:${g.key}`}><td>{t('researchWorkspace.platforms.' + g.platform)}</td><td>{dimension === 'source_type' ? t('c1.sources.' + g.key) : g.key}</td><td>{g.publishedCount}</td>{(['exposure', 'inquiries', 'orders', 'revenue'] as const).map(key => <td key={key}>{number(g.totals[key].value)} <small>{g.totals[key].known}/{g.totals[key].total}</small></td>)}<td>{rate(g.meanInquiryRate)} ({g.knownRateCount}/{g.publishedCount})</td><td>{t('d1.confidences.' + g.confidence)}</td></tr>)}</tbody></table></div></> : null}
    {dashboard && tab === 'recommendations' ? <><p>{t('d1.recommendationHint')}</p>{!dashboard.recommendations.length ? <p>{t('d1.noData')}</p> : null}{dashboard.recommendations.map(rec => <article className="ai-panel d1-subject" key={rec.id}><h3>{t('researchWorkspace.platforms.' + rec.platform)} · {t('d1.dimensions.' + rec.dimension)} · {rec.dimension === 'source_type' ? t('c1.sources.' + rec.key) : rec.key}</h3><p>{t('d1.actions.' + rec.action)} · {t('d1.reasons.' + rec.reason)}</p><p>{t('d1.evidence', { published: rec.publishedCount, known: rec.knownRateCount, stable: rec.stableCount })} · {t('d1.windows.' + rec.window)} · {t('d1.confidences.' + rec.confidence)}</p><p>{t('d1.inquiryRate')}: {rate(rec.meanInquiryRate)} · {t('d1.platformMedian')}: {rate(rec.platformMedian)}</p><Totals totals={rec.totals} /><ActionButton className="button button-secondary" disabled={busy || rec.action === 'observe'} onClick={() => void run(async () => { const next = await api.previewAnalyticsFeedback(rec.id, window); if (onPreview) onPreview(next); else setPreview(next) })}>{t('d1.applyToday')}</ActionButton></article>)}</> : null}
    <p className="performance-privacy">{t('d1.privacy')}</p>
    {editing ? <SocialMetricModal id={editing.subject.id} title={editing.title} onClose={() => setEditing(null)} onSaved={load} /> : null}
    {preview ? <FeedbackPreviewModal preview={preview} onClose={() => setPreview(null)} onApplied={load} /> : null}
  </section>
}

function TrendPanel({ subjects }: { subjects: SubjectPerformance[] }) {
  const metrics: Array<[keyof SubjectPerformance['snapshots'][number]['metrics'], string]> = [['impressions', '曝光'], ['views', '浏览'], ['likes', '互动'], ['inquiries', '咨询'], ['orders', '成交']]
  const valuesFor = (key: keyof SubjectPerformance['snapshots'][number]['metrics']) => subjects.flatMap(subject => subject.snapshots.map(snapshot => snapshot.metrics[key])).filter((value): value is number => value != null)
  const latest = (key: keyof SubjectPerformance['snapshots'][number]['metrics']) => {
    const values = subjects.flatMap(subject => subject.snapshots.slice(0, 1).map(snapshot => snapshot.metrics[key])).filter((value): value is number => value != null)
    return values.length ? values.reduce((sum, value) => sum + value, 0) : null
  }
  const values = metrics.map(([key, label]) => [label, latest(key)] as const)
  const maximum = Math.max(1, ...values.map(([, value]) => value ?? 0))
  return <section className="ai-panel analytics-trend-panel"><div className="section-heading"><div><h3>核心趋势</h3><p>按当前筛选窗口汇总快照，未知不会按 0 处理。</p></div></div><div className="analytics-trend-grid">{values.map(([label, value]) => <div className="analytics-trend-item" key={label}><div className="analytics-trend-label"><span>{label}</span><strong>{value == null ? '未知' : value.toLocaleString()}</strong></div><div className="analytics-trend-track"><span style={{ width: value == null ? '0%' : `${Math.max(3, (value / maximum) * 100)}%` }} /></div><div className="analytics-line" aria-label={`${label}趋势图`}><svg viewBox="0 0 120 36" role="img"><polyline fill="none" stroke="currentColor" strokeWidth="2" points={linePoints(valuesFor(metrics.find(([, metricLabel]) => metricLabel === label)![0]).slice(-12))} /></svg></div><div className="analytics-series" aria-label={`${label}时间序列`}>{valuesFor(metrics.find(([, metricLabel]) => metricLabel === label)![0]).slice(-12).map((point, index) => <i key={`${index}-${point}`} style={{ height: `${Math.max(8, Math.min(100, (point / Math.max(1, value ?? point)) * 100))}%` }} />)}</div></div>)}</div></section>
}
function linePoints(values: number[]) {
  if (!values.length) return ''
  const max = Math.max(1, ...values); const min = Math.min(...values); const span = Math.max(1, max - min)
  return values.map((point, index) => `${values.length === 1 ? 60 : (index / (values.length - 1)) * 120},${32 - ((point - min) / span) * 26}`).join(' ')
}

function Totals({ totals }: { totals: FunnelTotals }) {
  const { t } = useTranslation()
  return <div className="d1-totals">{(['exposure', 'inquiries', 'orders', 'revenue'] as const).map(key => <div key={key}><span>{t('d1.' + key)}</span><strong>{totals[key].value == null ? t('m6.unknown') : totals[key].value.toLocaleString()}</strong><small>{t('d1.coverage', { known: totals[key].known, total: totals[key].total })}</small></div>)}</div>
}


