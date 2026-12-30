import { ActionButton } from '../../components/GlassControls'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from '../../components/Modal'
import type { CreateMetricSnapshotInput, PublishedProductPerformance } from '../../types'

type QuickRow = { views: string; wants: string; inquiries: string; dirty: boolean }

export function QuickMetricUpdate({
  products,
  busy,
  onClose,
  onSave,
}: {
  products: PublishedProductPerformance[]
  busy: boolean
  onClose: () => void
  onSave: (inputs: CreateMetricSnapshotInput[]) => Promise<void>
}) {
  const { t } = useTranslation()
  const [rows, setRows] = useState<Record<string, QuickRow>>(() => Object.fromEntries(products.map((product) => [product.productId, { views: '', wants: '', inquiries: '', dirty: false }])))
  const change = (id: string, key: 'views' | 'wants' | 'inquiries', value: string) => setRows((current) => {
    const row = current[id] ?? { views: '', wants: '', inquiries: '', dirty: false }
    return { ...current, [id]: { ...row, [key]: value, dirty: true } }
  })
  const submit = async () => {
    const inputs = products.flatMap((product) => {
      const row = rows[product.productId]
      if (!row?.dirty) return []
      return [{
        productId: product.productId,
        capturedAt: null,
        views: optionalNumber(row.views),
        wants: optionalNumber(row.wants),
        inquiries: optionalNumber(row.inquiries),
        validInquiries: null,
        orders: null,
        revenueCumulative: null,
        listingStatus: null,
        notes: null,
      } satisfies CreateMetricSnapshotInput]
    })
    if (inputs.length > 0) await onSave(inputs)
  }
  const dirtyCount = Object.values(rows).filter((row) => row.dirty).length
  return <Modal title={t('m6.quickUpdate')} className="quick-metric-modal" onClose={onClose} footer={<><ActionButton className="button button-secondary" type="button" disabled={busy} onClick={onClose}>{t('common.cancel')}</ActionButton><ActionButton className="button button-primary" type="button" disabled={busy || dirtyCount === 0} onClick={() => void submit()}>{busy ? t('common.saving') : `${t('m6.saveSnapshot')} (${dirtyCount})`}</ActionButton></>}>
    <p className="field-hint">{t('m6.quickUpdateBody')}</p>
    <div className="table-wrap quick-metric-table"><table><thead><tr><th>{t('m6.product')}</th><th>{t('m6.views')}</th><th>{t('m6.wants')}</th><th>{t('m6.inquiries')}</th></tr></thead><tbody>{products.map((product) => <tr key={product.productId}><td className="title-cell">{product.title}</td>{(['views', 'wants', 'inquiries'] as const).map((key) => <td key={key}><input type="number" min="0" step="1" value={rows[product.productId]?.[key] ?? ''} placeholder={product.latest?.[key]?.toString() ?? t('m6.unknown')} onChange={(event) => change(product.productId, key, event.target.value)} /></td>)}</tr>)}</tbody></table></div>
  </Modal>
}

function optionalNumber(value: string): number | null {
  return value.trim() === '' ? null : Number(value)
}
