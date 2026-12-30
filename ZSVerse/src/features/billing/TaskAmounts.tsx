import type { Task, TaskAccessEntry } from './wallet'
import { readLanguage } from '../../web/siteLocale'

export function QuoteAmount({ quote: _quote }: { quote?: TaskAccessEntry | null }) {
  // #8: Keep live quoting silently enforced in background; hide technical pre-hold/estimate process banners.
  return null
}

export function Settlement({ task, showSettled = false }: { task: Pick<Task,'reserved'|'settled'|'status'|'id'>; showSettled?: boolean }) {
  const zh = readLanguage() === 'zh-CN'
  const pending = task.status === 'pending_reconciliation'
  if (pending) {
    return <div role="status" style={{overflowWrap:'anywhere', fontSize:13, lineHeight:1.6}}>
      {zh ? '结果待核对，请查询原任务，避免重复提交。' : 'Reconciliation pending. Check the original task.'} {task.id}
    </div>
  }
  if (!showSettled) return null
  return <div style={{overflowWrap:'anywhere', fontSize:13, lineHeight:1.6}}>
    {zh ? `实际结算 ${task.settled} Credits` : `Settled ${task.settled} Credits`}
  </div>
}
