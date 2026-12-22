import { ActionButton } from '../components/GlassControls'
import {label as uiLabel} from '../web/siteLocale'
import { FeedbackPreviewModal } from '../features/performance/FeedbackPreviewModal'
import type { FeedbackPreview } from '../types'
import { Bot, CalendarCheck2, LoaderCircle, Plus } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '../components/EmptyState'
import { Modal } from '../components/Modal'
import { PageHeader } from '../components/PageHeader'
import { useToast } from '../components/ToastContext'
import { DailyCandidateForm } from '../features/daily/DailyCandidateForm'
import { DailyPlanList } from '../features/daily/DailyPlanList'
import { TodayAcquisitionWorkflow } from '../features/daily/TodayAcquisitionWorkflow'
import type { AcquisitionCandidate } from '../types'
import { api, asAppError } from '../services/ipc'
import type {
  BatchProductionPreview,
  DailyPlan,
  DailyPlanItem,
  ManualPlanItemInput,
  UpdatePlanItemInput,
} from '../types'

type CandidateModal = { kind: 'add' } | { kind: 'edit'; item: DailyPlanItem }

export function TodayPage({
  feedbackPreview,
  onCloseFeedback,
  onOpenAI,
  onViewProduct,
  onResearch = () => {},
  onOpenPublish: _onOpenPublish,
  onOpenCandidate = () => {},
}: {
  feedbackPreview?: FeedbackPreview | null
  onCloseFeedback?: () => void
  onOpenPublish?: (id: string) => void
  onResearch?: () => void
  onOpenCandidate?: (candidate: AcquisitionCandidate) => void
  onOpenAI: () => void
  onViewProduct: (productId: string) => void
}) {
  const { t } = useTranslation()
  const { notify } = useToast()
  const [plan, setPlan] = useState<DailyPlan | null>(null)
  const [candidates, setCandidates] = useState<AcquisitionCandidate[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<string | null>('load')
  const [candidateModal, setCandidateModal] = useState<CandidateModal | null>(null)
  const [preview, setPreview] = useState<BatchProductionPreview | null>(null)

  const load = useCallback(async () => {
    try {
      const [nextPlan, nextCandidates] = await Promise.all([api.getTodayPlan(), api.listTodayAcquisitionCandidates()])
      setCandidates(nextCandidates)
      setPlan(nextPlan)
    } catch (error) {
      notify(errorMessage(error, t), 'error')
    } finally {
      setBusy(null)
    }
  }, [notify, t])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    setSelected(new Set(plan?.items.filter(isSelectable).map((item) => item.id) ?? []))
  }, [plan])

  const mutate = async (key: string, operation: () => Promise<DailyPlan>, messageKey?: string) => {
    setBusy(key)
    try {
      setPlan(await operation())
      if (messageKey) notify(t(messageKey), 'success')
    } catch (error) {
      notify(errorMessage(error, t), 'error')
    } finally {
      setBusy(null)
    }
  }

  const saveCandidate = async (value: ManualPlanItemInput | UpdatePlanItemInput) => {
    if (!plan) return
    const operation = candidateModal?.kind === 'edit'
      ? () => api.updateDailyPlanItem(value as UpdatePlanItemInput)
      : () => api.addDailyPlanItem(value as ManualPlanItemInput)
    await mutate('candidate', operation, 'm4.candidateSaved')
    setCandidateModal(null)
  }

  const toggleLock = (item: DailyPlanItem) => mutate(item.id, () => api.updateDailyPlanItem({
    id: item.id,
    titleSeed: item.titleSeed,
    searchIntent: item.searchIntent,
    targetCustomer: item.targetCustomer,
    differentiationAngle: item.differentiationAngle,
    productionReadiness: item.productionReadiness,
    locked: !item.locked,
  }))

  const requestBatch = async () => {
    if (!plan || selected.size === 0) return
    setBusy('preview')
    try {
      setPreview(await api.previewDailyBatch({ planId: plan.id, itemIds: [...selected], confirmed: false }))
    } catch (error) {
      notify(errorMessage(error, t), 'error')
    } finally {
      setBusy(null)
    }
  }

  const executeBatch = async () => {
    if (!plan || !preview) return
    setBusy('batch')
    try {
      const result = await api.executeDailyBatch({ planId: plan.id, itemIds: [...selected], confirmed: true })
      setPlan(result.plan)
      const failed = result.items.filter((item) => item.status === 'failed').length
      notify(t('m4.batchComplete', { success: result.items.length - failed, failed }), failed ? 'error' : 'success')
      setPreview(null)
    } catch (error) {
      notify(errorMessage(error, t), 'error')
    } finally {
      setBusy(null)
    }
  }

  return <div className="page today-workspace">
    <PageHeader title={t('c1.todayTitle')} subtitle={t('c1.todaySubtitle')} />
    <TodayAcquisitionWorkflow candidates={candidates} onChanged={load} onResearch={onResearch} onOpenCandidate={onOpenCandidate} />
    <section className="section-block">
      <div className="section-heading daily-plan-heading"><div><h2>{t('m4.planTitle')}</h2>{plan ? <p>{t('m4.planDate', { date: plan.date })}</p> : null}</div>{plan ? <div className="daily-plan-actions"><span>{t('m4.selected', { count: selected.size })}</span><ActionButton className="button button-secondary" type="button" onClick={() => setCandidateModal({ kind: 'add' })}><Plus size={16} />{t('m4.addManual')}</ActionButton><ActionButton className="button button-primary" type="button" disabled={Boolean(busy) || selected.size === 0} onClick={() => void requestBatch()}>{busy === 'preview' ? <LoaderCircle className="spin" size={16} /> : <Bot size={16} />}{t('m4.startProduction')}</ActionButton></div> : null}</div>
      {!plan ? <EmptyState icon={CalendarCheck2} title={t('m4.emptyTitle')} body={t('m4.emptyBody')} /> : <DailyPlanList plan={plan} selected={selected} busy={busy} onToggleSelected={(id) => setSelected((current) => toggleSet(current, id))} onSelectAll={() => setSelected(new Set(plan.items.filter(isSelectable).map((item) => item.id)))} onLock={(item) => void toggleLock(item)} onEdit={(item) => setCandidateModal({ kind: 'edit', item })} onDelete={(item) => void mutate(item.id, () => api.deleteDailyPlanItem(item.id), 'm4.candidateDeleted')} onReplace={(item) => void mutate(item.id, () => api.replaceDailyPlanItem(item.id), 'm4.candidateReplaced')} onMove={(item, direction) => void mutate(item.id, () => api.moveDailyPlanItem(item.id, direction))} onViewProduct={onViewProduct} onAddReference={onOpenAI} />}
    </section>

    {feedbackPreview ? <FeedbackPreviewModal preview={feedbackPreview} onClose={onCloseFeedback ?? (() => {})} onApplied={load} /> : null}
    {candidateModal && plan ? <Modal title={t(candidateModal.kind === 'edit' ? 'm4.editCandidate' : 'm4.addCandidate')} onClose={() => setCandidateModal(null)}><DailyCandidateForm planId={plan.id} item={candidateModal.kind === 'edit' ? candidateModal.item : null} busy={busy === 'candidate'} onSubmit={(value) => void saveCandidate(value)} /></Modal> : null}
    {preview ? <BatchConfirmation preview={preview} busy={busy === 'batch'} onCancel={() => setPreview(null)} onConfirm={() => void executeBatch()} /> : null}
  </div>
}

function BatchConfirmation({ preview, busy, onCancel, onConfirm }: { preview: BatchProductionPreview; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  const { t } = useTranslation()
  const imageUnavailable = preview.autoGenerateImages && !preview.imageConfigured
  return <Modal title={t('m4.batchTitle')} onClose={onCancel} footer={<><ActionButton className="button button-secondary" type="button" disabled={busy} onClick={onCancel}>{t('common.cancel')}</ActionButton><ActionButton className="button button-primary" type="button" disabled={busy || !preview.textConfigured || imageUnavailable} onClick={onConfirm}>{busy ? <LoaderCircle className="spin" size={16} /> : <Bot size={16} />}{t('common.confirm')}</ActionButton></>}>
    <div className="batch-confirmation"><div className="batch-route-summary"><span><small>{uiLabel("对话任务")}</small><strong>{preview.textTaskCount}</strong></span><span><small>{uiLabel("图片任务")}</small><strong>{preview.imageTaskCount}</strong></span><span><small>人工确认</small><strong>{preview.hostedTaskCount}</strong></span></div><dl><div><dt>可处理</dt><dd>{preview.readyCount}</dd></div><div><dt>仅内容</dt><dd>{preview.contentOnlyCount}</dd></div><div><dt>{uiLabel("需要参考图")}</dt><dd>{preview.needsReferenceCount}</dd></div><div><dt>需人工处理</dt><dd>{preview.manualCount}</dd></div><div><dt>对话通道</dt><dd>{preview.textProvider ?? '—'}</dd></div><div><dt>图片能力</dt><dd>{preview.imageProvider ?? '—'}</dd></div></dl>{!preview.textConfigured ? <p className="image-error">{t('m4.noTextProvider')}</p> : null}{imageUnavailable ? <p className="image-error">{t('m4.noImageProvider')}</p> : null}{!preview.autoGenerateImages ? <p className="batch-notice">{t('m4.autoImagesOff')}</p> : null}<p>{t('m4.batchCost')}</p></div>
  </Modal>
}

function toggleSet(current: Set<string>, id: string) {
  const next = new Set(current)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

function isSelectable(item: DailyPlanItem) {
  return item.generationStatus === 'planned' && item.similarityWarningMessage !== 'malformed_candidate' && !['manual_only', 'blocked'].includes(item.productionReadiness)
}

function errorMessage(error: unknown, t: (key: string) => string) {
  const parsed = asAppError(error)
  return `${t(parsed.messageKey)}${parsed.detail ? ` ${parsed.detail}` : ''}`
}
