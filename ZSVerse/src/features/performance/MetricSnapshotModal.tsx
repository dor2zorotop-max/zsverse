import { ActionButton } from '../../components/GlassControls'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from '../../components/Modal'
import { api } from '../../services/ipc'
import type { CreateMetricSnapshotInput, PublishedMetricSnapshot, PublishedProductPerformance } from '../../types'
import { formatDate } from '../../utils/format'

type NumericKey = 'views' | 'wants' | 'inquiries' | 'validInquiries' | 'orders' | 'revenueCumulative'
type Draft = Record<NumericKey, string> & { listingStatus: string; notes: string }

const emptyDraft: Draft = {
  views: '', wants: '', inquiries: '', validInquiries: '', orders: '', revenueCumulative: '', listingStatus: '', notes: '',
}

function optionalNumber(value: string): number | null {
  return value.trim() === '' ? null : Number(value)
}

export function MetricSnapshotModal({
  product,
  busy,
  onClose,
  onSave,
}: {
  product: PublishedProductPerformance
  busy: boolean
  onClose: () => void
  onSave: (input: CreateMetricSnapshotInput) => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  const [history, setHistory] = useState<PublishedMetricSnapshot[]>([])

  useEffect(() => {
    void api.listMetricSnapshots(product.productId).then(setHistory).catch(() => setHistory([]))
  }, [product.productId])

  const update = (key: keyof Draft, value: string) => setDraft((current) => ({ ...current, [key]: value }))
  const submit = async () => {
    await onSave({
      productId: product.productId,
      capturedAt: null,
      views: optionalNumber(draft.views),
      wants: optionalNumber(draft.wants),
      inquiries: optionalNumber(draft.inquiries),
      validInquiries: optionalNumber(draft.validInquiries),
      orders: optionalNumber(draft.orders),
      revenueCumulative: optionalNumber(draft.revenueCumulative),
      listingStatus: draft.listingStatus ? draft.listingStatus as CreateMetricSnapshotInput['listingStatus'] : null,
      notes: draft.notes.trim() || null,
    })
  }

  return <Modal
    title={`${t('m6.update')} · ${product.title}`}
    className="metric-modal"
    onClose={onClose}
    footer={<><ActionButton className="button button-secondary" type="button" disabled={busy} onClick={onClose}>{t('common.cancel')}</ActionButton><ActionButton className="button button-primary" type="button" disabled={busy} onClick={() => void submit()}>{busy ? t('common.saving') : t('m6.saveSnapshot')}</ActionButton></>}
  >
    <p className="field-hint">{t('m6.quickUpdateBody')}</p>
    <div className="metric-entry-grid">
      {(['views', 'wants', 'inquiries', 'validInquiries', 'orders', 'revenueCumulative'] as NumericKey[]).map((key) => (
        <label key={key}><span>{t(`m6.${key === 'revenueCumulative' ? 'revenue' : key}`)}</span><input type="number" min="0" step={key === 'revenueCumulative' ? '0.01' : '1'} value={draft[key]} onChange={(event) => update(key, event.target.value)} placeholder={t('m6.unknown')} /></label>
      ))}
      <label><span>{t('m6.listingStatus')}</span><select value={draft.listingStatus} onChange={(event) => update('listingStatus', event.target.value)}><option value="">{t('m6.unknown')}</option>{['active', 'sold', 'delisted', 'deleted', 'unknown'].map((value) => <option key={value} value={value}>{t(`m6.listingStatuses.${value}`)}</option>)}</select></label>
      <label className="metric-notes"><span>{t('m6.notes')}</span><input value={draft.notes} maxLength={500} onChange={(event) => update('notes', event.target.value)} /></label>
    </div>
    <section className="metric-history">
      <h3>{t('m6.history')}</h3>
      {history.length === 0 ? <p>{t('m6.emptyTitle')}</p> : <div className="table-wrap"><table><thead><tr><th>{t('m6.lastSync')}</th><th>{t('m6.views')}</th><th>{t('m6.inquiries')}</th><th>{t('m6.orders')}</th><th>{t('m6.source')}</th></tr></thead><tbody>{history.map((snapshot) => <tr key={snapshot.id}><td>{formatDate(snapshot.capturedAt, i18n.language)}</td><td>{snapshot.views ?? t('m6.unknown')}</td><td>{snapshot.inquiries ?? t('m6.unknown')}</td><td>{snapshot.orders ?? t('m6.unknown')}</td><td>{t(`m6.sources.${snapshot.source}`)}{snapshot.anomalyFields.length ? <span className="anomaly-mark">!</span> : null}</td></tr>)}</tbody></table></div>}
    </section>
  </Modal>
}
