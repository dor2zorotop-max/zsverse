import {post} from './api'

type Proof = {ticket:string;randstr:string}
type Callback = (response:Proof & {ret:number})=>void
declare global {
  interface Window {TencentCaptcha?:new (app:string,callback:Callback,options:{userLanguage:string;aidEncryptedType:'gcm';aidEncrypted:string})=>{show():void;destroy?():void}}
}
let loading: Promise<void> | undefined
function loadWidget() {
  if (window.TencentCaptcha) return Promise.resolve()
  return loading ??= new Promise<void>((resolve,reject)=>{
    const script=document.createElement('script')
    const fail=()=>{clearTimeout(timer);script.remove();loading=undefined;reject(new Error('CAPTCHA unavailable'))}
    const timer=window.setTimeout(fail,8000)
    script.src='https://turing.captcha.qcloud.com/TCaptcha.js'
    script.onerror=fail
    script.onload=()=>{clearTimeout(timer);window.TencentCaptcha?resolve():fail()}
    document.head.append(script)
  })
}

export async function registrationProof(language:string,email:string) {
  const res=await fetch('/v1/auth/captcha/status',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email}),credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(5000)})
  if(!res.ok) throw new Error(language==='zh-CN'?'无法读取注册验证状态。':'Registration verification is unavailable.')
  const config=await res.json()
  if(config.enabled===false) return undefined
  if(typeof config.appId!=='string'||!/^\d+$/.test(config.appId)||config.aidEncryptedType!=='gcm'||!config.aidEncrypted) throw new Error(language==='zh-CN'?'人机验证尚未配置。':'Registration verification is not configured.')
  await loadWidget()
  return new Promise<Proof>((resolve,reject)=>{
    const fail=()=>reject(new Error(language==='zh-CN'?'请重新完成人机验证。':'Please complete verification again.'))
    const widget=new window.TencentCaptcha!(config.appId,(result)=>{
      clearTimeout(timer)
      if(result.ret===0 && result.ticket && result.randstr) resolve({ticket:result.ticket,randstr:result.randstr})
      else fail()
    },{userLanguage:language==='zh-CN'?'zh-cn':'en',aidEncryptedType:'gcm',aidEncrypted:config.aidEncrypted})
    const timer=window.setTimeout(()=>{widget.destroy?.();fail()},120000)
    widget.show()
  })
}

export async function emailReceipt(language:string,email:string,purpose:'verify'|'reset') {
  const captcha=await registrationProof(language,email)
  if (!captcha) return undefined
  const {receipt}=await post<{receipt:string}>('/v1/auth/captcha/email',{email,purpose,captcha})
  return receipt
}
