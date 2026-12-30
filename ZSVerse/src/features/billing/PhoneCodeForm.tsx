import { Button } from '../../components/GlassControls'
import { label as uiLabel, useSiteLanguage } from '../../web/siteLocale'
import { useState } from 'react'
import { Input, message } from 'antd'

export type PhoneChallenge = { challengeId: string; expiresIn: number }
export type PhoneProof = {
  challengeId: string
  code: string
  currentPassword?: string
  email?: string
  password?: string
  displayName?: string
}
export type PhoneAction = 'login' | 'register' | 'reset'

export function isValidDisplayName(raw: string): boolean {
  const trimmed = raw.trim()
  const len = Array.from(trimmed).length
  return len >= 2 && len <= 24 && !/[\p{Cc}]/u.test(trimmed)
}

export function localizeAuthError(
  error: unknown,
  language: 'zh-CN' | 'en-US',
  fallback?: string,
): string {
  const en = language === 'en-US'
  const value = (error && typeof error === 'object' ? error : {}) as {
    code?: string
    detail?: string
    message?: string
  }
  const code = (value.code ?? '').toLowerCase()
  const raw = (value.detail ?? value.message ?? '').trim()

  if (
    code === 'display_name_required' ||
    raw.includes('升级客户端') ||
    raw.includes('没有昵称输入框')
  ) {
    return en
      ? 'Nickname is required. If your client has no nickname field, update the desktop app or register on the latest web version.'
      : '请填写昵称。若当前版本没有昵称输入框，请升级客户端或前往新版 Web 注册。'
  }
  if (
    code === 'invalid_display_name' ||
    raw.includes('2–24 个可见字符') ||
    raw.includes('2-24 个可见字符') ||
    raw.includes('2–24 个字符的昵称')
  ) {
    return en
      ? 'Nickname must be 2–24 visible characters. Please update and try again.'
      : '昵称须为 2–24 个可见字符，请修改后重试。'
  }
  if (raw) {
    if (en && /[\u4e00-\u9fff]/.test(raw)) {
      if (raw.includes('邮箱或密码')) return 'Incorrect email or password.'
      if (raw.includes('已有账户') || raw.includes('已关联账户')) return 'An account already exists for this email or phone. Sign in instead.'
      if (raw.includes('验证码')) return 'Invalid or expired verification code.'
      if (raw.includes('密码需要') || raw.includes('密码至少')) return 'Password must be 12–200 characters.'
      if (raw.includes('有效邮箱')) return 'Please enter a valid email address.'
      return fallback ?? 'Account request failed. Check your input and try again.'
    }
    return raw
  }
  return fallback ?? (en ? 'Account request failed. Check your input and try again.' : '账户操作未完成，请检查输入或连接后重试。')
}

export function PhoneCodeForm({ start, finish, accessValid = true, binding = false, action = 'login' }: {
  start: (phone: string) => Promise<PhoneChallenge>
  accessValid?: boolean
  finish: (proof: PhoneProof) => Promise<void>
  binding?: boolean
  action?: PhoneAction
}) {
  const { copy, language } = useSiteLanguage()
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [email, setEmail] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [challenge, setChallenge] = useState<{ id: string; expires: number }>()
  const [busy, setBusy] = useState(false)
  const [hint, setHint] = useState('')
  const validPhone = /^(?:\+86)?1[3-9]\d{9}$/.test(phone.trim())
  const hasNewPassword = action === 'register' || action === 'reset'
  const validName = action !== 'register' || isValidDisplayName(displayName)
  const validFields =
    (!binding || !!password) &&
    (!hasNewPassword || password.length >= 12) &&
    (action !== 'register' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) &&
    validName

  async function run(execute: () => Promise<void>) {
    if (busy) return
    setHint('')
    setBusy(true)
    try { await execute() }
    catch (error) {
      const value = error as { code?: string; detail?: string; message?: string; status?: number; httpStatus?: number }
      const reason = value.status ?? value.httpStatus
      const localized = localizeAuthError(value, language, copy(['暂时无法完成短信验证。', 'SMS verification could not be completed.']))
      if (
        (value.code ?? '').toLowerCase() === 'display_name_required' ||
        (value.code ?? '').toLowerCase() === 'invalid_display_name' ||
        (value.detail ?? value.message ?? '').includes('昵称')
      ) {
        setHint(localized)
      } else {
        setHint(
          reason === 401
            ? copy(['验证码或密码无效，或验证码已过期。', 'Invalid or expired verification code or password.'])
            : reason === 409 && action === 'register'
              ? copy(['邮箱或手机号已关联账户。请登录已有账户后管理绑定。', 'This email or phone is already linked to an account. Sign in instead.'])
              : localized,
        )
      }
    } finally { setBusy(false) }
  }

  return (
    <div className="account-phone-form" style={{ display: 'grid', gap: 10 }}>
      {action === 'register' && (
        <label>
          {copy(['昵称（必填）', 'Nickname (Required)'])}
          <Input
            value={displayName}
            maxLength={24}
            placeholder={copy(['怎么称呼你？（2–24 个字符）', 'How should we call you? (2–24 chars)'])}
            onChange={event => setDisplayName(event.target.value)}
          />
          {displayName.length > 0 && !validName && (
            <small style={{ color: 'var(--zv-danger)' }}>{copy(['请输入 2–24 个有效字符。', 'Enter 2–24 printable characters.'])}</small>
          )}
        </label>
      )}
      <label>
        {uiLabel('手机号码')}
        <Input inputMode="tel" autoComplete="tel" value={phone} maxLength={14}
          onChange={event => { setPhone(event.target.value); setChallenge(undefined); setCode('') }} />
      </label>
      <div style={{ display: 'flex', alignItems: 'end', gap: 8 }}>
        <label style={{ flex: 1, minWidth: 0 }}>
          {uiLabel('短信验证码')}
          <Input inputMode="numeric" autoComplete="one-time-code" value={code}
            maxLength={6} onChange={event => setCode(event.target.value.replace(/[^0-9]/g, ''))} />
        </label>
        <Button disabled={!validPhone || busy} onClick={() => void run(async () => {
          const next = await start(phone.trim())
          setChallenge({ id: next.challengeId, expires: Date.now() + next.expiresIn * 1000 })
          setCode('')
          setHint(binding || action === 'register' ? '请查收验证码。' : '若手机号已绑定，将收到验证码。')
        })}>
          {challenge ? uiLabel('重新获取') : uiLabel('获取验证码')}
        </Button>
      </div>
      {binding && (
        <label>
          {uiLabel('当前密码')}
          <Input.Password autoComplete="current-password" value={password} maxLength={200}
            onChange={event => setPassword(event.target.value)} />
        </label>
      )}
      {action === 'register' && (
        <label>
          {uiLabel('账户邮箱')}
          <Input type="email" autoComplete="email" value={email} maxLength={254}
            onChange={event => setEmail(event.target.value)} />
        </label>
      )}
      {hasNewPassword && (
        <label>
          {uiLabel('新密码')}
          <Input.Password autoComplete="new-password" value={password} maxLength={128} placeholder={uiLabel('至少 12 个字符')}
            onChange={event => setPassword(event.target.value)} />
        </label>
      )}
      {hint && <p role="status">{hint}</p>}
      <Button
        type="primary"
        loading={busy}
        disabled={!accessValid || !challenge || code.length !== 6 || !validFields}
        onClick={() => void run(async () => {
          if (!challenge || challenge.expires <= Date.now()) { setHint('验证码已过期，请重新获取。'); return }
          await finish({
            challengeId: challenge.id,
            code,
            ...(binding ? { currentPassword: password } : {}),
            ...(action === 'register' ? { email: email.trim(), displayName: displayName.trim() } : {}),
            ...(hasNewPassword ? { password } : {}),
          })
          setPassword('')
          setCode('')
          setChallenge(undefined)
          if (binding) void message.success('手机号已绑定。')
        })}
      >
        {binding ? uiLabel('确认绑定') : action === 'register' ? uiLabel('注册并登录') : action === 'reset' ? uiLabel('重置密码') : uiLabel('验证码登录')}
      </Button>
    </div>
  )
}
