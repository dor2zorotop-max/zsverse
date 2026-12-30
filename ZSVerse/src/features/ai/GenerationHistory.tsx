import { ActionButton } from '../../components/GlassControls'
import { History, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { GenerationSummary, ProductGenerationInput } from '../../types'
import { formatDate } from '../../utils/format'

interface GenerationHistoryProps {
  items: GenerationSummary[]
  loading: boolean
  disabled: boolean
  onOpen: (id: string) => void
  onAgain: (input: ProductGenerationInput) => void
  loadDetail: (id: string) => Promise<ProductGenerationInput | null>
}

export function GenerationHistory({ items, loading, disabled, onOpen, onAgain, loadDetail }: GenerationHistoryProps) {
  const { t, i18n } = useTranslation()

  const repeat = async (id: string) => {
    const input = await loadDetail(id)
    if (input) onAgain(input)
  }

  return (
    <section className="section-block generation-history" aria-labelledby="generation-history-title">
      <div className="section-heading">
        <div>
          <h2 id="generation-history-title"><History size={17} /> {t('m2.ai.history')}</h2>
        </div>
        <span className="record-count">{items.length}</span>
      </div>
      {loading ? <div className="loading-row">{t('common.loading')}</div> : null}
      {!loading && items.length === 0 ? <p className="history-empty">{t('m2.ai.historyEmpty')}</p> : null}
      {items.length > 0 ? (
        <div className="history-list">
          {items.map((item) => (
            <article key={item.id}>
              <ActionButton className="history-main" type="button" disabled={disabled} onClick={() => onOpen(item.id)}>
                <span className={`status status-${item.status === 'completed' ? 'active' : item.status === 'failed' ? 'archived' : 'draft'}`}>
                  {t(statusKey(item.status))}
                </span>
                <strong>{item.conceptName ?? serviceLabel(item.serviceType, t)}</strong>
                <small>{formatDate(item.createdAt, i18n.language)} · {item.model}</small>
                <em>{item.productId ? t('m2.ai.savedProduct') : t('m2.ai.notSaved')}</em>
              </ActionButton>
              <ActionButton className="icon-button" type="button" disabled={disabled} title={t('m2.ai.again')} onClick={() => void repeat(item.id)}>
                <RefreshCw size={15} />
              </ActionButton>
            </article>
          ))}
        </div>
      ) : null}
    </section>
  )
}

function statusKey(status: string): string {
  if (status === 'completed') return 'm2.ai.statusCompleted'
  if (status === 'failed') return 'm2.ai.statusFailed'
  return 'm2.ai.statusRunning'
}

function serviceLabel(serviceType: GenerationSummary['serviceType'], t: (key: string) => string): string {
  if (serviceType === 'store_poster') return t('m2.ai.storePoster')
  if (serviceType === 'pdf_image_editing') return t('m2.ai.pdfEditing')
  if (serviceType === 'ai_portrait') return t('m2.ai.aiPortrait')
  return t('m2.ai.custom')
}
