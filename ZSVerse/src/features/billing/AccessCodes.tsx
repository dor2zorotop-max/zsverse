import { useEffect, useRef, useState } from 'react'
import { Button, Checkbox, Input, Modal } from 'antd'
import { Copy, Share2 } from 'lucide-react'
import { useSiteLanguage } from '../../web/siteLocale'
import { ShareInvite } from '../../byunie/share-invite/ShareInvite'
import './access-codes.css'

export type InviteInfo = { code: string; used: boolean; rewardCredits: 300 }
export function useAccessCodes(mode: string, channel: string) {
  const { copy } = useSiteLanguage()
  const [inviteCode, setInvite] = useState('')
  useEffect(() => setInvite(''), [mode, channel])
  const valid = !inviteCode || inviteCode.length === 6
  const field = mode === 'register' ? (
    <label className="zs-access-code">
      {copy(['邀请码（选填）', 'Invite code (optional)'])}
      <Input placeholder={copy(['6 位数字', '6 digits'])} inputMode="numeric" autoComplete="off" maxLength={6} pattern="[0-9]{6}"
        value={inviteCode} onChange={event => setInvite(event.target.value.replace(/\D/g, ''))} />
    </label>
  ) : null
  return { field, valid, inviteCode }
}

export function AdminTestLogin({ signIn, back }: {
  signIn: (code: string, rememberMe: boolean) => Promise<void>
  back: () => void
}) {
  const { copy } = useSiteLanguage()
  const [code, setCode] = useState('')
  const [rememberMe, setRememberMe] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submitting = useRef(false)
  const valid = /^[\x20-\x7e]{6,128}$/.test(code.trim())

  async function submit() {
    if (!valid || submitting.current) return
    submitting.current = true
    setBusy(true)
    setError('')
    setCode('')
    try {
      await signIn(code.trim(), rememberMe)
    } catch (cause) {
      const response = cause as { status?: number; httpStatus?: number; http_status?: number } | undefined
      const status = response?.status ?? response?.httpStatus ?? response?.http_status
      if (status === 401) setError(copy(['内测码无效或已过期。', 'Invalid or expired test code.']))
      else if (status === 429) setError(copy(['尝试次数过多，请稍后重试。', 'Too many attempts. Try again later.']))
      else setError(copy(['内测登录失败，请稍后重试。', 'Could not sign in. Try again later.']))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  return <form className="zv-stack" autoComplete="off" onSubmit={event => {
    event.preventDefault()
    void submit()
  }}>
    <label className="zs-access-code">
      {copy(['内测码', 'Test code'])}
      <Input type="password" autoComplete="off" autoFocus required minLength={6} maxLength={128}
        disabled={busy} placeholder={copy(['输入内测码', 'Enter test code'])}
        value={code} onChange={event => { setCode(event.target.value); setError('') }} />
    </label>
    {error && <p role="alert">{error}</p>}
    <div className="account-preferences zv-account-preferences">
      <Checkbox disabled={busy} checked={rememberMe} onChange={event => setRememberMe(event.target.checked)}>
        {copy(['7 天免登录', 'Stay signed in for 7 days'])}
      </Checkbox>
    </div>
    <Button block type="primary" htmlType="submit" loading={busy} disabled={!valid}>
      {copy(['登录测试账户', 'Sign in to test account'])}
    </Button>
    <Button type="link" disabled={busy} onClick={back}>{copy(['返回普通登录', 'Back to sign-in'])}</Button>
  </form>
}

export function InviteShareDialog({ load, close }: { load: () => Promise<InviteInfo>; close: () => void }) {
  const { copy } = useSiteLanguage()
  const [info, setInfo] = useState<InviteInfo>()
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState(false)
  const [feedback, setFeedback] = useState('')
  useEffect(() => {
    let active = true
    setFailed(false)
    load().then(value => {
      if (typeof value.code !== 'string' || !/^\d{6}$/.test(value.code) ||
          typeof value.used !== 'boolean' || value.rewardCredits !== 300) throw new Error()
      if (active) setInfo(value)
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [load, attempt])

  async function share(code: string, native: boolean) {
    try {
      if (native) {
        await navigator.share({ text: copy([`智枢万象邀请码 ${code}`, `ZSVerse invite code ${code}`]), url: 'https://zhishuverse.cn/' })
      } else {
        await navigator.clipboard.writeText(code)
        setFeedback(copy(['已复制', 'Copied']))
      }
    } catch (error) {
      if ((error as Error)?.name !== 'AbortError') setFeedback(copy(['请手动复制邀请码', 'Copy the code manually']))
    }
  }

  const title = copy(['邀请好友', 'Invite a friend'])
  const status = info?.used ? copy(['已使用', 'Used']) : copy(['未使用', 'Unused'])
  const description = copy(['每码限用一次。好友注册成功后，仅邀请人获得 300 Credits。', 'Single use. Only the inviter earns 300 Credits when a friend signs up.'])
  const copyLabel = copy(['复制邀请码', 'Copy invite code'])
  const shareLabel = copy(['分享', 'Share'])
  if (info && typeof FontFace !== 'undefined' && typeof IntersectionObserver !== 'undefined') {
    return <Modal open centered width={344} footer={null} closable={false} onCancel={close}
      aria-label={title} styles={{ container: { padding: 0, background: 'transparent', boxShadow: 'none' } }}>
      <ShareInvite options={{ height: 380, invite: {
        title, status, description, feedback, copyLabel, shareLabel, code: info.code,
        closeLabel: copy(['关闭', 'Close']), close,
        copy: () => void share(info.code, false),
        share: !info.used && typeof navigator.share === 'function' ? () => void share(info.code, true) : undefined,
      } }} />
    </Modal>
  }
  return <Modal open centered width={400} footer={null} title={title} onCancel={close}>
    <div className="zs-invite-share">
      {failed ? <Button onClick={() => setAttempt(n => n + 1)}>{copy(['加载失败，重试', 'Could not load. Retry'])}</Button> :
        !info ? <span role="status">{copy(['正在加载…', 'Loading…'])}</span> : <>
          <strong>{info.code}</strong>
          <span>{status}</span>
          <p>{description}</p>
          <Button type="primary" icon={<Copy size={16} />} onClick={() => void share(info.code, false)}>
            {copyLabel}
          </Button>
          {!info.used && !!navigator.share && <Button icon={<Share2 size={16} />} onClick={() => void share(info.code, true)}>
            {shareLabel}
          </Button>}
          <span role="status">{feedback}</span>
        </>}
    </div>
  </Modal>
}
