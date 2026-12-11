import {EmailCode, emailAvailable, type EmailCapability} from './EmailCode'
import {openUrl} from '@tauri-apps/plugin-opener'
import {label as uiLabel} from '../../web/siteLocale'
import { useEffect, useRef, useState } from 'react'
import { useAccountLanguage, useSiteLanguage, type LanguageService } from '../../web/siteLocale'
import { Avatar, Button, Checkbox, Dropdown, Input, Modal, message } from 'antd'
import { UserOutlined } from '@ant-design/icons'
import { invoke } from '@tauri-apps/api/core'
import { BrandMark } from '../../components/BrandMark'
import { AccountVerification } from './AccountVerification'
import { AccountAvatar, useAccountAvatar, type AvatarImage } from './AccountAvatar'
import { PhoneCodeForm, type PhoneAction, type PhoneChallenge, type PhoneProof } from './PhoneCodeForm'
import { creditsLabel } from './Presentation'
import { consumedCredits, availableCredits, type Snapshot } from './wallet'
import './account.css'

type Profile = { id: string; email: string; role: string; displayName: string; mustChangePassword: boolean }
type Status = { status: string; cloudConfigured: boolean; testMode: boolean; remembered?: boolean }
const rememberedAccountKey = 'zsverse-desktop-remembered-account'
const request = <T,>(input: Record<string, unknown>) => invoke<T>('billing_account_request', { input })
const desktopLanguage: LanguageService = {
 load:()=>request({action:'language'}),
 save:(account_id,language)=>request({action:'set_language',account_id,language}),
}
const loadAvatar = () => request<AvatarImage>({action:'avatar'})
const saveAvatar = (png: string | null) => request<AvatarImage>({action:'update_avatar',png})
const phoneRequest = <T,>(input: Record<string, unknown>) => invoke<T>('billing_phone', {input})
const startPhone = (phone:string,bind:boolean,purpose:PhoneAction='login') => phoneRequest<PhoneChallenge>({action:'start',phone,bind,purpose})
const finishPhone = (proof:PhoneProof,bind:boolean,rememberMe=false,purpose:PhoneAction='login') => phoneRequest<{phone?:string;remembered?:boolean}>({
 action:'finish',challenge_id:proof.challengeId,code:proof.code,bind,
 current_password:proof.currentPassword,remember_me:rememberMe,purpose,email:proof.email,password:proof.password,
})

export function AccountEntry({ wallet, openWallet, requireLogin=false, onAuthenticated }: {
 wallet: Snapshot | null; openWallet: (tab: string) => void;
 requireLogin?: boolean; onAuthenticated?: (authenticated: boolean) => void;
}) {
 const [status,setStatus]=useState<Status|null>(null),[profile,setProfile]=useState<Profile|null>(null)
 useAccountLanguage(status?.cloudConfigured && !profile?.mustChangePassword ? profile?.id : undefined,desktopLanguage)
 const avatar=useAccountAvatar(status?.cloudConfigured&&!profile?.mustChangePassword?profile?.id:undefined,loadAvatar)
 const [view,setView]=useState<'login'|'profile'|'password'|null>(null),[register,setRegister]=useState(false)
 const [email,setEmail]=useState(()=>localStorage.getItem(rememberedAccountKey)??''),[password,setPassword]=useState(''),[newPassword,setNewPassword]=useState(''),[confirm,setConfirm]=useState(''),[name,setName]=useState('')
 const [rememberAccount,setRememberAccount]=useState(()=>!!localStorage.getItem(rememberedAccountKey))
 const [rememberMe,setRememberMe]=useState(false)
 const {language}=useSiteLanguage()
 const [emailEnabled,setEmailEnabled]=useState(false)
 useEffect(()=>{
  let active=true
  setEmailEnabled(false)
  if(status?.cloudConfigured && (view==='login'||view==='profile')) {
   void invoke<EmailCapability>('billing_email',{input:{action:'status'}})
    .then(result=>{if(active)setEmailEnabled(emailAvailable(result,language))}).catch(()=>{})
  }
  return ()=>{active=false}
 },[view,status?.cloudConfigured,language])
 const [smsAvailability,setSmsAvailability]=useState<'checking'|'ready'|'disabled'|'unreachable'>('checking')
 const smsEnabled=smsAvailability==='ready'
 const [phoneLogin,setPhoneLogin]=useState(false)
 const [phoneAction,setPhoneAction]=useState<PhoneAction>('login')
 const [boundPhone,setBoundPhone]=useState<string|null>(null)
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[base,setBase]=useState('http://127.0.0.1:8871')
 const revision=useRef(0)
 const restore=useRef<Promise<Status> | undefined>(undefined)
 const [alipayEnabled,setAlipayEnabled]=useState(false),[alipayPending,setAlipayPending]=useState(false)
 useEffect(()=>{
  if(!status?.cloudConfigured||(view!=='login'&&view!=='profile'))return
  let active=true
  setSmsAvailability('checking')
  void phoneRequest<{enabled:boolean}>({action:'status'}).then(async value=>{
   if(!active)return
   setSmsAvailability(value.enabled?'ready':'disabled')
   if(value.enabled&&view==='profile'){
    const settings=await phoneRequest<{phone:string|null}>({action:'profile'})
    if(active)setBoundPhone(settings.phone)
   }
  }).catch((error: {httpStatus?: number})=>{if(active)setSmsAvailability(error?.httpStatus===404?'disabled':'unreachable')})
  return()=>{active=false}
 },[status?.cloudConfigured,view])
 useEffect(()=>{
  if(!status?.cloudConfigured||view!=='login') return
  let active=true
  void invoke<{enabled:boolean}>('billing_alipay',{action:'status'})
   .then(value=>{if(active)setAlipayEnabled(value.enabled)}).catch(()=>{if(active)setAlipayEnabled(false)})
  return()=>{active=false}
 },[status?.cloudConfigured,view])
 useEffect(()=>{
  let active=true
  const refresh=async()=>{const id=++revision.current;try{
   let s=await invoke<Status>('billing_status')
   if(!active||id!==revision.current)return
   setStatus(s)
   if(s.cloudConfigured&&!s.status.startsWith('connected_')){
    restore.current??=invoke<Status>('billing_restore_cloud')
    try{s=await restore.current}catch(e){
     if(active&&id===revision.current)setNotice((e as {detail?:string}).detail||'暂时无法恢复登录，请重新登录。')
    }
    if(!active||id!==revision.current)return
    setStatus(s)
   }
   if(!s?.status?.startsWith('connected_')){
    setProfile(null)
    if(requireLogin){onAuthenticated?.(false);setView('login')}
    return
   }
   const p=await request<Profile>({action:'profile'});if(!active||id!==revision.current)return
   setProfile(p);setName(p.displayName||'')
   if(requireLogin) onAuthenticated?.(!p.mustChangePassword)
   if(p.mustChangePassword)setView('password')
  }catch{if(active&&id===revision.current){setProfile(null);if(requireLogin){onAuthenticated?.(false);setView('login')}}}}
  void refresh();window.addEventListener('billing-identity-changed',refresh)
  return()=>{active=false;++revision.current;window.removeEventListener('billing-identity-changed',refresh)}
 },[requireLogin,onAuthenticated])
 const changed=()=>{window.dispatchEvent(new Event('billing-task-changed'));window.dispatchEvent(new Event('billing-identity-changed'))}
 const run=async(action:()=>Promise<void>)=>{if(busy)return;setBusy(true);setError('');setNotice('');try{await action()}catch(e){const v=e as {detail?:string};setError(v?.detail||'账户操作未完成，请检查输入或连接后重试。')}finally{setBusy(false)}}
 const login=()=>run(async()=>{
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))throw {detail:'请输入有效邮箱。'}
  if(password.length<12||password.length>200)throw {detail:'密码需要 12–200 个字符。'}
  const cloud=status?.cloudConfigured
  if(!cloud&&!status?.testMode)throw {detail:'账户服务尚未配置。'}
  if(cloud && register) {
    const policy=await invoke<{enabled:boolean}>('billing_email',{input:{action:'registration_policy'}})
    if(policy.enabled){
      await openUrl('https://zhishuverse.cn/?action=register')
      setRegister(false)
      setPassword('')
      setNotice(language==='zh-CN'?'请在官网完成人机验证和注册，再回到这里登录。':'Complete verification and registration in your browser, then sign in here.')
      return
    }
  }
  const signedIn=await invoke<Status>(cloud?'billing_connect_cloud':'billing_connect_test',{email:email.trim().toLowerCase(),password,register,...(cloud?{rememberMe}:{baseUrl:base})})
  if(rememberAccount)localStorage.setItem(rememberedAccountKey,email.trim().toLowerCase())
  else localStorage.removeItem(rememberedAccountKey)
  if(cloud&&rememberMe&&!signedIn.remembered)void message.info('已登录。本次会话按服务器当前有效期保留。')
  setPassword('');setView(null);changed()
 })
 const logout=()=>run(async()=>{setProfile(null);try{await invoke('billing_disconnect')}finally{setView(null);changed()}})
 const rotate=()=>run(async()=>{
  if(newPassword.length<12||newPassword.length>200)throw {detail:'新密码需要 12–200 个字符。'}
  if(newPassword!==confirm)throw {detail:'两次新密码不一致。'}
  if(newPassword===password)throw {detail:'新密码不能与当前密码相同。'}
  await request({action:'change_password',current_password:password,new_password:newPassword})
  setPassword('');setNewPassword('');setConfirm('');setProfile(null);setView('login');setNotice(uiLabel("密码已更新，所有旧会话已退出，请重新登录。"));changed()
 })
 const menu=[{key:'profile',label:uiLabel("账户资料")},{key:'password',label:'修改密码'},{type:'divider' as const},{key:'钱包',label:'额度钱包'},{key:'消费记录',label:'消费记录'},{key:'订单',label:'订单'},{type:'divider' as const},{key:'logout',label:uiLabel("退出登录"),danger:true}]
 const displayedBalance = wallet ? availableCredits(wallet) : null
 const control=<Button className="account-entry" aria-label={profile?uiLabel("个人账户"):uiLabel("登录或注册")} onClick={()=>{if(!profile){setError('');setView('login')}}}><Avatar size={30} src={avatar} icon={!profile?<UserOutlined/>:undefined}>{profile?(profile.displayName||profile.email).slice(0,1).toUpperCase():null}</Avatar><span>{profile?.displayName||profile?.email||uiLabel("登录 / 注册")}</span>{profile&&wallet&&<small>{displayedBalance === null ? uiLabel("额度待刷新") : `${creditsLabel(displayedBalance)} Credits`}</small>}</Button>
 return <>
  {profile?<Dropdown trigger={['click']} menu={{items:menu,onClick:({key})=>{setError('');setPassword('');if(key==='logout')void logout();else if(key==='profile'||key==='password')setView(key);else openWallet(key)}}}>{control}</Dropdown>:control}
  <Modal centered width={420} open={view!==null} title={view==='login'?undefined:view==='profile'?uiLabel("账户资料"):profile?.mustChangePassword?uiLabel("请先修改临时密码"):'修改密码'} aria-label={view==='login'?(register?'创建账户':'登录账户'):undefined} footer={null} keyboard={!requireLogin||!!profile&&!profile.mustChangePassword} closable={(!requireLogin||!!profile)&&!profile?.mustChangePassword&&!busy} mask={{closable:false}} onCancel={()=>{setView(null);setPassword('');setNewPassword('');setConfirm('')}}>
   <div className="account-form">
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {view==='login'&&phoneLogin&&<div>
     <div className="account-brand"><BrandMark size={56}/><strong>{uiLabel("智枢万象")} <small>ZSVerse</small></strong><h2>{{login:'手机号登录',register:'手机号注册',reset:'找回密码'}[phoneAction]}</h2></div>
     {smsEnabled?<PhoneCodeForm key={phoneAction} action={phoneAction} start={phone=>startPhone(phone,false,phoneAction)} finish={async proof=>{
      await finishPhone(proof,false,rememberMe,phoneAction)
      setPhoneLogin(false)
      if(phoneAction==='reset')void message.success('密码已更新，请重新登录。')
      else {setView(null);changed()}
     }}/>:<p role="status">{smsAvailability==='checking'?uiLabel("正在检查短信服务…"):smsAvailability==='unreachable'?uiLabel("暂时无法连接短信服务，请使用邮箱。"):uiLabel("短信服务尚未启用，请使用邮箱。")}</p>}
     <div className="account-preferences" style={{alignItems:'center',marginTop:8}}>
      {smsEnabled&&phoneAction!=='reset'&&<Checkbox checked={rememberMe} onChange={event=>setRememberMe(event.target.checked)}>{uiLabel("7 天免登录")}</Checkbox>}
      <Button type="link" onClick={()=>{setRegister(phoneAction==='register');setPhoneLogin(false)}}>{phoneAction==='register'?uiLabel("邮箱注册"):uiLabel("邮箱登录")}</Button>
      {phoneAction!=='login'&&<Button type="link" onClick={()=>setPhoneAction('login')}>{uiLabel("验证码登录")}</Button>}
      {phoneAction!=='register'&&<Button type="link" onClick={()=>setPhoneAction('register')}>{uiLabel("手机注册")}</Button>}
      {phoneAction!=='reset'&&<Button type="link" onClick={()=>setPhoneAction('reset')}>{uiLabel("找回密码")}</Button>}
     </div>
    </div>}
    {view==='login'&&!phoneLogin&&<form onSubmit={e=>{e.preventDefault();void login()}}>
     <div className="account-brand"><BrandMark size={56}/><strong>{uiLabel("智枢万象")} <small>ZSVerse</small></strong><h2>{register?uiLabel("创建账户"):uiLabel("登录账户")}</h2></div>
     {!status?.cloudConfigured&&!status?.testMode&&<p role="status">{uiLabel("账户服务尚未配置，登录暂不可用。")}</p>}
     {!status?.cloudConfigured&&status?.testMode&&<label>{uiLabel("隔离测试后端")}<Input aria-label={uiLabel("隔离测试后端")} value={base} onChange={e=>setBase(e.target.value)}/></label>}
     <label>{uiLabel("邮箱")}<Input aria-label={uiLabel("登录邮箱")} type="email" autoComplete="username" maxLength={320} value={email} onChange={e=>setEmail(e.target.value)} disabled={busy}/></label>
     <label>{uiLabel("密码")}<Input.Password aria-label={uiLabel("登录密码")} autoComplete={register?'new-password':'current-password'} value={password} onChange={e=>setPassword(e.target.value)} disabled={busy}/></label>
     {register&&<p>{uiLabel("密码至少 12 个字符。")}</p>}
     <div className="account-preferences">
      <Checkbox checked={rememberAccount} onChange={event=>{setRememberAccount(event.target.checked);if(!event.target.checked)localStorage.removeItem(rememberedAccountKey)}}>{uiLabel("记住邮箱")}</Checkbox>
      {status?.cloudConfigured&&<Checkbox checked={rememberMe} onChange={event=>setRememberMe(event.target.checked)}>{uiLabel("7 天免登录")}</Checkbox>}
     </div>
     <Button type="primary" htmlType="submit" loading={busy} disabled={!status?.cloudConfigured&&!status?.testMode}>{register?uiLabel("注册并登录"):uiLabel("登录")}</Button>
     <Button type="link" disabled={busy} onClick={()=>{setRegister(!register);setError('')}}>{register?uiLabel("已有账户，去登录"):uiLabel("没有账户，去注册")}</Button>
     {status?.cloudConfigured&&<Button type="link" disabled={busy} onClick={()=>{setPassword('');setError('');setPhoneAction(register?'register':'login');setPhoneLogin(true)}}>{register?uiLabel("手机号注册"):uiLabel("手机验证码")}</Button>}
    </form>}
    {view==='login'&&!register&&!phoneLogin&&emailEnabled&&email.includes('@')&&<EmailCode key={email} reset
      start={()=>invoke('billing_email',{input:{action:'reset',email:email.trim(),language}})}
      finish={(challengeId,code,password)=>invoke('billing_email',{input:{action:'finish_reset',challenge_id:challengeId,code,password}})}/>}
    {view==='login'&&!register&&!phoneLogin&&alipayEnabled&&<div className="account-form">
     <Button disabled={busy} onClick={()=>void run(async()=>{
      await invoke('billing_alipay',{action:'start'})
      setAlipayPending(true);setNotice(uiLabel("请在浏览器完成支付宝授权。"))
     })}>{alipayPending?uiLabel("重新打开支付宝授权"):uiLabel("支付宝授权登录")}</Button>
     {alipayPending&&<Button type="primary" disabled={busy} onClick={()=>void run(async()=>{
      const result=await invoke<{status:string}>('billing_alipay',{action:'finish'})
      if(result.status==='pending')throw {detail:'请先在支付宝完成授权。'}
      setAlipayPending(false)
      if(result.status==='unlinked')throw {detail:'请先在 Web 账户设置中绑定支付宝。'}
      if(result.status!=='signed_in')throw {detail:'支付宝授权未完成，请重新发起。'}
      setPassword('');setView(null);changed()
     })}>{uiLabel("完成支付宝登录")}</Button>}
    </div>}
    {view==='profile'&&profile&&<form onSubmit={e=>{e.preventDefault();void run(async()=>{await request({action:'update_profile',display_name:name});const p=await request<Profile>({action:'profile'});setProfile(p);setNotice(uiLabel("账户资料已保存。"))})}}>
     <div className="account-profile">{status?.cloudConfigured
       ? <AccountAvatar label={profile.displayName||profile.email} src={avatar} save={saveAvatar}/>
       : <Avatar size={44}>{(profile.displayName||profile.email).slice(0,1).toUpperCase()}</Avatar>}<span>{profile.email}</span></div>
     {wallet&&<dl className="account-balances"><div><dt>{uiLabel("可用 Credits")}</dt><dd>{displayedBalance===null?uiLabel("待刷新"):creditsLabel(displayedBalance)}</dd></div><div><dt>{uiLabel("累计消费")}</dt><dd>{creditsLabel(consumedCredits(wallet))} Credits</dd></div></dl>}
     {status?.cloudConfigured && !requireLogin && <AccountVerification key={profile.id} profile={() => request<Profile>({ action: 'profile' })}/>}
     <label>{uiLabel("账户名称")}<Input aria-label={uiLabel("账户名称")} maxLength={60} value={name} onChange={e=>setName(e.target.value)} disabled={busy}/></label><Button type="primary" htmlType="submit" loading={busy} disabled={!name.trim()}>{uiLabel("保存资料")}</Button>
    </form>}
    {view==='profile'&&profile?.role==='user'&&emailEnabled&&<EmailCode key={profile.id}
      start={()=>request({action:'verify_email',language})}
      finish={(challengeId,code)=>invoke('billing_email',{input:{action:'finish_verify',challenge_id:challengeId,code}})}/>}
    {view==='profile'&&profile?.role==='user'&&smsEnabled&&<details>
     <summary>{boundPhone ? `手机号 ${boundPhone}` : uiLabel("绑定手机号码")}</summary>
     <PhoneCodeForm binding start={phone=>startPhone(phone,true)} finish={async proof=>{
      const result=await finishPhone(proof,true)
      setBoundPhone(result.phone??null)
     }}/>
    </details>}
    {view==='password'&&<form onSubmit={e=>{e.preventDefault();void rotate()}}>
     <p>{profile?.mustChangePassword?'临时密码不能用于 AI、充值或管理操作。':''}修改成功后，所有设备上的旧会话都会失效。</p>
     <label>{uiLabel("当前或临时密码")}<Input.Password aria-label={uiLabel("当前或临时密码")} autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} disabled={busy}/></label>
     <label>{uiLabel("新密码")}<Input.Password aria-label={uiLabel("新密码")} autoComplete="new-password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} disabled={busy}/></label>
     <label>{uiLabel("确认新密码")}<Input.Password aria-label={uiLabel("确认新密码")} autoComplete="new-password" value={confirm} onChange={e=>setConfirm(e.target.value)} disabled={busy}/></label>
     <Button aria-label={uiLabel("修改密码并重新登录")} type="primary" htmlType="submit" loading={busy}>{uiLabel("修改密码并重新登录")}</Button>{profile?.mustChangePassword&&<Button disabled={busy} onClick={()=>void logout()}>{uiLabel("退出登录")}</Button>}
    </form>}
   </div>
  </Modal>
 </>
}
