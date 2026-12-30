import { Button, Checkbox } from 'antd'
import { AdminTestLogin, useAccessCodes } from '../features/billing/AccessCodes'
import { label as uiLabel, useSiteLanguage } from './siteLocale'
import { useEffect, useState } from 'react'
import { Alert, Input } from 'antd'
import { LogIn, Save, ShieldCheck } from 'lucide-react'
import { BrandMark } from '../components/BrandMark'
import { icpRegistry, icpSubject, supportEmail, supportWechat } from '../components/productInfo'
import { ThemePicker } from '../theme/ThemeProvider'
import { EmailCode, EmailGate } from '../features/billing/EmailCode'
import { emailReceipt, registrationProof } from './registrationCaptcha'
import { AccountAvatar } from '../features/billing/AccountAvatar'
import { isValidDisplayName, PhoneCodeForm } from '../features/billing/PhoneCodeForm'
import { creditsLabel } from '../features/billing/Presentation'
import { consumedCredits, availableCredits, extractZsCard } from '../features/billing/wallet'
import { accountApi, http, post, rememberedEmail, setRememberedEmail, setSessionToken, type Account, type Session } from './api'
import { notify } from '../mvp/toast'
import { Panel, useData, useOperation } from './shared'
import { WelcomeOffer } from './WelcomeOffer'
import { PlatformLoginSettingsPanel } from '../features/platform/PlatformConnections'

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
  return (
    <div className="zv-stack">
      {operation.feedback}
      {!attempt ? (
        <div className="zv-stack zv-small-form">
          {bind && (
            <label>
              {uiLabel('确认当前密码')}
              <Input.Password value={password} autoComplete="current-password" maxLength={200} onChange={event => setPassword(event.target.value)} />
            </label>
          )}
          <Button
            disabled={bind && !password}
            loading={operation.busy}
            onClick={() => void operation.run(async () => {
              const next = await post<AlipayAttempt>('/v1/auth/alipay/start', { bind, ...(bind ? { password } : {}) })
              setPassword('')
              const url = new URL(next.url)
              if (url.origin !== 'https://openauth.alipay.com' || url.pathname !== '/oauth2/publicAppAuthorize.htm') {
                throw new Error(uiLabel('支付宝授权链接无效。'))
              }
              setAttempt(next)
            })}
          >
            {bind ? uiLabel('绑定支付宝账号') : uiLabel('支付宝授权登录')}
          </Button>
        </div>
      ) : (
        <div className="zv-toolbar">
          <Button href={attempt.url} target="_blank" rel="noopener noreferrer">{uiLabel('打开支付宝授权')}</Button>
          <Button
            type="primary"
            loading={operation.busy}
            onClick={() => void operation.run(async () => {
              const result = await post<{ status: string; session?: Session }>('/v1/auth/alipay/finish', {
                state: attempt.state, verifier: attempt.verifier,
              })
              if (result.status === 'pending') throw new Error(uiLabel('请先在支付宝完成授权。'))
              setAttempt(undefined)
              if (result.status === 'signed_in' && result.session && onSession) onSession(result.session)
              else if (result.status === 'bound') operation.setNotice(uiLabel('支付宝账号已绑定。'))
              else if (result.status === 'unlinked') throw new Error(uiLabel('请先用邮箱登录，在账户设置中绑定支付宝。'))
              else throw new Error(uiLabel('支付宝授权未完成，请重新发起。'))
            })}
          >
            {bind ? uiLabel('完成绑定') : uiLabel('完成登录')}
          </Button>
          <Button disabled={operation.busy} onClick={() => setAttempt(undefined)}>{uiLabel('取消')}</Button>
        </div>
      )}
    </div>
  )
}

export function AccountGate({ onSession, initialTab = 'login', embedded = false }: {
  onSession: (value: Session) => void
  initialTab?: 'login' | 'register'
  embedded?: boolean
}) {
  const { copy, language } = useSiteLanguage()
  const [tab, setTab] = useState<string>(initialTab)
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState(rememberedEmail)
  const [rememberAccount, setRememberAccount] = useState(() => !!rememberedEmail())
  const [rememberMe, setRememberMe] = useState(false)
  const [password, setPassword] = useState('')
  const operation = useOperation()
  const registering = tab === 'register'
  const [pending, setPending] = useState<Session>()

  const mode = tab
  const codes = useAccessCodes(mode, tab)
  async function finishSignIn(session: Session) {
    setSessionToken(session.token, session.remembered)
    onSession(session)
  }

  if (pending) {
    return (
      <section className="zv-auth-form">
        <BrandMark variant="mark" size={48} />
        <h1>{copy(['验证邮箱', 'Verify email'])}</h1>
        <p>{pending.user.email}</p>
        <EmailCode
          key={pending.user.id}
          start={async () => accountApi.requestEmailVerification(language, await emailReceipt(language, pending.user.email, 'verify'))}
          finish={async (challengeId, code) => {
            await post('/v1/auth/email/verify/finish', { challengeId, code })
            setPending(undefined)
            onSession(pending)
          }}
        />
        <Button type="link" onClick={() => onSession(pending)}>{copy(['稍后验证', 'Verify later'])}</Button>
      </section>
    )
  }

  const heading = registering
      ? copy(['创建账户', 'Create an account'])
      : copy(['登录工作台', 'Sign in to ZSVerse'])

  const nameValid = !registering || isValidDisplayName(displayName)

  const form = (
    <section className="zv-auth-form" aria-label={copy(['智枢万象账户', 'ZSVerse account'])}>
      <a href="/" className="zv-brand">
        <BrandMark variant="mark" size={48} />
        <strong>{uiLabel('智枢万象')}<small>ZSVerse</small></strong>
      </a>
      <h1>{tab === 'admin-test' ? copy(['管理员内测', 'Admin testing']) : heading}</h1>
      <div className="zv-toolbar" role="group" aria-label={heading} style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}>
        {([
          ['login', copy(['邮箱登录', 'Email sign-in'])],
          ['register', copy(['邮箱注册', 'Email sign-up'])],
          ['admin-test', copy(['管理员内测', 'Admin testing'])],
        ] as const).map(([key, label]) => (
          <Button
            key={key}
            type={tab === key ? 'primary' : 'default'}
            aria-pressed={tab === key}
            onClick={() => {
              setTab(key)
              setPassword('')
            }}
          >
            {label}
          </Button>
        ))}
      </div>
      {operation.feedback}
      {tab === 'admin-test' ? (
        <AdminTestLogin back={() => setTab('login')} signIn={async (code, remember) => {
          const session = await accountApi.adminTestLogin(code, remember)
          await finishSignIn(session)
          window.dispatchEvent(new Event('zs-account-updated'))
        }} />
      ) : (
        <form
          className="zv-stack"
          onSubmit={event => {
            event.preventDefault()
            void operation.run(async () => {
              const trimmedName = displayName.trim()
              let registeredCard: ReturnType<typeof extractZsCard>
              if (registering) {
                if (!isValidDisplayName(trimmedName)) {
                  throw new Error(copy(['请填写 2–24 个字符的昵称。', 'Enter a nickname between 2 and 24 characters.']))
                }
                const regResp = await accountApi.register(email.trim(), password, await registrationProof(language, email.trim()), trimmedName, codes.inviteCode || undefined)
                registeredCard = extractZsCard(regResp)
              }
              const session = await accountApi.login(email.trim(), password, rememberMe)
              if (rememberMe && !session.remembered && !session.user.mustChangePassword && session.user.role === 'user') {
                notify(copy(['已登录。本次会话按服务器当前有效期保留。', 'Signed in. The server controls this session’s expiration.']), 'info')
              }
              setRememberedEmail(rememberAccount ? session.user.email : '')
              setPassword('')
              setSessionToken(session.token, session.remembered)
              if (registering && trimmedName && !session.user.displayName) {
                await accountApi.displayName(trimmedName).catch(() => {})
                session.user = { ...session.user, displayName: trimmedName }
              }
              const profile = await accountApi.profile().catch(() => undefined)
              if (profile) session.user = profile
              if (registeredCard) {
                session.zsCard = registeredCard
              } else {
                const existingCard = extractZsCard(profile) ?? extractZsCard(session)
                if (existingCard) session.zsCard = { ...existingCard, newlyIssued: false }
              }
              window.dispatchEvent(new Event('zs-account-updated'))
              if (profile?.canContinueEmailVerification) {
                setPending(session)
                return
              }
              notify(copy(['已登录。', 'Signed in.']))
              onSession(session)
            })
          }}
        >
          {/* #16 Required Nickname on Email Registration */}
          {registering && (
            <label>
              {copy(['昵称（必填）', 'Nickname (Required)'])}
              <Input
                value={displayName}
                required
                minLength={2}
                maxLength={24}
                placeholder={copy(['怎么称呼你？（2–24 个字符）', 'How should we call you? (2–24 chars)'])}
                onChange={e => setDisplayName(e.target.value)}
              />
              {displayName.length > 0 && !nameValid && (
                <small style={{ color: 'var(--zv-danger)' }}>{copy(['请输入 2–24 个可见字符。', 'Use 2–24 printable characters.'])}</small>
              )}
            </label>
          )}
          <label>
            {copy(['邮箱', 'Email'])}
            <Input type="email" value={email} autoComplete="username" required maxLength={254} onChange={e => setEmail(e.target.value)} />
          </label>
          <label>
            {copy(['密码', 'Password'])}
            <Input.Password value={password} autoComplete={registering ? 'new-password' : 'current-password'} required minLength={registering ? 12 : 1} maxLength={128} onChange={e => setPassword(e.target.value)} />
          </label>
          {registering && <p className="zv-muted">{copy(['密码至少 12 个字符。', 'Use at least 12 characters.'])}</p>}
          {registering && <WelcomeOffer />}
          {codes.field}
          <div className="zv-account-preferences">
            <Checkbox checked={rememberAccount} onChange={({target}) => { setRememberAccount(target.checked); if (!target.checked) setRememberedEmail('') }}>{copy(['记住邮箱', 'Remember email'])}</Checkbox>
            <Checkbox checked={rememberMe} onChange={e => setRememberMe(e.target.checked)}>{copy(['7 天免登录', 'Stay signed in for 7 days'])}</Checkbox>
          </div>
          <Button block type="primary" htmlType="submit" icon={<LogIn size={16} />} disabled={!codes.valid || (registering && !nameValid)} loading={operation.busy}>
            {registering ? copy(['注册并登录', 'Create account and sign in']) : copy(['登录', 'Sign in'])}
          </Button>
        </form>
      )}
      {!registering && tab !== 'admin-test' && email.includes('@') && (
        <EmailGate load={accountApi.emailStatus}>
          <EmailCode
            key={email}
            reset
            start={async () => accountApi.requestEmailReset(email.trim(), language, await emailReceipt(language, email.trim(), 'reset'))}
            finish={(challengeId, code, pwd) => post('/v1/auth/email/reset/finish', { challengeId, code, password: pwd })}
          />
        </EmailGate>
      )}
      {!registering && tab !== 'admin-test' && <AlipayAuthorization onSession={finishSignIn} />}
      {!embedded && (
        <div className="zv-toolbar zv-auth-footer">
          <a href="/">{copy(['返回官网', 'Back to the website'])}</a>
          <a href="/download/">{copy(['Windows 下载', 'Windows downloads'])}</a>
        </div>
      )}
    </section>
  )
  return embedded ? form : <main className="zv-gate">{form}</main>
}

export function AccountSettings({ user, avatar, onAccount, onSignedOut }: {
  user: Account
  avatar?: string
  onAccount: (user: Account) => void
  onSignedOut: (message?: string) => void
}) {
  const { copy, language } = useSiteLanguage()
  const profile = useOperation()
  const security = useOperation()
  const sms = useData(accountApi.phoneStatus)
  const data = useData(accountApi.wallet)
  const balance = data.value ? availableCredits(data.value) : null
  const [name, setName] = useState(user.displayName || '')
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')

  return (
    <div className="zv-stack">
      {user.mustChangePassword && <Alert title={uiLabel('请先修改临时密码')} type="warning" showIcon />}
      {!user.mustChangePassword && (
        <>
          <Panel title={copy(['外观与主题', 'Appearance & Theme'])}>
            <div className="zv-settings-theme-row">
              <div>
                <strong>{copy(['界面深浅色模式', 'Color Theme'])}</strong>
                <p className="zv-muted" style={{ margin: '4px 0 0' }}>
                  {copy(['与顶栏右上角月亮图标实时联动，切换时呈现自上而下海浪过渡。', 'Synced with the topbar moon toggle with an ocean-wave transition.'])}
                </p>
              </div>
              <ThemePicker />
            </div>
          </Panel>

          <Panel title={uiLabel('个人资料')}>
            {profile.feedback}
            <div className="zv-toolbar">
              <AccountAvatar
                label={user.displayName || user.email}
                src={avatar}
                save={async png => {
                  const res = await accountApi.updateAvatar(png)
                  window.dispatchEvent(new Event('zs-account-updated'))
                  return res
                }}
              />
              <strong>{user.displayName || uiLabel('ZSVerse 账户')}</strong>
            </div>
            <dl className="zv-detail">
              <dt>{uiLabel('邮箱')}</dt><dd>{user.email}</dd>
              <dt>{uiLabel('可用 Credits')}</dt><dd>{balance === null ? uiLabel('待刷新') : creditsLabel(balance)}</dd>
              <dt>{uiLabel('累计消费')}</dt><dd>{data.value ? creditsLabel(consumedCredits(data.value)) : uiLabel('待刷新')}</dd>
            </dl>
            <form
              className="zv-stack zv-small-form"
              onSubmit={event => {
                event.preventDefault()
                void profile.run(async () => {
                  await accountApi.displayName(name.trim())
                  const latest = await accountApi.profile()
                  onAccount(latest)
                  window.dispatchEvent(new Event('zs-account-updated'))
                  profile.setNotice(uiLabel('用户资料已更新。'))
                })
              }}
            >
              <label>
                {uiLabel('显示名称')}
                <Input value={name} minLength={2} maxLength={24} required placeholder={copy(['2–24 个字符，同步显示于顶栏与 AI 助手', '2–24 characters'])} onChange={e => setName(e.target.value)} />
              </label>
              <div className="zv-settings-actions">
                <Button type="primary" htmlType="submit" icon={<Save size={16} />} loading={profile.busy} disabled={!isValidDisplayName(name)}>
                  {uiLabel('保存资料')}
                </Button>
              </div>
            </form>
          </Panel>
        </>
      )}

      {!user.mustChangePassword && user.role === 'user' && <AlipayAuthorization />}

      <Panel title={uiLabel('账户安全')}>
        {security.feedback}
        {user.role === 'user' && !user.mustChangePassword && (
          <EmailGate load={accountApi.emailStatus}>
            <EmailCode
              key={user.id}
              start={async () => accountApi.requestEmailVerification(language, await emailReceipt(language, user.email, 'verify'))}
              finish={async (challengeId, code) => { await post('/v1/auth/email/verify/finish', { challengeId, code }); await data.reload() }}
            />
          </EmailGate>
        )}
        {sms.value?.enabled && user.role === 'user' && !user.mustChangePassword && <PhoneBinding />}
        <form
          className="zv-stack zv-small-form"
          onSubmit={event => {
            event.preventDefault()
            void security.run(async () => {
              await accountApi.changePassword(current, next)
              setCurrent('')
              setNext('')
              onSignedOut('密码已更新，请使用新密码登录。')
            })
          }}
        >
          <h3>{copy(['修改登录密码', 'Change sign-in password'])}</h3>
          <p>{copy(['修改后所有设备都需重新登录。', 'Sign in again on all devices after changing your password.'])}</p>
          <label>{uiLabel('当前密码')}<Input.Password value={current} autoComplete="current-password" required maxLength={128} onChange={e => setCurrent(e.target.value)} /></label>
          <label>{uiLabel('新密码')}<Input.Password value={next} autoComplete="new-password" required minLength={12} maxLength={128} onChange={e => setNext(e.target.value)} /></label>
          <div>
            <Button htmlType="submit" icon={<ShieldCheck size={16} />} loading={security.busy} disabled={!current || next.length < 12 || current === next}>
              {uiLabel('更新密码')}
            </Button>
          </div>
        </form>
      </Panel>

      {!user.mustChangePassword && (
        <>
          <Panel title={copy(['自媒体平台登录管理', 'Social Platform Sign-In'])}>
            <PlatformLoginSettingsPanel />
          </Panel>

          <Panel title={uiLabel('隐私与服务')}>
            <details><summary>{uiLabel('AI 使用与 Credits')}</summary><p>{uiLabel('生成任务会将本次请求和选择的参考资料交给 AI 服务处理。余额与实际消耗可在钱包和使用记录中查看。')}</p></details>
            <details><summary>{uiLabel('素材、订单与账户帮助')}</summary><p>{uiLabel('可在内容库管理已导入和选定保存的素材。订单、退款或账户注销可联系')}<a href={`mailto:${supportEmail}`}>{uiLabel('客服')}</a>。</p></details>
          </Panel>
          <Panel title={uiLabel('关于 ZSVerse')}>
            <dl className="zv-detail">
              <dt>{uiLabel('官方网站')}</dt><dd><a href="https://zhishuverse.cn/">zhishuverse.cn</a></dd>
              <dt>{uiLabel('ICP备案主体号')}</dt><dd><a href={icpRegistry} target="_blank" rel="noreferrer">{icpSubject}</a></dd>
              <dt>{uiLabel('客服邮箱')}</dt><dd><a href={`mailto:${supportEmail}`}>{supportEmail}</a></dd>
              <dt>{uiLabel('微信客服')}</dt><dd>{supportWechat}</dd>
            </dl>
          </Panel>
        </>
      )}
    </div>
  )
}

function PhoneBinding() {
  const phone = useData(accountApi.phone)
  return (
    <details>
      <summary>{phone.value?.phone ? `手机号 ${phone.value.phone}` : uiLabel('绑定手机号码')}</summary>
      <PhoneCodeForm
        binding
        start={number => accountApi.startPhone(number, 'bind')}
        finish={async proof => {
          await accountApi.bindPhone(proof)
          await phone.reload()
        }}
      />
    </details>
  )
}
