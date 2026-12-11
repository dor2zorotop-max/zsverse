import {label as uiLabel} from '../../web/siteLocale'
import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { checkedSnapshot, taskCredits, type Snapshot } from './wallet'
import { creditsLabel } from './Presentation'

export function useWorkbenchBilling(refreshKey: unknown) {
 const [snapshot,setSnapshot]=useState<Snapshot|null>(null)
 useEffect(()=>{let active=true,revision=0
  const refresh=async()=>{const current=++revision;try{const status=await invoke<{status:string;testMode:boolean}>('billing_status');if((status.status==='connected_test' && status.testMode) || (status.status==='connected_cloud' && !status.testMode)){const s=checkedSnapshot(await invoke('billing_snapshot'));if(active&&current===revision)setSnapshot(s)}else if(active&&current===revision)setSnapshot(null)}catch{if(active&&current===revision)setSnapshot(null)}}
  void refresh();window.addEventListener('billing-task-changed',refresh)
  return()=>{active=false;window.removeEventListener('billing-task-changed',refresh)}
 },[refreshKey])
 return snapshot
}
export function WorkbenchBilling({snapshot,operation}:{snapshot:Snapshot|null;operation:string}) {
 if(!snapshot)return null
 if (snapshot.aiAcceptance) return null
 if (snapshot.hostedCredits) {
  const available = taskCredits(snapshot, operation)
  const pending = operation === 'text_chat' && snapshot.hostedCredits.aiConsumptionEnabled && snapshot.hostedCredits.available === null
  return <div className="wallet-callout" role="status"><strong>任务额度</strong><p>可用 {creditsLabel(available)} Credits{pending && ' · 支付宝额度待刷新'}</p></div>
 }
 const rule=snapshot.catalog.pricing.find(p=>p.operation===operation)
 return <div className="wallet-callout" role="status"><strong>{uiLabel("账户 AI 服务")}{snapshot.testMode ? " · 测试环境" : " · 云端"}</strong><p>{snapshot.testMode ? "当前由服务端生成模拟结果并记入测试账本，不调用真实 AI。" : "服务端核验账户额度并执行任务，结果与消耗保存到使用记录。"}</p><p>可用 {snapshot.credits.available} Credits · 本次预计冻结 {rule?.reserve??uiLabel("待确认")} · {rule?.usagePricing?'成功后按实际用量结算；超出冻结额或用量缺失时待核对':`成功结算 ${rule?.successCharge??'待确认'} Credits`}</p>{rule&&snapshot.credits.available<rule.reserve&&<p>额度不足，请到「Credits 钱包」补充额度后再提交。本次不会自动充值或重试。</p>}</div>
}
