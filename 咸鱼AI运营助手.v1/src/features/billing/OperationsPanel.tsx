import { ActionButton } from '../../components/GlassControls'
import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'

type Row = Record<string, unknown>
type View = Record<string, Row[]> & {finance?: Row}
const labels: Record<string,string>={accounts:'客户 Credits',ledger:'额度流水',liveCalls:'真实调用与未知成本',pricing:'功能计价',models:'模型与能力',limits:'预算限制',budgets:'预算占用',costs:'供应商成本',users:'用户权限',products:'套餐与订阅',campaigns:'活动配置',prizes:'奖池与库存',orders:'订单核对',tasks:'任务核对',refunds:'退款状态',audit:'操作审计'}
const call = <T,>(input: Record<string,unknown>) => invoke<T>('billing_admin_request',{input})
export function OperationsPanel(){
 const [data,setData]=useState<View>({}),[section,setSection]=useState('models'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[password,setPassword]=useState(''),[reauth,setReauth]=useState(''),[reason,setReason]=useState(''),[editor,setEditor]=useState<{kind:string;id:string;value:Row}|null>(null),[confirmed,setConfirmed]=useState(false)
 const load=()=>call<View>({action:'snapshot'}).then(setData)
 const run=async(action:()=>Promise<void>)=>{setBusy(true);setError('');try{await action()}catch(e){setError(typeof e==='object'&&e&&'detail' in e?String(e.detail):String(e))}finally{setBusy(false)}}
 useEffect(()=>{let active=true;call<View>({action:'snapshot'}).then(v=>{if(active)setData(v)}).catch(e=>{if(active)setError(String(e))});return()=>{active=false}},[])
 const [grantKey,setGrantKey]=useState('')
 const edit=(r:Row)=>{setConfirmed(false);setReason('');let kind='',id='',value:Row={};
 if(section==='accounts'){kind='grant';id=String(r.user_id);value={amount:100,days:30};setGrantKey(crypto.randomUUID())}
 if(section==='pricing'){kind='pricing';id=String(r.version);value={newVersion:`internal-${Date.now()}`,reserve:r.reserve,successCharge:r.success_charge}}
 if(section==='models'){kind='model';id=String(r.operation);value={provider:r.provider,model:r.model,profile:r.profile,inputMicros:r.input_micros,outputMicros:r.output_micros,imageMicros:r.image_micros,estimateMicros:r.estimate_micros,maxMicros:r.task_max_micros,enabled:r.enabled,priceVersion:r.price_version,evidence:r.evidence}}
 if(section==='limits'){kind='budget';id=String(r.scope);value={period:r.period,limitMicros:r.limit_micros}}
 if(section==='products'){kind='product';id=String(r.sku_version);value={newVersion:`test-${Date.now()}`,name:r.name,amountMinor:r.amount_minor,credits:r.credits,bonus:r.bonus_credits,days:r.validity_days}}
 if(section==='users'){kind='user';id=String(r.id);value={role:r.role,status:r.status}}
 if(section==='campaigns'){kind='campaign';id=String(r.id);value={status:r.status,endsAt:r.ends_at}}
 if(section==='prizes'){kind='prize';id=String(r.id);value={weight:r.weight,remaining:r.remaining??0,credits:r.credits}}
 if(section==='costs'){kind='reconcile';id=String(r.task_id);value={actualMicros:0}}
 if(kind)setEditor({kind,id,value})
 }
 const save=()=>run(async()=>{if(!editor||!confirmed||!reauth)throw Error('请先再次验证身份并确认变更');await call(editor.kind==='grant'?{action:'grant',id:editor.id,key:grantKey,...editor.value,reason,reauth}:editor.kind==='reconcile'?{action:'reconcile',id:editor.id,actual_micros:editor.value.actualMicros,reason,reauth}:{action:'change',...editor,reason,reauth});setEditor(null);await load()})
 return <section className="operations-panel"><h3>运营管理</h3><p>仅管理员可访问。测试规则与正式商业规则分离；金额以分、供应商预算以 USD 微单位记录。</p>
 {data.finance&&<section className="wallet-callout" aria-label="财务概览"><h4>调用与财务概览</h4><p>真实调用 {String(data.finance.liveCalls??'待查询')} 次 · 成本待核对 {String(data.finance.liveCallsWithUnknownCost??'待查询')} 次</p><p>服务商报告输入 Token：{String(data.finance.reportedInputTokens??'UNKNOWN')} · 输出 Token：{String(data.finance.reportedOutputTokens??'UNKNOWN')}</p><p>测试订单合计 {String(data.finance.testOrderAmountMinor??0)} 分，仅测试，不计为真实收入。真实收入与毛利尚不可核算；服务商成本 UNKNOWN。</p></section>}
 <div className="wallet-quick-actions"><label>管理员再次验证<input type="password" value={password} autoComplete="current-password" onChange={e=>setPassword(e.target.value)}/></label><ActionButton disabled={busy||!password} onClick={()=>void run(async()=>{const v=await call<{token:string}>({action:'reauth',password});setReauth(v.token);setPassword('')})}>验证管理权限</ActionButton><span>{reauth?'管理授权有效期5分钟':'修改前需再次验证'}</span><ActionButton disabled={busy} onClick={()=>void run(load)}>刷新运营数据</ActionButton></div>
 {error&&<p role="alert">{error}</p>}<nav className="wallet-tabs" aria-label="运营分类">{Object.entries(labels).map(([key,label])=><ActionButton key={key} aria-pressed={section===key} onClick={()=>{setSection(key);setEditor(null)}}>{label}</ActionButton>)}</nav>
 {editor&&<form className="wallet-record" onSubmit={e=>{e.preventDefault();void save()}}><h4>修改 {editor.kind} · {editor.id}</h4>{Object.entries(editor.value).map(([key,value])=><label key={key}>{key}{typeof value==='boolean'?<input type="checkbox" checked={value} onChange={e=>setEditor({...editor,value:{...editor.value,[key]:e.target.checked}})}/>:<input type={typeof value==='number'?'number':'text'} value={String(value??'')} onChange={e=>setEditor({...editor,value:{...editor.value,[key]:typeof value==='number'?Number(e.target.value):e.target.value}})}/>}</label>)}<label>变更依据<input value={reason} onChange={e=>setReason(e.target.value)} required minLength={5}/></label><label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>已核对修改，将保存审计记录</label><ActionButton type="submit" disabled={busy||!confirmed||!reauth}>确认保存配置</ActionButton><ActionButton type="button" onClick={()=>setEditor(null)}>取消编辑</ActionButton></form>}
 <div className="wallet-table-scroll"><table><thead><tr><th>记录</th><th>状态与数值</th><th>操作</th></tr></thead><tbody>{(Array.isArray(data[section])?data[section]:[]).map((r,i)=><tr key={String(r.id||r.task_id||r.operation||i)}><td>{String(r.name||r.email||r.operation||r.scope||r.id||r.task_id||i)}</td><td><details><summary>{String(r.state||r.status||r.action||r.model||r.limit_micros||'查看详情')}</summary><pre>{JSON.stringify(r,null,2)}</pre></details></td><td>{['accounts','models','limits','users','products','campaigns','prizes','costs','pricing'].includes(section)&&<ActionButton disabled={busy} onClick={()=>edit(r)}>{section==='costs'?'成本核对':'修改配置'}</ActionButton>}</td></tr>)}</tbody></table></div>
 {!data[section]?.length&&<p>暂无记录</p>}</section>
}
