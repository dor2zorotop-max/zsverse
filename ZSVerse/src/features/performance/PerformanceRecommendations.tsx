import { ActionButton } from '../../components/GlassControls'
import { Check, Lightbulb, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from '../../components/Modal'
import type { PerformanceRecommendation } from '../../types'
import { serviceTypeLabel } from '../../domain/serviceType'

export function PerformanceRecommendations({
  recommendations,
  busy,
  onApply,
  onDismiss,
}: {
  recommendations: PerformanceRecommendation[]
  busy: string | null
  onApply: (id: string) => Promise<void>
  onDismiss: (id: string) => Promise<void>
}) {
  const { t } = useTranslation()
  const [confirming, setConfirming] = useState<PerformanceRecommendation | null>(null)
  const pending = recommendations.filter((item) => item.status === 'pending')
  return <section className="recommendations-panel"><div className="recommendation-intro"><Lightbulb size={20} /><div><h2>{t('m6.recommendationTitle')}</h2><p>{t('m6.recommendationBody')}</p></div></div><p className="exploration-note">{t('m6.exploration')}</p>{pending.length === 0 ? <p className="recommendation-empty">{t('m6.noRecommendations')}</p> : <div className="recommendation-list">{pending.map((item) => <article key={item.id}><div className="recommendation-main"><span className="confidence confidence-preliminary">{t(`m6.confidenceStates.${item.evidence.sampleSize >= 5 ? 'preliminary' : item.evidence.sampleSize >= 3 ? 'low_confidence' : 'insufficient_data'}`)}</span><strong>{recommendationReason(item, t)}</strong><p>{t('m6.currentRatio')}: {item.recommendation.storePosterRatio}% / {item.recommendation.pdfRatio}% / {item.recommendation.portraitRatio}%</p><small>{t('m6.evidence')}: {item.evidence.comparison} · {t('m6.sampleSize', { count: item.evidence.sampleSize })}</small></div><div className="recommendation-actions"><ActionButton className="button button-primary" type="button" disabled={busy !== null} onClick={() => setConfirming(item)}><Check size={15} />{t('m6.apply')}</ActionButton><ActionButton className="button button-secondary" type="button" disabled={busy !== null} onClick={() => void onDismiss(item.id)}><X size={15} />{t('m6.dismiss')}</ActionButton></div></article>)}</div>}
    {confirming ? <Modal title={t('m6.applyConfirmTitle')} onClose={() => setConfirming(null)} footer={<><ActionButton className="button button-secondary" type="button" disabled={busy !== null} onClick={() => setConfirming(null)}>{t('common.cancel')}</ActionButton><ActionButton className="button button-primary" type="button" disabled={busy !== null} onClick={() => void onApply(confirming.id).then(() => setConfirming(null))}>{t('common.confirm')}</ActionButton></>}><p className="confirmation-copy">{t('m6.applyConfirmBody')}</p><div className="ratio-preview"><strong>{confirming.recommendation.storePosterRatio}%</strong><strong>{confirming.recommendation.pdfRatio}%</strong><strong>{confirming.recommendation.portraitRatio}%</strong><span>{t('m4.poster')}</span><span>{t('m4.pdf')}</span><span>{t('m4.portrait')}</span></div></Modal> : null}
  </section>
}

function recommendationReason(item: PerformanceRecommendation, t: ReturnType<typeof useTranslation>['t']): string {
  const increase = serviceTypeLabel(item.recommendation.increaseServiceType, t)
  const decrease = serviceTypeLabel(item.recommendation.decreaseServiceType, t)
  return item.recommendation.reason === 'planner_ratio_shift'
    ? t('m6.ratioShiftReason', { increase, decrease })
    : item.recommendation.reason
}
