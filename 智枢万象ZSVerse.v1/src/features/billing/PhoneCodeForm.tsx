import {label as uiLabel} from '../../web/siteLocale'
import { useState } from 'react'
import { Button, Input, message } from 'antd'

export type PhoneChallenge = { challengeId: string; expiresIn: number }
export type PhoneProof = { challengeId: string; code: string; currentPassword?: string; email?: string; password?: string }
export type PhoneAction = 'login' | 'register' | 'reset'

export function PhoneCodeForm({start, finish, binding = false, action = 'login'}: {
  start: (phone: string) => Promise<PhoneChallenge>
  finish: (proof: PhoneProof) => Promise<void>
  binding?: boolean
  action?: PhoneAction
}) {
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [email, setEmail] = useState('')
  const [challenge, setChallenge] = useState<{id:string; expires:number}>()
  const [busy, setBusy] = useState(false)
  const [hint, setHint] = useState('')
  const validPhone = /^(?:\+86)?1[3-9]\d{9}$/.test(phone.trim())
  const hasNewPassword = action==='register'||action==='reset'
  const validFields = (!binding||!!password) && (!hasNewPassword||password.length>=12)
    && (action!=='register'||/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))

  async function run(execute: () => Promise<void>) {
    if (busy) return
    setHint('')
    setBusy(true)
    try { await execute() }
    catch (error) {
      const value = error as {detail?: string; message?: string; status?: number; httpStatus?: number}
      const reason = value.status ?? value.httpStatus
      setHint(reason===401 ? '验证码或密码无效，或验证码已过期。' : reason===409&&action==='register'
        ? '邮箱或手机号已关联账户。请登录已有账户后管理绑定。'
        : value.detail ?? value.message ?? '暂时无法完成短信验证。')
    } finally { setBusy(false) }
  }

  return <div className="account-phone-form" style={{display:'grid',gap:10}}>
    <label>{uiLabel("手机号码")}<Input inputMode="tel" autoComplete="tel" value={phone} maxLength={14}
      onChange={event=>{setPhone(event.target.value);setChallenge(undefined);setCode('')}}/></label>
    <div style={{display:'flex',alignItems:'end',gap:8}}>
      <label style={{flex:1,minWidth:0}}>{uiLabel("短信验证码")}<Input inputMode="numeric" autoComplete="one-time-code" value={code}
        maxLength={6} onChange={event=>setCode(event.target.value.replace(/[^0-9]/g,''))}/></label>
      <Button disabled={!validPhone || busy} onClick={()=>void run(async()=>{
        const next=await start(phone.trim())
        setChallenge({id:next.challengeId,expires:Date.now()+next.expiresIn*1000})
        setCode('')
        setHint(binding||action==='register' ? '请查收验证码。' : '若手机号已绑定，将收到验证码。')
      })}>{challenge?uiLabel("重新获取"):uiLabel("获取验证码")}</Button>
    </div>
    {binding&&<label>{uiLabel("当前密码")}<Input.Password autoComplete="current-password" value={password} maxLength={200}
      onChange={event=>setPassword(event.target.value)}/></label>}
    {action==='register'&&<label>{uiLabel("账户邮箱")}<Input type="email" autoComplete="email" value={email} maxLength={254}
      onChange={event=>setEmail(event.target.value)}/></label>}
    {hasNewPassword&&<label>{uiLabel("新密码")}<Input.Password autoComplete="new-password" value={password} maxLength={128} placeholder={uiLabel("至少 12 个字符")}
      onChange={event=>setPassword(event.target.value)}/></label>}
    {hint&&<p role="status">{hint}</p>}
    <Button type="primary" loading={busy} disabled={!challenge || code.length!==6 || !validFields}
      onClick={()=>void run(async()=>{
        if (!challenge || challenge.expires<=Date.now()) { setHint('验证码已过期，请重新获取。'); return }
        await finish({challengeId:challenge.id,code,...(binding?{currentPassword:password}:{}),
          ...(action==='register'?{email:email.trim()}:{}),...(hasNewPassword?{password}:{})})
        setPassword('')
        setCode('')
        setChallenge(undefined)
        if (binding) void message.success('手机号已绑定。')
      })}>{binding?uiLabel("确认绑定"):action==='register'?uiLabel("注册并登录"):action==='reset'?uiLabel("重置密码"):uiLabel("验证码登录")}</Button>
  </div>
}
