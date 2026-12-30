import { label as uiLabel, readLanguage } from '../../web/siteLocale'
import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { checkedSnapshot, taskCredits, type Snapshot } from './wallet'
import { creditsLabel } from './Presentation'
import { blockedReasonMessage, normalizeBlockedReason } from '../../components/BillingErrorNotice'
import { dismissToast } from '../../mvp/toast'

export function useWorkbenchBilling(refreshKey: unknown, load?:()=>Promise<Snapshot>) {
 return useWorkbenchAccount(refreshKey,load).snapshot
}

export function useWorkbenchAccount(refreshKey: unknown,load?:()=>Promise<Snapshot>) {
 const [loading,setLoading]=useState(true)
 const [cloud,setCloud]=useState(false)
 const [snapshot,setSnapshot]=useState<Snapshot|null>(null)
 useEffect(()=>{let active=true,revision=0
  const refresh=async()=>{
   const current=++revision
   setLoading(true)
   if(refreshKey==='image-workbench')setSnapshot(null)
   try{
    let value:Snapshot|null=null
    if(load){
     value=await load()
    }else{
     const status=await invoke<{status:string;testMode:boolean}>('billing_status')
     if(active&&current===revision)setCloud(status.status==='connected_cloud')
     if((status.status==='connected_test' && status.testMode) || (status.status==='connected_cloud' && !status.testMode)){
      value=checkedSnapshot(await invoke('billing_snapshot'))
     }
    }
    if(active&&current===revision)setSnapshot(value)
   }catch{if(active&&current===revision)setSnapshot(null)}
   finally{if(active&&current===revision)setLoading(false)}
  }
  void refresh()
  window.addEventListener('billing-task-changed',refresh)
  const clear = () => {
   ++revision
   setSnapshot(null)
   dismissToast()
   setCloud(false)
   void refresh()
  }
  window.addEventListener('billing-identity-changed',clear)
  if(refreshKey==='workspace')window.addEventListener('focus',refresh)
  return()=>{
   active=false
   window.removeEventListener('billing-task-changed',refresh)
   window.removeEventListener('billing-identity-changed',clear)
   window.removeEventListener('focus',refresh)
  }
 },[refreshKey,load])
 return {snapshot,cloud,loading}
}

export function WorkbenchBilling({snapshot,operation}:{snapshot:Snapshot|null;operation:string}) {
 if(!snapshot)return null
 const access = snapshot.taskAccess?.[operation]
 if (access) {
  if (access.source === 'acceptance') {
   const left = access.remainingCalls ?? 0
   return <div className="wallet-callout" role="status"><strong>任务额度</strong><p>当前验收授权剩余 {left} 次{access.blockedReason ? ` · ${blockedReasonMessage(normalizeBlockedReason(access.blockedReason), readLanguage())}` : ''}</p></div>
  }
  const reasonText = access.blockedReason ? blockedReasonMessage(normalizeBlockedReason(access.blockedReason), readLanguage()) : ''
  return <div className="wallet-callout" role="status"><strong>任务额度</strong><p>可用 {creditsLabel(access.availableCredits)} Credits{reasonText ? ` · ${reasonText}` : ''}</p></div>
 }
 if (snapshot.aiAcceptance) return null
 if (snapshot.hostedCredits) {
  const available = taskCredits(snapshot, operation)
  const hostedAllowed = snapshot.hostedCredits.aiConsumptionEnabled && !snapshot.hostedCredits.pilotUsed && (snapshot.hostedCredits.commercial || operation === 'text_chat')
  const pending = hostedAllowed && snapshot.hostedCredits.available === null
  return <div className="wallet-callout" role="status"><strong>任务额度</strong><p>可用 {creditsLabel(available)} Credits{pending && ' · 支付宝额度待刷新'}</p></div>
 }
 const rule=snapshot.catalog.pricing.find(p=>p.operation===operation)
 return <div className="wallet-callout" role="status"><strong>{uiLabel("账户 AI 服务")}{snapshot.testMode ? " · 测试环境" : " · 云端"}</strong><p>{snapshot.testMode ? "当前由服务端生成模拟结果并记入测试账本，不调用真实 AI。" : "服务端核验账户额度并执行任务，结果与消耗保存到使用记录。"}</p><p>可用 {snapshot.credits.available} Credits · 本次预计冻结 {rule?.reserve??uiLabel("待确认")} · {rule?.usagePricing?'成功后按实际用量结算；超出冻结额或用量缺失时待核对':`成功结算 ${rule?.successCharge??'待确认'} Credits`}</p>{rule&&snapshot.credits.available<rule.reserve&&<p>额度不足，请到「Credits 钱包」补充额度后再提交。本次不会自动充值或重试。</p>}</div>
}
