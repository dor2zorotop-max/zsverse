import { ActionButton } from '../components/GlassControls'
import { useState } from 'react'
import { Settlement } from '../features/billing/TaskAmounts'
import { unresolved } from '../features/billing/taskQuote'
import { statusLabel, walletRequest, type Task } from '../features/billing/wallet'

export function DesktopTask({ task, acceptedId, onResolved }: {task?:Task; acceptedId?:string; onResolved?:()=>void}) {
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState(false)
  const [checked,setChecked] = useState<Task>()
  const id = acceptedId ?? task?.id
  if (!id) return null
  const record = checked?.id===id && (!task || unresolved(task.status)) ? checked : task?.id===id ? task : undefined
  async function refresh(id:string) {
    setBusy(true)
    setError(false)
    try {
      const result=await walletRequest<Task>({action:'task_status', id})
      if(result.id!==id) throw new Error('任务编号不一致')
      setChecked(result)
      if(['settled','succeeded','failed','refunded'].includes(result.status)) onResolved?.()
      window.dispatchEvent(new Event('billing-task-changed'))
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  return <div className="chat-task-status">
    {acceptedId && <div>任务已受理，待查询原单 {acceptedId}</div>}
    {record && <>{statusLabel(record.status)}<Settlement task={record}/></>}
    {(acceptedId || unresolved(record?.status)) && <ActionButton type="button" disabled={busy} onClick={()=>void refresh(id)}>查询原任务</ActionButton>}
    {error && <span role="alert">查询未完成，请在使用记录核对原任务。</span>}
  </div>
}
