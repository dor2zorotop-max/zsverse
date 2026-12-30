import {useSyncExternalStore} from 'react'
import type {Snapshot} from '../features/billing/wallet'

export type ToastKind = 'success' | 'info' | 'warning' | 'error' | 'welcome'
export type Notice = {id:number; message:string; kind:ToastKind; duration:number}

const DURATIONS: Record<ToastKind, number> = {
  success: 3000,
  info: 3500,
  warning: 4500,
  error: 5500,
  welcome: 6000,
}

let entries:Notice[]=[]
let sequence=0
const listeners=new Set<()=>void>()
const emit=()=>listeners.forEach(fn=>fn())

export function dismissToast(id?:number) {
  entries=id===undefined?[]:entries.filter(item=>item.id!==id)
  emit()
}

export function notify(message:string,kind:ToastKind='success',customDuration?:number) {
  if(!message) return
  const existing = entries.find(item => item.message === message && item.kind === kind)
  const duration = customDuration && customDuration > 0 ? customDuration : DURATIONS[kind]
  if (existing) {
    if (kind === 'welcome') return
    entries = entries.map(item => item === existing ? { ...item, id: ++sequence, duration } : item)
  } else {
    if (entries.length >= 12) {
      const oldest = entries.find(item => item.kind !== 'welcome') ?? entries[0]
      entries = entries.filter(item => item !== oldest)
    }
    const next = {id: ++sequence, kind, message, duration}
    entries = [...entries, next]
  }
  emit()
}

const subscribe=(listener:()=>void)=>{listeners.add(listener);return ()=>{listeners.delete(listener)}}
export function useToast(){return useSyncExternalStore(subscribe,()=>entries)}

export function visibleNotices(items: Notice[]) {
  return items.slice(-3)
}

const sessionOnly = new Set<string>()
export function notifyOnce(key:string, message:string, kind:ToastKind='success'){
  if (sessionOnly.has(key)) return
  try {
    if (localStorage.getItem(key)) return
    localStorage.setItem(key,'1')
  } catch {
    sessionOnly.add(key)
  }
  notify(message,kind)
}

export function announceWelcome(wallet:Pick<Snapshot,'ledger'|'welcomeCredits'|'email'>){
  const grant=wallet.ledger?.entries.find(e=>e.ruleVersion==='welcome-50-v1' && e.source==='promotion' && e.kind==='promotion' && e.deltaAvailable===50 && e.status==='posted')
  if(!grant?.id || typeof wallet.welcomeCredits!=='number' || wallet.welcomeCredits<=0)return
  const key='zsverse-welcome-seen:'+grant.id
  notifyOnce(key,grant.id,'welcome')
}
