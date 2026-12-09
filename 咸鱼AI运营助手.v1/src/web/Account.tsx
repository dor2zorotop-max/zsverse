import { useEffect, useState } from 'react'
import { Alert, Button, Checkbox, Input, message, Tabs } from 'antd'
import { LogIn, Save, ShieldCheck } from 'lucide-react'
import { BrandMark } from '../components/BrandMark'
import { icpRegistry, icpSubject, supportEmail, supportWechat } from '../components/productInfo'
import { AccountVerification } from '../features/billing/AccountVerification'
import { AccountAvatar } from '../features/billing/AccountAvatar'
import { PhoneCodeForm, type PhoneAction } from '../features/billing/PhoneCodeForm'
import { creditsLabel } from '../features/billing/Presentation'
import { accountApi, http, post, rememberedEmail, setRememberedEmail, type Account, type Session } from './api'
import { Panel, useData, useOperation } from './shared'

type AlipayAttempt = { url: string; state: string; verifier: string }

function AlipayAuthorization({ onSession }: { onSession?: (session: Session) => void }) {
  const [enabled, setEnabled] = useState(false)
  const [attempt, setAttempt] = useState<AlipayAttempt>()
  const [password, setPassword] = useState('')
  const operation = useOperation()
  const bind = !onSession
  useEffect(() => {
    let active = true
    void http<{ enabled: boolean }>('/v1/auth/alipay/status')
      .then(result => { if (active) setEnabled(result.enabled) })
      .catch(() => {})
    return () => { active = false }
  }, [])
  if (!enabled) return null
  return <div className="zv-stack">
    {operation.feedback}
    {!attempt ? <div className="zv-stack zv-small-form">
      {bind && <label>确认当前密码<Input.Password value={password} autoComplete="current-password" maxLength={200} onChange={event => setPassword(event.target.value)}/></label>}
      <Button disabled={bind && !password} loading={operation.busy} onClick={() => void operation.run(async () => {
      const next = await post<AlipayAttempt>('/v1/auth/alipay/start', { bind, ...(bind ? { password } : {}) })
      setPassword('')
      const url = new URL(next.url)
      if (url.origin !== 'https://openauth.alipay.com' || url.pathname !== '/oauth2/publicAppAuthorize.htm') {
        throw new Error('支付宝授权链接无效。')
      }
      setAttempt(next)
    })}>{bind ? '绑定支付宝账号' : '支付宝授权登录'}</Button></div> :
      <div className="zv-toolbar">
        <Button href={attempt.url} target="_blank" rel="noopener noreferrer">打开支付宝授权</Button>
        <Button type="primary" loading={operation.busy} onClick={() => void operation.run(async () => {
          const result = await post<{ status: string; session?: Session }>('/v1/auth/alipay/finish', {
            state: attempt.state, verifier: attempt.verifier,
          })
          if (result.status === 'pending') throw new Error('请先在支付宝完成授权。')
          setAttempt(undefined)
          if (result.status === 'signed_in' && result.session && onSession) onSession(result.session)
          else if (result.status === 'bound') operation.setNotice('支付宝账号已绑定。')
          else if (result.status === 'unlinked') throw new Error('请先用邮箱登录，在账户设置中绑定支付宝。')
          else throw new Error('支付宝授权未完成，请重新发起。')
        })}>{bind ? '完成绑定' : '完成登录'}</Button>
        <Button disabled={operation.busy} onClick={() => setAttempt(undefined)}>取消</Button>
      </div>}
  </div>
}

export function AccountGate({onSession, initialTab = 'login', embedded = false}: {
  onSession: (value: Session) => void; initialTab?: 'login'|'register'; embedded?: boolean
}) {
  const [tab, setTab] = useState<string>(initialTab)
  const [phoneAction,setPhoneAction]=useState<PhoneAction>('login')
  const sms = useData(accountApi.phoneStatus)
  const [email, setEmail] = useState(rememberedEmail)
  const [rememberAccount, setRememberAccount] = useState(()=>!!rememberedEmail())
  const [rememberMe, setRememberMe] = useState(false)
  const [password, setPassword] = useState('')
  const operation = useOperation()
  const registering = tab === 'register'
  const phoneLogin = tab === 'phone'
  const heading = phoneLogin ? ({login:'手机号登录',register:'手机号注册',reset:'找回密码'})[phoneAction] : registering ? '创建账户' : '登录工作台'
  const form = <>
    <section className="zv-auth-form" aria-label="智枢万象账户">
      <a href="/" className="zv-brand"><BrandMark /><strong>智枢万象<small>ZSVerse</small></strong></a>
      <h1>{heading}</h1>
      <Tabs activeKey={tab} onChange={key=>{if(key==='phone')setPhoneAction(registering?'register':'login');setTab(key);setPassword('')}} items={[
        {key:'login',label:'邮箱登录'},{key:'register',label:'邮箱注册'},{key:'phone',label:'手机验证码'},
      ]}/>
      {operation.feedback}
      {phoneLogin?<div className="zv-stack">
        {sms.value?.enabled ? <>
          {phoneAction!=='reset'&&<Checkbox checked={rememberMe} onChange={event=>setRememberMe(event.target.checked)}>7 天免登录</Checkbox>}
          <PhoneCodeForm key={phoneAction} action={phoneAction} start={phone=>accountApi.startPhone(phone,phoneAction)} finish={async proof=>{
          if(phoneAction==='reset'){
            await accountApi.resetPhone(proof)
            setPhoneAction('login')
            setTab('login')
            void message.success('密码已更新，请重新登录。')
          }else if(phoneAction==='register')onSession(await accountApi.registerPhone(proof,rememberMe))
          else onSession(await accountApi.verifyPhone(proof,rememberMe))
          }}/>
        </> : <p role="status" className="zv-muted">{sms.busy ? '正在检查短信服务…' : sms.error ? '暂时无法连接短信服务，请使用邮箱。' : '短信服务尚未启用，请使用邮箱。'}</p>}
        <div className="zv-toolbar">
          {phoneAction!=='login'&&<Button type="link" onClick={()=>setPhoneAction('login')}>验证码登录</Button>}
          {phoneAction!=='register'&&<Button type="link" onClick={()=>setPhoneAction('register')}>手机注册</Button>}
          {phoneAction!=='reset'&&<Button type="link" onClick={()=>setPhoneAction('reset')}>找回密码</Button>}
        </div>
      </div>:<form className="zv-stack" onSubmit={event=>{
        event.preventDefault()
        void operation.run(async()=>{
          if(registering) await accountApi.register(email.trim(),password)
          const session = await accountApi.login(email.trim(),password,rememberMe)
          if (rememberMe && !session.remembered && !session.user.mustChangePassword && session.user.role==='user') {
            void message.info('已登录。本次会话按服务器当前有效期保留。')
          }
          setRememberedEmail(rememberAccount ? session.user.email : '')
          onSession(session)
          setPassword('')
        })
      }}>
        <label>邮箱<Input type="email" value={email} autoComplete="username" required maxLength={254} onChange={e=>setEmail(e.target.value)}/></label>
        <label>密码<Input.Password value={password} autoComplete={registering?'new-password':'current-password'} required minLength={registering?12:1} maxLength={128} onChange={e=>setPassword(e.target.value)}/></label>
        {registering && <p className="zv-muted">密码至少 12 个字符。</p>}
        <div className="zv-account-preferences">
          <Checkbox checked={rememberAccount} onChange={event=>{setRememberAccount(event.target.checked);if(!event.target.checked)setRememberedEmail('')}}>记住邮箱</Checkbox>
          <Checkbox checked={rememberMe} onChange={event=>setRememberMe(event.target.checked)}>7 天免登录</Checkbox>
        </div>
        <Button block type="primary" htmlType="submit" icon={<LogIn size={16}/>} loading={operation.busy}>{registering?'注册并登录':'登录'}</Button>
      </form>}
      {!registering && !phoneLogin && <AlipayAuthorization onSession={onSession}/>}
      {!embedded&&<div className="zv-toolbar zv-auth-footer"><a href="/">返回官网</a><a href="/download/">Windows 下载</a></div>}
    </section>
  </>
  return embedded ? form : <main className="zv-gate">{form}</main>
}

export function AccountSettings({user, avatar, onAccount, onSignedOut}: {user: Account; avatar?: string; onAccount: (user: Account) => void; onSignedOut: (message?: string) => void}) {
  const profile = useOperation()
  const security = useOperation()
  const sms = useData(accountApi.phoneStatus)
  const data = useData(accountApi.wallet)
  const credits = data.value?.hostedCredits ?? data.value?.credits
  const [name, setName] = useState(user.displayName || '')
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  return <div className="zv-stack">
    {user.mustChangePassword && <Alert title="请先修改临时密码" type="warning" showIcon/>}
    {!user.mustChangePassword && <Panel title="个人资料">
      {profile.feedback}
      <div className="zv-toolbar"><AccountAvatar label={user.displayName||user.email} src={avatar} save={accountApi.updateAvatar}/><strong>{user.displayName || 'ZSVerse 账户'}</strong></div>
      <dl className="zv-detail">
        <dt>邮箱</dt><dd>{user.email}</dd>
        <dt>可用 Credits</dt><dd>{credits?.available == null ? '待刷新' : creditsLabel(credits.available)}</dd>
        <dt>累计消费</dt><dd>{credits ? creditsLabel(credits.consumed) : '待刷新'}</dd>
      </dl>
      <form className="zv-stack zv-small-form" onSubmit={event=>{
        event.preventDefault()
        void profile.run(async()=>{
          await accountApi.displayName(name.trim())
          onAccount(await accountApi.profile())
          profile.setNotice('用户资料已更新。')
        })
      }}>
        <label>显示名称<Input value={name} maxLength={60} required onChange={e=>setName(e.target.value)}/></label>
        <div><Button type="primary" htmlType="submit" icon={<Save size={16}/>} loading={profile.busy} disabled={!name.trim()}>保存资料</Button></div>
      </form>
      <details><summary>账户核对</summary><AccountVerification key={user.id} profile={accountApi.profile}/></details>
    </Panel>}
    {!user.mustChangePassword && user.role === 'user' && <AlipayAuthorization/>}
    <Panel title="账户安全">
      {security.feedback}
      {sms.value?.enabled && user.role==='user' && !user.mustChangePassword && <PhoneBinding/>}
      <form className="zv-stack zv-small-form" onSubmit={event=>{
        event.preventDefault()
        void security.run(async()=>{
          await accountApi.changePassword(current,next)
          setCurrent('')
          setNext('')
          onSignedOut('密码已更新，请使用新密码登录。')
        })
      }}>
        <label>当前密码<Input.Password value={current} autoComplete="current-password" required maxLength={128} onChange={e=>setCurrent(e.target.value)}/></label>
        <label>新密码<Input.Password value={next} autoComplete="new-password" required minLength={12} maxLength={128} onChange={e=>setNext(e.target.value)}/></label>
        <div><Button htmlType="submit" icon={<ShieldCheck size={16}/>} loading={security.busy} disabled={!current||next.length<12||current===next}>更新密码</Button></div>
      </form>
    </Panel>
    {!user.mustChangePassword && <>
      <Panel title="隐私与服务">
        <details><summary>AI 使用与 Credits</summary><p>生成任务会将本次请求和选择的参考资料交给 AI 服务处理。余额与实际消耗可在钱包和使用记录中查看。</p></details>
        <details><summary>素材、订单与账户帮助</summary><p>可在内容库管理已导入和选定保存的素材。订单、退款或账户注销可联系 <a href={`mailto:${supportEmail}`}>客服</a>。</p></details>
      </Panel>
      <Panel title="关于 ZSVerse">
        <dl className="zv-detail">
          <dt>官方网站</dt><dd><a href="https://zhishuverse.cn/">zhishuverse.cn</a></dd>
          <dt>ICP备案主体号</dt><dd><a href={icpRegistry} target="_blank" rel="noreferrer">{icpSubject}</a></dd>
          <dt>客服邮箱</dt><dd><a href={`mailto:${supportEmail}`}>{supportEmail}</a></dd>
          <dt>微信客服</dt><dd>{supportWechat}</dd>
        </dl>
      </Panel>
    </>}
  </div>
}

function PhoneBinding() {
  const phone = useData(accountApi.phone)
  return <details><summary>{phone.value?.phone ? `手机号 ${phone.value.phone}` : '绑定手机号码'}</summary>
    <PhoneCodeForm binding start={number=>accountApi.startPhone(number,'bind')} finish={async proof=>{
      await accountApi.bindPhone(proof)
      await phone.reload()
    }}/>
  </details>
}
