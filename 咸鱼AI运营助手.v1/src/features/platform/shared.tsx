import { Button } from '../../components/GlassControls'
import {label as uiLabel} from '../../web/siteLocale'
import {useRef,useState} from 'react'
import { Alert } from 'antd'
import {safeError} from './api'
import './platform.css'
export function useAction(){
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');const lock=useRef(false)
 async function run(fn:()=>Promise<void>){if(lock.current)return;lock.current=true;setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(safeError(e))}finally{setBusy(false);lock.current=false}}
 return {busy,run,setNotice,feedback:<>{error&&<Alert role="alert" type="error" title={error}/>} {notice&&<Alert role="status" type="success" title={notice}/>}</>}
}
export function Pager({page,total,onChange}:{page:number;total:number;onChange:(n:number)=>void}){return <div className="platform-actions"><Button disabled={!page} onClick={()=>onChange(page-1)}>{uiLabel("上一页")}</Button><span>{uiLabel('第 {page} 页 · 共 {n} 条').replace('{page}',String(page+1)).replace('{n}',String(total))}</span><Button disabled={(page+1)*20>=total} onClick={()=>onChange(page+1)}>{uiLabel("下一页")}</Button></div>}
export const localDate=(value:string,end=false)=>value?new Date(value+(value.length===10?(end?'T23:59:59.999':'T00:00:00'):'')).toISOString():null
