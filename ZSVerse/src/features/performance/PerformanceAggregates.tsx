import { useTranslation } from 'react-i18next'
import { serviceTypeLabel } from '../../domain/serviceType'
import type { PerformanceAggregate } from '../../types'

export function PerformanceAggregates({ title, rows, service }: { title: string; rows: PerformanceAggregate[]; service?: boolean }) {
  const { t } = useTranslation()
  return <section className="aggregate-section"><div className="section-heading"><div><h2>{title}</h2><p>{t('m6.knownOnly')}</p></div></div>{rows.length === 0 ? <p className="aggregate-empty">{t('m6.emptyTitle')}</p> : <div className="table-wrap"><table><thead><tr><th>{service ? t('m6.serviceType') : t('m6.themeAnalytics')}</th><th>{t('m6.publishedCount')}</th><th>{t('m6.knownMetricCount')}</th><th>{t('m6.meanViews')}</th><th>{t('m6.medianViews')}</th><th>{t('m6.meanViewsPerDay')}</th><th>{t('m6.meanInquiries')}</th><th>{t('m6.orders')}</th><th>{t('m6.revenue')}</th><th>{t('m6.confidence')}</th></tr></thead><tbody>{rows.map((row) => <tr key={row.key}><td className="title-cell">{service ? serviceTypeLabel(row.key, t) : row.key}</td><td>{row.publishedCount}</td><td>{row.knownMetricCount}</td><AggregateValue value={row.meanViews} /><AggregateValue value={row.medianViews} /><AggregateValue value={row.meanViewsPerDay} /><AggregateValue value={row.meanInquiries} /><AggregateValue value={row.orders} /><AggregateValue value={row.revenue} currency /><td><span className={`confidence confidence-${row.confidence}`}>{t(`m6.confidenceStates.${row.confidence}`)}</span></td></tr>)}</tbody></table></div>}</section>
}

function AggregateValue({ value, currency = false }: { value: number | null; currency?: boolean }) {
  const { t } = useTranslation()
  return <td className={value === null ? 'unknown-cell' : ''}>{value === null ? t('m6.unknown') : currency ? `¥${value.toFixed(2)}` : value.toFixed(1)}</td>
}
