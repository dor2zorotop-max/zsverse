import { Button } from '../components/GlassControls'
import {useState} from 'react'

import {BrandMark} from '../components/BrandMark'
import {registrationProof} from './registrationCaptcha'

export function DesktopCaptcha({params}:{params:URLSearchParams}) {
  const [state,setState]=useState<'idle'|'busy'|'done'|'failed'>('idle')
  const email=params.get('email')||'', binding=params.get('binding')||'', purpose=params.get('purpose')||''
  const zh=params.get('language')!=='en-US'
  const actions:Record<string,string>={register:zh?'注册账户':'Create an account',verify:zh?'验证邮箱':'Verify email',reset:zh?'找回密码':'Reset password'}
  const valid=Object.hasOwn(actions,purpose) && /^[a-f0-9]{64}$/.test(binding) && email.length<=254 && /^[^\s@]+@[^\s@]+$/.test(email)
  async function verify(){
    setState('busy')
    try {
      const captcha=await registrationProof(zh?'zh-CN':'en-US',email)
      if(!captcha) throw new Error()
      const response=await fetch('/v1/auth/captcha/email',{method:'POST',credentials:'omit',redirect:'error',cache:'no-store',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({email,purpose,desktop_binding:binding,captcha}),signal:AbortSignal.timeout(12000)})
      const result=await response.json() as {approved?:boolean;receipt?:string}
      if(!response.ok || result.approved!==true) throw new Error()
      setState('done')
    } catch {setState('failed')}
  }
  return <main className="zv-gate" lang={zh?'zh-CN':'en-US'}><section className="zv-auth-form">
    <BrandMark variant="mark" size={48} /><h1>{valid?actions[purpose]:(zh?'验证链接无效':'Invalid verification link')}</h1>
    {valid && <><p>{email}</p>{state==='done'?<p role="status">{zh?'验证完成。请回到 Windows 客户端继续。':'Verified. Return to the Windows app to continue.'}</p>:
    <><Button type="primary" loading={state==='busy'} onClick={()=>void verify()}>{zh?'完成人机验证':'Verify now'}</Button>
      {state==='failed'&&<p role="alert">{zh?'验证未完成，请重试。':'Verification did not complete. Try again.'}</p>}</>}</>}
  </section></main>
}
