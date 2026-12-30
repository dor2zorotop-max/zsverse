import { ActionButton } from '../../components/GlassControls'
import { History } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PublishedProductPerformance } from '../../types'
import { formatDate } from '../../utils/format'
import { serviceTypeLabel } from '../../domain/serviceType'

type SortKey = 'publishedAt' | 'views' | 'viewsPerDay' | 'inquiriesPerView' | 'orders' | 'revenue'

function numberValue(value: number | null): number {
  return value ?? Number.NEGATIVE_INFINITY
}

export function PerformanceProducts({
  products,
  selected,
  onToggle,
  onEdit,
}: {
  products: PublishedProductPerformance[]
  selected: Set<string>
  onToggle: (id: string) => void
  onEdit: (product: PublishedProductPerformance) => void
}) {
  const { t, i18n } = useTranslation()
  const [sort, setSort] = useState<SortKey>('publishedAt')
  const rows = useMemo(() => [...products].sort((left, right) => {
    if (sort === 'publishedAt') return right.publishedAt.localeCompare(left.publishedAt)
    const value = (product: PublishedProductPerformance) => {
      if (sort === 'views') return numberValue(product.latest?.views ?? null)
      if (sort === 'viewsPerDay') return numberValue(product.derived.viewsPerDay)
      if (sort === 'inquiriesPerView') return numberValue(product.derived.inquiriesPerView)
      if (sort === 'orders') return numberValue(product.latest?.orders ?? null)
      return numberValue(product.latest?.revenueCumulative ?? null)
    }
    return value(right) - value(left)
  }), [products, sort])

  return <>
    <div className="performance-table-toolbar"><label><span>{t('m6.scoreGoal')}</span><select value={sort} onChange={(event) => setSort(event.target.value as SortKey)}><option value="publishedAt">{t('m6.publishedAt')}</option><option value="views">{t('m6.views')}</option><option value="viewsPerDay">{t('m6.viewsPerDay')}</option><option value="inquiriesPerView">{t('m6.inquiries')}</option><option value="orders">{t('m6.orders')}</option><option value="revenue">{t('m6.revenue')}</option></select></label></div>
    <div className="table-wrap performance-products-table"><table><thead><tr><th></th><th>{t('m6.product')}</th><th>{t('m6.serviceType')}</th><th>{t('m6.publishedAt')}</th><th>{t('m6.views')}</th><th>{t('m6.viewsPerDay')}</th><th>{t('m6.inquiries')}</th><th>{t('m6.orders')}</th><th>{t('m6.revenue')}</th><th>{t('m6.lastSync')}</th><th>{t('m6.source')}</th><th></th></tr></thead><tbody>{rows.map((product) => <tr key={product.productId}>
      <td><input type="checkbox" checked={selected.has(product.productId)} onChange={() => onToggle(product.productId)} aria-label={product.title} /></td>
      <td className="performance-product-title"><strong>{product.title}</strong>{product.latest?.anomalyFields.length ? <small>{t('m6.anomaly', { fields: product.latest.anomalyFields.join(', ') })}</small> : null}</td>
      <td>{serviceTypeLabel(product.serviceType, t)}</td><td>{formatDate(product.publishedAt, i18n.language)}</td><MetricCell value={product.latest?.views ?? null} /><MetricCell value={product.derived.viewsPerDay} decimals={1} /><MetricCell value={product.latest?.inquiries ?? null} /><MetricCell value={product.latest?.orders ?? null} /><MetricCell value={product.latest?.revenueCumulative ?? null} currency /><td>{product.latest ? formatDate(product.latest.capturedAt, i18n.language) : t('m6.unknown')}</td><td>{product.latest ? t(`m6.sources.${product.latest.source}`) : t('m6.unknown')}</td><td><ActionButton className="icon-button" type="button" onClick={() => onEdit(product)} title={t('m6.update')}><History size={16} /></ActionButton></td>
    </tr>)}</tbody></table></div>
  </>
}

function MetricCell({ value, decimals = 0, currency = false }: { value: number | null; decimals?: number; currency?: boolean }) {
  const { t } = useTranslation()
  if (value === null) return <td className="unknown-cell">{t('m6.unknown')}</td>
  return <td>{currency ? `¥${value.toFixed(2)}` : value.toFixed(decimals)}</td>
}
