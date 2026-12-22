import { Button } from '../../components/GlassControls'
import {label as uiLabel} from '../../web/siteLocale'
import {useEffect,useRef,useState} from 'react'
import { Alert, Checkbox, Select, Tag } from 'antd'
import {useWorkbenchAccount} from '../billing/WorkbenchBilling'
import {QuoteAmount,Settlement} from '../billing/TaskAmounts'
import {validateAuthoritativeQuote,unresolved} from '../billing/taskQuote'
import {statusLabel,walletRequest,type Task,type TaskAccessEntry} from '../billing/wallet'
import {platformRequest,platformTransport,safeError} from './api'
const labels:Record<string,string>={
  demand:'评论需求分类与意向分析',topics:'热点主题总结',keywords:'关键词扩展',
  advice:'人工获客建议',title:'AI 标题优化',tags:'话题标签推荐',
}
type Props={target:string;kinds?:string[]}
type Intent={key:string;kind:string;target:string;expiresAt?:string;taskId?:string}
const terminal=(task:Task)=>['settled','succeeded','refunded','failed','cancelled'].includes(task.status)

async function readOriginal(intent:Intent){
  const {entries}=await platformRequest<{entries:Task[]}>({action:'analyses',target:intent.target,key:intent.key})
  if(!Array.isArray(entries) || entries.length>1 || (entries.length && !entries[0]?.id)
     || (intent.taskId && entries[0]?.id!==intent.taskId)){
    throw new Error('未能确认原任务状态，请稍后刷新原任务。')
  }
  return entries[0]
}

function refreshWallet(){
  window.dispatchEvent(new Event('billing-task-changed'))
  if(platformTransport()) window.dispatchEvent(new Event('zs-wallet-changed'))
}

export default function Analysis(props:Props){
  const {snapshot,loading}=useWorkbenchAccount(props.target,platformTransport()?.wallet)
  const [fallback,setFallback]=useState('')
  useEffect(()=>{
    setFallback('')
    if(loading || snapshot)return
    let active=true
    const web=platformTransport()
    const lookup=web ? web.requestScope() : platformRequest<string>({action:'request_scope'})
    void lookup.then(id=>{if(active && typeof id==='string')setFallback(id)}).catch(()=>{})
    return()=>{active=false}
  },[snapshot,loading])
  const scope=snapshot?.requestScope || fallback
  return <AnalysisForm {...props} key={JSON.stringify([scope,props.target])} scope={scope} billing={snapshot} loading={loading}/>
}

function AnalysisForm({target,kinds=['demand'],billing,loading,scope}:Props & {scope:string;billing:ReturnType<typeof useWorkbenchAccount>['snapshot'];loading:boolean}){
  const [recent,setRecent]=useState<Task[]>([])
  const [original,setOriginal]=useState<{task:Task;revision:number}|null>(null)
  const tasks=original ? [original.task,...recent.filter(t=>t.id!==original.task.id)] : recent
  const [kind,setKind]=useState(kinds[0]!)
  const [consent,setConsent]=useState(false)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [revision,setRevision]=useState(0)
  const [loaded,setLoaded]=useState(false)
  const locked=useRef(false)
  const ready=!!billing?.requestScope && !loading
  const storageKey=JSON.stringify(['zs-analysis',scope,target])
  const [intent,setIntent]=useState<Intent|null>(()=>{
    try{
      const saved=JSON.parse(localStorage.getItem(storageKey)??'null') as Intent|null
      if(!scope || !saved || saved.target!==target || !kinds.includes(saved.kind) ||
         !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(saved.key))return null
      return saved
    }catch{return null}
  })
  const [quote,setQuote]=useState<{signature:string;entry:TaskAccessEntry;key:string}|null>(null)
  const signature=JSON.stringify([target,kind,consent,revision,billing?.requestScope,billing?.taskAccess?.text_chat?.ruleVersion])
  const current=quote?.signature===signature ? quote : null
  const pending=tasks.some(t=>unresolved(t.status))
  const canAnalyze=ready && loaded && !pending && !intent && consent && validateAuthoritativeQuote(current?.entry,'text_chat',billing).ok
  const mounted=useRef(true)
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])

  useEffect(()=>{
    let active=true
    let timer:ReturnType<typeof setTimeout>
    let polling=false
    async function refresh(){
      try{
        const r=await platformRequest<{entries?:Task[]}>({action:'analyses',target})
        if(!active)return
        const list=Array.isArray(r?.entries)?r.entries:[]
        setRecent(list)
        setLoaded(true)
        if(list.some(t=>t.id!==original?.task.id && unresolved(t.status)&&t.status!=='pending_reconciliation')){
          polling=true
          timer=setTimeout(refresh,2000)
        }else if(polling)refreshWallet()
      }catch(e){if(active)setError(safeError(e))}
    }
    void refresh()
    return()=>{active=false;clearTimeout(timer)}
  },[target,revision,original?.task.id])

  // The latest 20 analyses may omit this task. Only an exact read can release its key.
  useEffect(()=>{
    if(!intent?.taskId)return
    const confirmed=intent
    let active=true
    let timer:ReturnType<typeof setTimeout>
    function poll(task:Task){
      if(unresolved(task.status) && task.status!=='pending_reconciliation'){
        timer=setTimeout(check,2000)
      }
    }
    async function check(){
      try{
        const task=await readOriginal(confirmed)
        if(!active || !task)return
        setOriginal({task,revision})
        if(terminal(task)){
          clearIntent(confirmed.key)
          setIntent(null)
          refreshWallet()
        }else poll(task)
      }catch(e){if(active)setError(safeError(e))}
    }
    if(original && original.task.id===confirmed.taskId && original.revision===revision)poll(original.task)
    else void check()
    return()=>{active=false;clearTimeout(timer)}
  },[intent,revision])

  useEffect(()=>{
    setQuote(null)
    if(!ready || !consent || !loaded || intent || pending)return
    let active=true
    const key=crypto.randomUUID()
    void platformRequest<TaskAccessEntry>({action:'analyze',target,kind,key,consent,quoteOnly:true})
      .then(entry=>{
        if(!active)return
        setQuote({signature,entry,key})
        if(!validateAuthoritativeQuote(entry,'text_chat',billing).ok)setError('报价不可用，请核对额度并刷新。')
      })
      .catch(e=>{if(active)setError(safeError(e))})
    return()=>{active=false}
  },[signature,ready,loaded,pending,intent])

  function refresh(){
    setLoaded(false)
    setQuote(null)
    setRevision(v=>v+1)
    refreshWallet()
  }
  function clearIntent(key:string){
    const saved=JSON.parse(localStorage.getItem(storageKey)??'null') as Intent|null
    if(saved?.key===key)localStorage.removeItem(storageKey)
  }
  function accept(request:Intent,task:Task){
    const confirmed=terminal(task)?null:{...request,taskId:task.id}
    const saved=JSON.parse(localStorage.getItem(storageKey)??'null') as Intent|null
    if(saved?.key===request.key){
      if(confirmed)localStorage.setItem(storageKey,JSON.stringify(confirmed))
      else localStorage.removeItem(storageKey)
    }
    if(!mounted.current)return
    setOriginal({task,revision})
    setIntent(confirmed)
    setConsent(false)
    setKind(request.kind)
    // Refreshing an unavailable wallet would remount the fallback scope and repeat the lookup.
    if(ready)refreshWallet()
  }
  async function recover(intent:Intent){
    if(locked.current || !scope)return
    locked.current=true
    setBusy(true)
    setError('')
    // An empty read begun before expiry cannot exclude a later acceptance.
    const expired=!!intent.expiresAt && Date.parse(intent.expiresAt)<=Date.now()
    try{
      const task=await readOriginal(intent)
      if(!mounted.current)return
      if(task){
        accept(intent,task)
        return
      }
      if(!expired){
        setError('暂未查到原任务，提交结果待确认，请稍后再查。')
        return
      }
      clearIntent(intent.key)
      setIntent(null)
      setConsent(false)
      setKind(intent.kind)
      setError('原报价已过期，尚未查到原任务。请重新授权、核价并确认。')
      refresh()
    }catch(e){if(mounted.current)setError(safeError(e))}
    finally{locked.current=false;if(mounted.current)setBusy(false)}
  }
  async function submit(intent:Intent,quoteId:string){
    if(locked.current)return
    locked.current=true
    setBusy(true)
    setError('')
    try{
      const saved=localStorage.getItem(storageKey)
      if(saved){
        setIntent(JSON.parse(saved))
        setError('已有待确认请求，请先查询原任务。')
        return
      }
      localStorage.setItem(storageKey,JSON.stringify(intent))
      const result=await platformRequest<Task>({action:'analyze',target,kind:intent.kind,key:intent.key,consent:true,quoteId})
      if(!result?.id)throw new Error('任务状态未确认。')
      accept(intent,result)
    }catch(e){
      if(!mounted.current)return
      const failure=e as {code?:string;status?:number;httpStatus?:number;http_status?:number}
      const stale=['quote_stale','quote_required','BILLING_QUOTE_STALE'].includes(failure.code??'')
      const status=failure.status??failure.httpStatus??failure.http_status
      if(stale || [400,401,402,403,404,422,429].includes(status??0)){
        clearIntent(intent.key)
        setIntent(null)
        if(!stale)setConsent(false)
        setError(stale?'报价已更新，请核对后重新确认。':safeError(e))
        refresh()
      }else{
        setIntent(intent)
        setError('提交结果未确认，请按原请求查询。')
      }
    }finally{locked.current=false;if(mounted.current)setBusy(false)}
  }
  async function cancel(id:string){
    if(locked.current)return
    locked.current=true
    setBusy(true)
    try{
      const web=platformTransport()
      if(web)await web.cancel(id)
      else await walletRequest({action:'cancel',id})
      if(mounted.current)refresh()
    }catch(e){if(mounted.current)setError(safeError(e))}
    finally{locked.current=false;if(mounted.current)setBusy(false)}
  }
  function start(){
    if(!canAnalyze||!current?.entry.quoteId)return
    if(!validateAuthoritativeQuote(current.entry,'text_chat',billing).ok){
      setError('报价已过期，请核对新报价。')
      refresh()
      return
    }
    void submit({target,kind,key:current.key,expiresAt:current.entry.expiresAt??undefined},current.entry.quoteId)
  }
  return <section className="platform-analysis">
    <h3>账户 AI 分析</h3>
    {!ready && <Alert type="info" title={loading?"正在刷新钱包":"钱包暂不可用，请刷新后再分析。"}/>}
    <QuoteAmount quote={ready?current?.entry:undefined}/>
    <Select aria-label="分析类型" disabled={busy||!!intent} value={intent?.kind??kind} onChange={setKind}
      options={kinds.map(k=>({value:k,label:labels[k]}))}/>
    <Checkbox disabled={!ready||busy||!!intent} checked={consent} onChange={e=>setConsent(e.target.checked)}>
      允许将选中内容发送至账户 AI 服务，结果由我审核
    </Checkbox>
    <Button disabled={busy||!canAnalyze} onClick={start}>开始分析</Button>
    {intent && !intent.taskId && <Button disabled={busy} onClick={()=>void recover(intent)}>按原请求查询</Button>}
    {intent?.taskId && !tasks.some(t=>t.id===intent.taskId) && <small>任务 {intent.taskId} · 状态待确认</small>}
    <Button disabled={busy} onClick={()=>{setError('');refresh()}}>刷新状态与原任务</Button>
    {error&&<Alert role="alert" type="error" title={error}/>}
    {tasks.map(t=><article key={t.id}>
      <Tag>{statusLabel(t.status)}</Tag><Settlement task={t}/>
      <small>{t.status!=='pending_reconciliation' && <>任务 {t.id} · </>}规则 {t.ruleVersion}</small>
      {t.result?.simulated&&<Tag color="orange">{uiLabel("预览结果")}</Tag>}
      {t.result?.text&&<pre>{t.result.text}</pre>}
      <small>{uiLabel("模型")} {t.result?.model??'UNKNOWN'} · Token {t.result?.usage?JSON.stringify(t.result.usage):'UNKNOWN'}</small>
      {['reserved','submitted'].includes(t.status)&&<Button disabled={busy} onClick={()=>void cancel(t.id)}>{uiLabel("请求取消")}</Button>}
    </article>)}
  </section>
}
