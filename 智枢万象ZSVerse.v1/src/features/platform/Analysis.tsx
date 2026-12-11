import {label as uiLabel} from '../../web/siteLocale'
import {useEffect,useRef,useState} from 'react'
import {Alert,Button,Checkbox,Select,Tag} from 'antd'
import {WorkbenchBilling,useWorkbenchBilling} from '../billing/WorkbenchBilling'
import {taskCredits,statusLabel,walletRequest,type Task} from '../billing/wallet'
import {platformRequest,safeError} from './api'
export default function Analysis({target,kinds=['demand']}:{target:string;kinds?:string[]}) {
 const [tasks,setTasks]=useState<Task[]>([]),[kind,setKind]=useState(kinds[0]!),[consent,setConsent]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const [revision,setRevision]=useState(0)
 const key=useRef(crypto.randomUUID()),locked=useRef(false)
 const billing=useWorkbenchBilling(target), rule=billing?.catalog.pricing.find(p=>p.operation==='text_chat')
 const canAnalyze = billing?.aiAcceptance ? (billing.aiAcceptance.text_chat ?? 0) > 0 : !!rule && !!billing && taskCredits(billing,'text_chat') >= rule.reserve
 useEffect(()=>{let active=true;let timer:ReturnType<typeof setTimeout>;const refresh=async()=>{try{const r=await platformRequest<{entries:Task[]}>({action:'analyses',target});if(active){setTasks(r.entries);window.dispatchEvent(new Event('billing-task-changed'));if(r.entries.some(t=>['reserved','submitted','cancel_requested'].includes(t.status)))timer=setTimeout(refresh,2000)}}catch(e){if(active)setError(safeError(e))}};void refresh();return()=>{active=false;clearTimeout(timer)}},[target,busy,revision])
 async function start(){if(locked.current)return;locked.current=true;setBusy(true);setError('');try{await platformRequest({action:'analyze',target,kind,key:key.current,consent});key.current=crypto.randomUUID();window.dispatchEvent(new Event('billing-task-changed'))}catch(e){setError(safeError(e))}finally{locked.current=false;setBusy(false)}}
 const labels:Record<string,string>={demand:'评论需求分类与意向分析',topics:'热点主题总结',keywords:'关键词扩展',advice:'人工获客建议',title:'AI 标题优化',tags:'话题标签推荐'}
 return <section className="platform-analysis"><h3>账户 AI 分析</h3><WorkbenchBilling snapshot={billing} operation="text_chat"/>{!billing&&<Alert type="info" title="请先连接账户服务，未确认余额时不能开始 AI 分析。"/>}<Select aria-label="分析类型" value={kind} onChange={setKind} options={kinds.map(k=>({value:k,label:labels[k]}))}/><Checkbox checked={consent} onChange={e=>setConsent(e.target.checked)}>允许将选中内容发送至账户 AI 服务；不发送公开昵称，结果由我审核</Checkbox><Button disabled={busy||!consent||!canAnalyze||tasks.some(t=>['reserved','submitted','cancel_requested'].includes(t.status))} onClick={()=>void start()}>开始分析</Button>{error&&<Alert role="alert" type="error" title={error}/>}
 {tasks.map(t=><article key={t.id}><Tag>{statusLabel(t.status)}</Tag><span>冻结 {t.reserved} / 实际结算 {t.settled} Credits</span><small>任务 {t.id} · 规则 {t.ruleVersion}</small>{t.result?.simulated&&<Tag color="orange">{uiLabel("预览结果")}</Tag>}{t.result?.text&&<pre>{t.result.text}</pre>}<small>{uiLabel("模型")} {t.result?.model??'UNKNOWN'} · Token {t.result?.usage?JSON.stringify(t.result.usage):'UNKNOWN'}</small>{['reserved','submitted','cancel_requested'].includes(t.status)&&<Button onClick={async()=>{try{await walletRequest({action:'cancel',id:t.id});setRevision(v=>v+1);window.dispatchEvent(new Event('billing-task-changed'))}catch(e){setError(safeError(e))}}}>{uiLabel("请求取消")}</Button>}</article>)}
 </section>
}
