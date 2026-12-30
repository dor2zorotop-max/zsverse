import { Button } from '../../components/GlassControls'
import {useEffect,useState,type ReactNode} from 'react'
import {notify} from '../../mvp/toast'
import { Input } from 'antd'
import {useSiteLanguage} from '../../web/siteLocale'

export type EmailCapability = {enabled:boolean; zh?:boolean; en?:boolean}
export const emailAvailable = (capability:EmailCapability | undefined,language:string) =>
  Boolean(capability?.enabled && capability[language==='en-US'?'en':'zh'])

export function EmailGate({load,children}:{load:()=>Promise<EmailCapability>;children:ReactNode}) {
  const {language,copy}=useSiteLanguage()
  const [capability,setCapability]=useState<EmailCapability>()
  const [failed,setFailed]=useState(false)
  const [attempt,setAttempt]=useState(0)
  useEffect(()=>{
    let active=true
    load().then(value=>{
      if(active)setCapability(value)
    }).catch(()=>{
      if(active)setFailed(true)
    })
    return ()=>{active=false}
  },[load,attempt])

  if(failed)return <Button htmlType="button" type="link" onClick={()=>{
    setFailed(false)
    setAttempt(previous=>previous+1)
  }}>{copy(['邮件服务状态加载失败，点击重试','Email status unavailable. Retry'])}</Button>
  return emailAvailable(capability,language)?children:null
}

export function EmailCode({reset,start,finish}:{
  reset?:boolean
  start:()=>Promise<{challengeId:string}>
  finish:(challengeId:string,code:string,password?:string)=>Promise<unknown>
}) {
  const {copy}=useSiteLanguage()
  const [challenge,setChallenge]=useState('')
  const [code,setCode]=useState('')
  const [password,setPassword]=useState('')
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  const [sentAt,setSentAt]=useState(0)
  const [now,setNow]=useState(Date.now)
  useEffect(()=>{
    if(!sentAt)return
    const timer=window.setInterval(()=>{
      const time=Date.now()
      setNow(time)
      if(time>=sentAt+300000){
        setCode('');setChallenge('');setSentAt(0)
        setNotice(copy(['验证码已过期，请重新申请。','Your code expired. Request another.']))
      }
    },1000)
    return ()=>window.clearInterval(timer)
  },[sentAt,copy])
  const wait=sentAt?Math.max(0,60-Math.floor((now-sentAt)/1000)):0
  async function submit(verify:boolean) {
    setBusy(true)
    setNotice('')
    try {
      if (verify) {
        await finish(challenge,code,reset?password:undefined)
        setChallenge('')
        setSentAt(0)
        setPassword('')
        const message=reset?copy(['密码已更新，请重新登录。','Password updated. Sign in again.']):copy(['邮箱已验证。','Email verified.'])
        setNotice(message);notify(message)
        if(!reset){
          window.dispatchEvent(new Event('zs-wallet-changed'))
          window.dispatchEvent(new Event('billing-task-changed'))
        }
      } else {
        const result=await start()
        setChallenge(result.challengeId)
        setNow(Date.now());setSentAt(Date.now())
        setNotice(copy(['若邮箱符合条件，请在 5 分钟内输入邮件中的验证码。','If eligible, enter the emailed code within 5 minutes.']))
      }
      setCode('')
    } catch (error) {
      const status=(error as {status?:number;httpStatus?:number})?.status??(error as {httpStatus?:number})?.httpStatus
      const message=status===429?copy(['请求过于频繁，请稍后重试。','Too many requests. Try again later.']):
        status===403?copy(['请重新完成人机验证。','Complete the security check again.']):
        verify?copy(['验证未完成，请检查验证码和有效期。','Verification failed. Check the code and its expiration.']):
        status===503?copy(['此邮箱的邮件服务暂不可用。','Email delivery is unavailable for this address.']):
        copy(['验证码申请未完成，请检查网络并重试。','Code request did not complete. Check your connection and retry.'])
      setNotice(message);notify(message,'error')
    } finally {setBusy(false)}
  }
  return <div className="zv-stack zs-email-code">
    <Button htmlType="button" disabled={busy||wait>0} onClick={()=>void submit(false)}>{wait?copy([`${wait} 秒后可重发`,`Resend in ${wait}s`]):challenge?copy(['重发验证码','Resend code']):reset?copy(['通过邮箱找回密码','Reset password by email']):copy(['验证邮箱','Verify email'])}</Button>
    {challenge && <>
      <label>{copy(['邮箱验证码','Email verification code'])}<Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))}/></label>
      {reset && <label>{copy(['新密码','New password'])}<Input.Password autoComplete="new-password" value={password} maxLength={128} onChange={e=>setPassword(e.target.value)}/></label>}
      <Button htmlType="button" disabled={busy||code.length!==6||(reset&&password.length<12)} onClick={()=>void submit(true)}>{copy(['确认','Confirm'])}</Button>
    </>}
    {notice && <span role="status">{notice}</span>}
  </div>
}
