import { ActionButton } from '../../components/GlassControls'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api, asAppError } from '../../services/ipc'
import type { AcquisitionCandidate, TargetPlatform } from '../../types'

export function AcquisitionCandidates({ candidates, onChanged, onOpenCandidate, onResearch, onOpenPublish }: {
  onOpenPublish?: (id: string) => void
  candidates: AcquisitionCandidate[]; onChanged: () => Promise<void>
  onOpenCandidate: (candidate: AcquisitionCandidate) => void; onResearch: () => void
}) {
  const { t } = useTranslation()
  const [platform, setPlatform] = useState<TargetPlatform>('xiaohongshu')
  const [topic, setTopic] = useState('')
  const [goal, setGoal] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const add = async () => {
    if (busy) return
    setBusy(true); setError('')
    try { await api.addAcquisitionCandidate({ platform, topic: topic.trim(), contentGoal: goal.trim() || null, researchSessionId: null, resultIds: [] }); setTopic(''); await onChanged() }
    catch (reason) { setError(t(asAppError(reason).messageKey)) } finally { setBusy(false) }
  }
  return <section className="section-block">
    <div className="section-heading"><div><h2>{t('c1.manualTopic')}</h2><p>{t('c1.manualHint')}</p></div><ActionButton className="button button-secondary" onClick={onResearch}>{t('c1.findTrends')}</ActionButton></div>
    {error ? <p role="alert">{error}</p> : null}
    <form className="form-grid" onSubmit={e => { e.preventDefault(); void add() }}>
      <label>{t('researchWorkspace.platform')}<select value={platform} onChange={e => setPlatform(e.target.value as TargetPlatform)}>{(['xianyu', 'xiaohongshu'] as const).map(p => <option key={p} value={p}>{t(`researchWorkspace.platforms.${p}`)}</option>)}</select></label>
      <label>{t('researchWorkspace.topic')}<input required maxLength={500} value={topic} onChange={e => setTopic(e.target.value)} /></label>
      <label>{t('researchWorkspace.purpose')}<input maxLength={500} value={goal} onChange={e => setGoal(e.target.value)} /></label>
      <ActionButton className="button button-primary" disabled={busy || !topic.trim()}>{t('c1.addTopic')}</ActionButton>
    </form>
    {candidates.length ? <div className="table-wrap"><table><thead><tr><th>{t('researchWorkspace.platform')}</th><th>{t('researchWorkspace.topic')}</th><th>{t('c1.source')}</th><th>{t('researchWorkspace.purpose')}</th><th>{t('c1.next')}</th></tr></thead><tbody>{candidates.map(item => <tr key={item.id}><td>{t(`researchWorkspace.platforms.${item.platform}`)}</td><td>{item.topic}{item.isExploration ? <small> · {t('d1.exploration')}</small> : null}</td><td>{t(`c1.sources.${item.sourceType}`)}{item.researchSessionId ? <small> · {t('researchWorkspace.provenance', { count: item.resultIds.length })}</small> : null}</td><td>{item.contentGoal ?? '—'}</td><td><ActionButton className="button button-secondary" onClick={() => onOpenCandidate(item)}>{t(item.productId ? 'researchWorkspace.viewProduct' : item.draftId ? 'c1.continueDraft' : 'c1.toGenerate')}</ActionButton>{item.socialPostId && item.socialPublishStatus === 'ready' ? <ActionButton className="button button-primary" disabled={busy} onClick={() => { setBusy(true); void api.transitionSocialPublish(item.socialPostId!, 'queue', true).then(async () => { await onChanged(); onOpenPublish?.(item.socialPostId!) }).catch(reason => setError(t(asAppError(reason).messageKey))).finally(() => setBusy(false)) }}>{t('c2.queue')}</ActionButton> : item.socialPostId && ['queued', 'published'].includes(item.socialPublishStatus ?? '') && onOpenPublish ? <ActionButton className="button button-secondary" onClick={() => onOpenPublish(item.socialPostId!)}>{t('c2.goPublish')}</ActionButton> : null}</td></tr>)}</tbody></table></div> : null}
  </section>
}
