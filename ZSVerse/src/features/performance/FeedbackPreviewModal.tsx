import { ActionButton } from '../../components/GlassControls'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from '../../components/Modal'
import { api, asAppError } from '../../services/ipc'
import type { FeedbackPreview } from '../../types'

export function FeedbackPreviewModal({ preview, onClose, onApplied }: { preview: FeedbackPreview; onClose: () => void; onApplied: () => Promise<void> }) {
  const { t } = useTranslation()
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [error, setError] = useState('')
  const apply = async () => {
    if (!confirmed || lock.current) return
    lock.current = true; setBusy(true); setError('')
    try { await api.applyAnalyticsFeedback({ recommendationId: preview.recommendation.id, window: preview.recommendation.window, previewToken: preview.token, confirmed: true }); await onApplied(); onClose() }
    catch (e) { setError(t(asAppError(e).messageKey)) } finally { lock.current = false; setBusy(false) }
  }
  return <Modal title={t('d1.todayPreview')} onClose={() => { if (!busy) onClose() }}>
    <p>{t('d1.previewCounts', { add: preview.additions.length, remove: preview.removeCount, existing: preview.existingCount })}</p>
    <p>{t('d1.locks', { count: preview.lockedSkipped })}</p>
    <ul>{preview.additions.map((item, i) => <li key={i}>{t('researchWorkspace.platforms.' + item.platform)} · {item.topic} · +1 {item.exploration ? t('d1.exploration') : ''}</li>)}</ul>
    {!preview.additions.length ? <p>{t('d1.noChanges')}</p> : null}
    <p>{t('d1.explorationHint', { percent: preview.explorationTargetPercent })}</p>
    {error ? <p role="alert">{error}</p> : null}
    <label className="checkbox-line"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{t('d1.confirmPlan')}</label>
    <ActionButton className="button button-primary" disabled={!confirmed || busy || !preview.additions.length} onClick={() => void apply()}>{t('common.confirm')}</ActionButton>
  </Modal>
}
