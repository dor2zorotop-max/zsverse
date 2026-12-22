import { ActionButton } from '../../components/GlassControls'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from '../../components/Modal'
import { api, asAppError } from '../../services/ipc'
import type { AcquisitionCandidate, GenerateResearchContentInput, ImageStudioSeed, ResearchContentPreview, ResearchContentRecord } from '../../types'
import { ResearchDraftEditor } from './ResearchDraftEditor'

export function AcquisitionComposer({ candidate, onGenerateImage, onViewProduct }: {
  candidate?: AcquisitionCandidate | null
  onGenerateImage: (seed: ImageStudioSeed) => void
  onViewProduct: (id: string) => void
}) {
  const { t } = useTranslation()
  const [topic, setTopic] = useState(candidate?.topic ?? '')
  const [goal, setGoal] = useState(candidate?.contentGoal ?? '')
  const [history, setHistory] = useState<ResearchContentRecord[]>([])
  const [record, setRecord] = useState<ResearchContentRecord | null>(null)
  const [preview, setPreview] = useState<{ input: GenerateResearchContentInput; value: ResearchContentPreview } | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const run = async <T,>(action: () => Promise<T>): Promise<T | null> => {
    if (lock.current) return null
    lock.current = true; setBusy(true); setError(''); setNotice('')
    try { return await action() } catch (reason) { setError(t(asAppError(reason).messageKey)); return null }
    finally { lock.current = false; setBusy(false) }
  }
  useEffect(() => {
    let active = true
    if (!candidate) void api.listAcquisitionDrafts('xiaohongshu').then(items => { if (active) setHistory(items) }).catch(reason => { if (active) setError(t(asAppError(reason).messageKey)) })
    if (candidate?.draftId) void api.getAcquisitionDraft(candidate.draftId).then(value => { if (active) setRecord(value) }).catch(reason => { if (active) setError(t(asAppError(reason).messageKey)) })
    return () => { active = false }
  }, [candidate, t])
  const prepare = () => run(async () => {
    const input: GenerateResearchContentInput = { sessionId: candidate?.researchSessionId ?? null, resultIds: candidate?.resultIds ?? [], contentKind: candidate?.platform ?? 'xiaohongshu', topic: topic.trim(), contentGoal: goal.trim() || null, candidateId: candidate?.id ?? null, confirmedCost: false, sourceProductId: null, expectedChannelId: null, expectedModel: null }
    const value = await api.previewResearchContent(input)
    setConfirmed(false); setPreview({ input, value })
  })
  return <section className="ai-panel acquisition-composer">
    <h2>{t(candidate?.researchSessionId ? 'c1.researchDraft' : 'c1.manualDraft')}</h2>
    <p>{t('c1.textChannelHint')}</p>
    {error ? <p role="alert">{error}</p> : null}{notice ? <p role="status">{notice}</p> : null}
    {history.length ? <label>{t('c1.draftHistory')}<select value={record?.id ?? ''} disabled={busy} onChange={e => setRecord(history.find(item => item.id === e.target.value) ?? null)}><option value="">{t('c1.newDraft')}</option>{history.map(item => <option key={item.id} value={item.id}>{item.draft.title}</option>)}</select></label> : null}
    <form className="form-grid" onSubmit={e => { e.preventDefault(); void prepare() }}>
      <label>{t('researchWorkspace.topic')}<input required maxLength={500} disabled={busy || Boolean(candidate)} value={topic} onChange={e => setTopic(e.target.value)} /></label>
      <label>{t('researchWorkspace.purpose')}<input maxLength={500} disabled={busy || Boolean(candidate)} value={goal} onChange={e => setGoal(e.target.value)} /></label>
      <ActionButton type="submit" className="button button-primary" disabled={busy || !topic.trim()}>{t('c1.previewDraft')}</ActionButton>
    </form>
    {record ? <ResearchDraftEditor key={`${record.id}:${record.updatedAt}`} record={record} busy={busy} onSave={input => run(async () => { const saved = await api.saveResearchContent(input); setRecord(saved); setHistory(items => items.map(item => item.id === saved.id ? saved : item)); setNotice(t('researchWorkspace.saved')); return saved })} onGenerateImage={onGenerateImage} onViewProduct={onViewProduct} onCopy={text => { void run(async () => { await navigator.clipboard.writeText(text); setNotice(t('researchWorkspace.copied')) }) }} /> : null}
    {preview ? <Modal title={t('researchWorkspace.textPreview')} onClose={() => { if (!busy) setPreview(null) }} footer={<ActionButton className="button button-primary" disabled={busy || !confirmed} onClick={() => void run(async () => { const saved = await api.generateResearchContent({ ...preview.input, confirmedCost: true, expectedChannelId: preview.value.channelId, expectedModel: preview.value.model }); setRecord(saved); setHistory(items => [saved, ...items.filter(item => item.id !== saved.id)]); setPreview(null) })}>{t('researchWorkspace.confirmGenerate')}</ActionButton>}>
      <p>{preview.value.provider} · {preview.value.model}</p><p>{t('researchWorkspace.contentCostConfirm')}</p>
      <label className="checkbox-line"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{t('researchWorkspace.confirmCost')}</label>
    </Modal> : null}
  </section>
}
