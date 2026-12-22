import { ActionButton } from '../../components/GlassControls'
import {label as uiLabel} from '../../web/siteLocale'
import { ArrowDown, ArrowUp, ExternalLink, ImagePlus, Lock, LockOpen, Pencil, RefreshCw, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { DailyPlan, DailyPlanItem } from '../../types'

export function DailyPlanList({ plan, selected, busy, onToggleSelected, onSelectAll, onLock, onEdit, onDelete, onReplace, onMove, onViewProduct, onAddReference }: {
  plan: DailyPlan
  selected: Set<string>
  busy: string | null
  onToggleSelected: (id: string) => void
  onSelectAll: () => void
  onLock: (item: DailyPlanItem) => void
  onEdit: (item: DailyPlanItem) => void
  onDelete: (item: DailyPlanItem) => void
  onReplace: (item: DailyPlanItem) => void
  onMove: (item: DailyPlanItem, direction: -1 | 1) => void
  onViewProduct: (productId: string) => void
  onAddReference: () => void
}) {
  const { t } = useTranslation()
  return <div className="daily-plan-list"><div className="daily-list-toolbar"><ActionButton className="button button-secondary" type="button" onClick={onSelectAll}>{t('m4.selectAll')}</ActionButton><span>{plan.items.length} / {plan.targetCount}</span></div>{plan.items.map((item, index) => <article className={`daily-plan-item readiness-${item.productionReadiness}`} key={item.id}>
    <label className="daily-select" title={t('m4.selected', { count: selected.size })}><input type="checkbox" checked={selected.has(item.id)} disabled={!isSelectable(item) || Boolean(busy)} onChange={() => onToggleSelected(item.id)} /><span /></label>
    <span className="daily-order">{String(index + 1).padStart(2, '0')}</span>
    <div className="daily-item-main"><div className="daily-item-title"><strong>{item.titleSeed}</strong>{item.locked ? <Lock size={13} /> : null}</div><div className="daily-item-tags"><span className={`readiness-badge readiness-${item.productionReadiness}`}>{t(`m4.readinessValues.${item.productionReadiness}`)}</span><span>{t(`m4.statusValues.${item.generationStatus}`)}</span>{item.publishStatus !== 'not_queued' ? <span className={`workflow-status workflow-${item.publishStatus}`}>{t(`m4.publishStatusValues.${item.publishStatus}`)}</span> : null}</div><dl><div><dt>{uiLabel("备注")}</dt><dd>{item.searchIntent}</dd></div></dl>{item.similarityWarning ? <p className="reference-required">{item.similarityWarningMessage === 'malformed_candidate' ? t('m4.malformedCandidateWarning') : t('m4.similarityWarning', { message: item.similarityWarningMessage ?? '' })}</p> : null}{item.lastErrorMessage ? <p className="image-error">{item.lastErrorMessage}</p> : null}</div>
    <div className="daily-item-actions"><ActionButton className="icon-button" type="button" disabled={Boolean(busy)} onClick={() => onLock(item)} title={t(item.locked ? 'm4.unlock' : 'm4.lock')}>{item.locked ? <LockOpen size={15} /> : <Lock size={15} />}</ActionButton><ActionButton className="icon-button" type="button" disabled={Boolean(busy)} onClick={() => onEdit(item)} title={t('common.edit')}><Pencil size={15} /></ActionButton><ActionButton className="icon-button" type="button" disabled={Boolean(busy) || item.locked || item.generationStatus !== 'planned'} onClick={() => onReplace(item)} title={t('m4.replace')}><RefreshCw size={15} /></ActionButton><ActionButton className="icon-button" type="button" disabled={Boolean(busy) || index === 0} onClick={() => onMove(item, -1)} title={t('m4.moveUp')}><ArrowUp size={15} /></ActionButton><ActionButton className="icon-button" type="button" disabled={Boolean(busy) || index === plan.items.length - 1} onClick={() => onMove(item, 1)} title={t('m4.moveDown')}><ArrowDown size={15} /></ActionButton>{item.productId ? <ActionButton className="icon-button" type="button" onClick={() => onViewProduct(item.productId!)} title={t('m4.viewProduct')}><ExternalLink size={15} /></ActionButton> : null}{item.productionReadiness === 'needs_reference' ? <ActionButton className="icon-button" type="button" onClick={onAddReference} title={t('m4.needsReferenceHint')}><ImagePlus size={15} /></ActionButton> : null}<ActionButton className="icon-button danger" type="button" disabled={Boolean(busy) || item.locked || item.generationStatus !== 'planned'} onClick={() => onDelete(item)} title={t('common.delete')}><Trash2 size={15} /></ActionButton></div>
  </article>)}</div>
}

function isSelectable(item: DailyPlanItem) { return item.generationStatus === 'planned' && item.similarityWarningMessage !== 'malformed_candidate' && !['manual_only', 'blocked'].includes(item.productionReadiness) }
