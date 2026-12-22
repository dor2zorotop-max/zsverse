import { ActionButton } from '../../components/GlassControls'
import {label as uiLabel} from '../../web/siteLocale'
import { LoaderCircle, Save } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import type { DailyPlanItem, ManualPlanItemInput, ProductionReadiness, UpdatePlanItemInput } from '../../types'

export function DailyCandidateForm({ planId, item, busy, onSubmit }: { planId: string; item: DailyPlanItem | null; busy: boolean; onSubmit: (value: ManualPlanItemInput | UpdatePlanItemInput) => void }) {
  const [titleSeed, setTitleSeed] = useState(item?.titleSeed ?? '')
  const [note, setNote] = useState(item?.searchIntent ?? '')
  const productionReadiness: ProductionReadiness = item?.productionReadiness ?? 'ready'
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const topic = titleSeed.trim()
    const remark = note.trim() || topic
    const angle = item?.differentiationAngle?.trim() || '围绕主题整理可执行内容'
    if (item) onSubmit({ id: item.id, titleSeed: topic, searchIntent: remark, targetCustomer: '', differentiationAngle: angle, productionReadiness, locked: item.locked })
    else onSubmit({ planId, serviceType: 'store_poster', titleSeed: topic, searchIntent: remark, targetCustomer: '', differentiationAngle: angle, productionReadiness })
  }
  return <form className="daily-candidate-form" onSubmit={submit}><label><span>{uiLabel("主题")}</span><input required maxLength={240} value={titleSeed} onChange={(event) => setTitleSeed(event.target.value)} placeholder="例如：APP 定制" /></label><label><span>备注（可选）</span><textarea rows={3} maxLength={240} value={note} onChange={(event) => setNote(event.target.value)} placeholder="补充想法或内容方向" /></label><div className="form-actions"><ActionButton className="button button-primary" type="submit" disabled={busy}>{busy ? <LoaderCircle className="spin" size={16} /> : <Save size={16} />}{item ? '保存主题' : '加入今日候选计划'}</ActionButton></div></form>
}
