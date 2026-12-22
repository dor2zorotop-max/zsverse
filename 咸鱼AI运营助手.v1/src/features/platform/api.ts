import type { Snapshot, Task } from '../billing/wallet'
import {label as uiLabel} from '../../web/siteLocale'
import { invoke } from '@tauri-apps/api/core'
export type Platform = 'xiaohongshu' | 'xianyu' | 'douyin'
export type Post = { id:string; platform:Platform; title:string; summary:string; url:string; keyword:string; sourceType:string; authorization:string; acquiredAt:string; publishedAt:string|null; likes:number|null; favorites:number|null; comments:number|null; heat:number|null; completeness:number }
export type Comment = {id:string; postId:string; commentId?:string; publicNickname:string; content:string; commentCreatedAt:string|null; sourcePostTitle:string; sourcePostUrl:string; platform:Platform; keyword:string; sourceType:string; authorization:string; acquiredAt:string; retentionUntil:string; demandCategory?:string; demandScore?:number|null; analysisSimulated?:boolean;demandEvidence?:string;demandSuggestion?:string;followupStatus?:string}
export type Criteria = {keywords:string[];platform:Platform|null;from:string|null;to:string|null;minComments:number|null;minFavorites:number|null;minLikes:number|null;sort:string;limit:number;weights:number[]}
export const defaultCriteria:Criteria={keywords:[],platform:null,from:null,to:null,minComments:null,minFavorites:null,minLikes:null,sort:'comments',limit:100,weights:[.5,.3,.2]}
export type Job={id:string;state:string;result_ids:string[];created_at:string;criteria:Criteria;source?:string;error_code?:string|null}
export type PlatformConnection={platform:Platform;loginUrl:string;connected:boolean|null}
export type Page<T>={entries:T[];total:number}
export type PublishRecord={id:string;state:string;manual_confirmation:boolean;created_at:string;document:{title:string;body:string;platform:Platform;draftId:string;tags:string;[key:string]:unknown}}
type PlatformTransport = {
  requestScope: () => Promise<string>
  wallet: () => Promise<Snapshot>
  cancel: (id:string) => Promise<Task>
  request: <T>(input: Record<string, unknown>) => Promise<T>
  open: (url: string) => Promise<void>
}
let browserTransport: PlatformTransport | undefined
export function configurePlatformTransport(transport: PlatformTransport) {
  browserTransport = transport
}
export const platformTransport=()=>browserTransport
export async function requestScope(): Promise<string> {
  if (browserTransport) return browserTransport.requestScope()
  try {
    const snap = await invoke<{ requestScope?: string }>('billing_snapshot')
    if (snap && typeof snap.requestScope === 'string' && snap.requestScope) return snap.requestScope
  } catch { /* fallback */ }
  return ''
}
export const platformRequest=<T,>(input:Record<string,unknown>)=>browserTransport
  ? browserTransport.request<T>(input) : invoke<T>('platform_request',{input})
export const openSource=(url:string)=>browserTransport
  ? browserTransport.open(url) : invoke<void>('platform_open_source',{url})
export const platformLabel=(p:string)=>p==='xianyu'?uiLabel('闲鱼'):p==='douyin'?uiLabel('抖音'):uiLabel('小红书')
export const metric=(n:number|null|undefined)=>n==null?'UNKNOWN':Number.isInteger(n)?String(n):n.toFixed(1)
export const followupLabels:Record<string,string>={pending:'待联系',contacted:'已联系',replied:'已回复',interested:'有合作意向',converted:'已成交',no_demand:'暂无需求',refused:'拒绝联系'}
export const publishLabels:Record<string,string>={draft:'草稿',review:'待审核',ready:'待发布',publishing:'发布中（人工）',published:'发布成功（人工确认）',failed:'发布失败（人工确认）',manual:'待人工处理'}
export const safeError=(e:unknown)=> (e as {code?:string}).code?.startsWith('BILLING')?'账户服务未就绪或请求被拒绝，请检查登录和 Credits；不会自动重试。':(e as {message?:string}).message||'操作未完成，请检查输入或服务连接。'
export const date=(s?:string|null)=>s?new Date(s).toLocaleString():'UNKNOWN'
