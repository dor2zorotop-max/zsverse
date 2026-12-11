import {useState} from 'react'
import {Button, Input} from 'antd'
import {useSiteLanguage} from '../../web/siteLocale'

export type EmailCapability = {enabled:boolean; zh?:boolean; en?:boolean}
export const emailAvailable = (capability:EmailCapability | undefined,language:string) =>
  Boolean(capability?.enabled && capability[language==='en-US'?'en':'zh'])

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
  async function submit(verify:boolean) {
    setBusy(true)
    setNotice('')
    try {
      if (verify) {
        await finish(challenge,code,reset?password:undefined)
        setChallenge('')
        setPassword('')
        setNotice(reset?copy(['密码已更新，请重新登录。','Password updated. Sign in again.']):copy(['邮箱已验证。','Email verified.']))
      } else {
        const result=await start()
        setChallenge(result.challengeId)
        setNotice(copy(['若邮箱符合条件，请在 5 分钟内输入邮件中的验证码。','If eligible, enter the emailed code within 5 minutes.']))
      }
      setCode('')
    } catch {
      setNotice(verify?copy(['验证未完成，请检查验证码和有效期。','Verification failed. Check the code and its expiration.']):copy(['暂时无法申请验证码，请稍后重试。','Unable to request a code. Try again later.']))
    } finally {setBusy(false)}
  }
  return <div className="zv-stack">
    <Button htmlType="button" disabled={busy} onClick={()=>void submit(false)}>{challenge?copy(['重新发送验证码','Request another code']):reset?copy(['通过邮箱找回密码','Reset password by email']):copy(['验证邮箱','Verify email'])}</Button>
    {challenge && <>
      <label>{copy(['邮箱验证码','Email verification code'])}<Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))}/></label>
      {reset && <label>{copy(['新密码','New password'])}<Input.Password autoComplete="new-password" value={password} maxLength={128} onChange={e=>setPassword(e.target.value)}/></label>}
      <Button htmlType="button" disabled={busy||code.length!==6||(reset&&password.length<12)} onClick={()=>void submit(true)}>{copy(['确认','Confirm'])}</Button>
    </>}
    {notice && <span role="status">{notice}</span>}
  </div>
}
