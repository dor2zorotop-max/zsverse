import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Alert, Tag } from 'antd'
import { CheckCircle2, ExternalLink, Lock, RefreshCw, RotateCcw, Settings, ShieldAlert } from 'lucide-react'
import { Button } from '../../components/GlassControls'
import { PlatformIcon } from '../../components/PlatformIcon'
import { useSiteLanguage } from '../../web/siteLocale'
import './publish.css'
import {
  openSource,
  platformLabel,
  platformRequest,
  requestScope,
  type Platform,
  type PlatformConnection,
} from './api'

const DEFAULT_URLS: Record<Platform, string> = {
  xiaohongshu: 'https://www.xiaohongshu.com/explore',
  xianyu: 'https://www.goofish.com/',
  douyin: 'https://www.douyin.com/',
}

const DEFAULT_CONNECTIONS: PlatformConnection[] = [
  { platform: 'xiaohongshu', loginUrl: DEFAULT_URLS.xiaohongshu, connected: null },
  { platform: 'xianyu', loginUrl: DEFAULT_URLS.xianyu, connected: null },
  { platform: 'douyin', loginUrl: DEFAULT_URLS.douyin, connected: null },
]

const CONFIRM_CHANGE_EVENT = 'zs-platform-confirm-changed'

/**
 * Self-attested web sign-in confirmation expires after 12 hours so stale sessions cannot bypass #15 indefinitely.
 */
export const PLATFORM_CONFIRM_TTL_MS = 12 * 60 * 60 * 1000

type UserConfirmEntry = {
  openedAt?: string
  confirmedAt?: string
  loginUrl?: string
}

type ConfirmMap = Partial<Record<Platform, UserConfirmEntry>>

function confirmStorageKey(scope: string) {
  return `zs.platform.confirm.v1:${scope}`
}

export function isConfirmationExpired(confirmedAt?: string, nowMs = Date.now()): boolean {
  if (!confirmedAt) return true
  const ts = Date.parse(confirmedAt)
  if (!Number.isFinite(ts)) return true
  return nowMs - ts >= PLATFORM_CONFIRM_TTL_MS
}

function readConfirmations(scope: string): ConfirmMap {
  if (!scope) return {}
  try {
    const raw = localStorage.getItem(confirmStorageKey(scope))
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as ConfirmMap
    }
  } catch { /* ignore unreadable storage */ }
  return {}
}

function writeConfirmations(scope: string, next: ConfirmMap) {
  if (!scope) return
  try {
    localStorage.setItem(confirmStorageKey(scope), JSON.stringify(next))
  } catch { /* ignore quota */ }
  window.dispatchEvent(new Event(CONFIRM_CHANGE_EVENT))
}

export type PlatformAccessStatus = 'authorized' | 'user_confirmed' | 'expired' | 'revoked' | 'unconfirmed'

export type ResolvedPlatformState = {
  platform: Platform
  loginUrl: string
  serverConnected: boolean | null
  openedAt?: string
  confirmedAt?: string
  status: PlatformAccessStatus
  allowed: boolean
}

function resolvePlatformEntry(
  platform: Platform,
  entries: PlatformConnection[],
  confirmations: ConfirmMap,
  scope: string,
  nowMs = Date.now(),
): ResolvedPlatformState {
  const serverEntry = entries.find(e => e.platform === platform)
  const loginUrl = serverEntry?.loginUrl || DEFAULT_URLS[platform]
  const serverConnected = serverEntry?.connected ?? null
  const local = confirmations[platform]
  let status: PlatformAccessStatus
  if (serverConnected === true) {
    status = 'authorized'
  } else if (serverConnected === false) {
    status = 'revoked'
  } else if (local?.confirmedAt && scope) {
    status = isConfirmationExpired(local.confirmedAt, nowMs) ? 'expired' : 'user_confirmed'
  } else {
    status = 'unconfirmed'
  }
  return {
    platform,
    loginUrl,
    serverConnected,
    openedAt: local?.openedAt,
    confirmedAt: local?.confirmedAt,
    status,
    allowed: status === 'authorized' || status === 'user_confirmed',
  }
}

export function platformBlockMessage(platform: Platform, status: PlatformAccessStatus): string {
  const name = platformLabel(platform)
  if (status === 'revoked') {
    return `${name}平台连接已失效，已阻断目标动作；请前往系统设置重新登录并确认。`
  }
  if (status === 'expired') {
    return `${name}官网登录确认已过期（超过 12 小时），已阻断目标动作；请前往系统设置重新打开官网登录并确认。`
  }
  return `当前账号尚未确认「${name}」官网登录，已阻断目标动作；请前往系统设置打开官网登录后显式确认。`
}

export function usePlatformAccess() {
  const [scope, setScope] = useState('')
  const [entries, setEntries] = useState<PlatformConnection[]>(DEFAULT_CONNECTIONS)
  const [confirmations, setConfirmations] = useState<ConfirmMap>({})
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)
  const [clock, setClock] = useState(() => Date.now())

  const refresh = useCallback(() => {
    setClock(Date.now())
    setTick(n => n + 1)
  }, [])

  useEffect(() => {
    let active = true
    // Fail-closed immediately when identity or refresh changes so prior account confirmations never leak.
    setLoading(true)
    setScope('')
    setEntries(DEFAULT_CONNECTIONS)
    setConfirmations({})
    void Promise.all([
      requestScope().catch(() => ''),
      platformRequest<{ entries?: PlatformConnection[] }>({ action: 'connections' }).catch(() => null),
    ]).then(([resolvedScope, result]) => {
      if (!active) return
      const nextScope = typeof resolvedScope === 'string' ? resolvedScope : ''
      setScope(nextScope)
      const nextEntries = Array.isArray(result?.entries) && result.entries.length > 0
        ? result.entries
        : DEFAULT_CONNECTIONS
      setEntries(nextEntries)
      let stored = readConfirmations(nextScope)
      let mutated = false
      for (const item of nextEntries) {
        if (item.connected === false && stored[item.platform]?.confirmedAt) {
          stored = { ...stored, [item.platform]: { ...stored[item.platform], confirmedAt: undefined } }
          mutated = true
        }
      }
      if (mutated && nextScope) writeConfirmations(nextScope, stored)
      setConfirmations(stored)
      setClock(Date.now())
      setLoading(false)
    })
    return () => { active = false }
  }, [tick])

  useEffect(() => {
    const syncLocal = () => {
      setClock(Date.now())
      if (scope) setConfirmations(readConfirmations(scope))
    }
    const syncIdentity = () => {
      setClock(Date.now())
      setTick(n => n + 1)
    }
    const timer = window.setInterval(() => setClock(Date.now()), 60_000)
    window.addEventListener(CONFIRM_CHANGE_EVENT, syncLocal)
    window.addEventListener('storage', syncLocal)
    window.addEventListener('focus', syncLocal)
    window.addEventListener('zs-account-updated', syncIdentity)
    window.addEventListener('billing-identity-changed', syncIdentity)
    window.addEventListener('zs-session-changed', syncIdentity)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener(CONFIRM_CHANGE_EVENT, syncLocal)
      window.removeEventListener('storage', syncLocal)
      window.removeEventListener('focus', syncLocal)
      window.removeEventListener('zs-account-updated', syncIdentity)
      window.removeEventListener('billing-identity-changed', syncIdentity)
      window.removeEventListener('zs-session-changed', syncIdentity)
    }
  }, [scope])

  const resolved: ResolvedPlatformState[] = (['xiaohongshu', 'xianyu', 'douyin'] as Platform[]).map(platform =>
    resolvePlatformEntry(platform, entries, confirmations, scope, clock),
  )

  const getState = useCallback(
    (platform: Platform): ResolvedPlatformState => {
      if (loading) {
        return {
          platform,
          loginUrl: DEFAULT_URLS[platform],
          serverConnected: null,
          status: 'unconfirmed',
          allowed: false,
        }
      }
      return resolvePlatformEntry(platform, entries, confirmations, scope, Date.now())
    },
    [loading, entries, confirmations, scope],
  )

  /**
   * Action-time synchronous guard: re-reads localStorage & current wall clock so expired confirmations or
   * account switches are blocked even if the component has not re-rendered yet.
   */
  const verifyAction = useCallback(
    (platform: Platform): { allowed: boolean; status: PlatformAccessStatus; message: string } => {
      if (loading) {
        return {
          allowed: false,
          status: 'unconfirmed',
          message: platformBlockMessage(platform, 'unconfirmed'),
        }
      }
      const liveMap = scope ? readConfirmations(scope) : {}
      const live = resolvePlatformEntry(platform, entries, liveMap, scope, Date.now())
      if (live.status === 'expired' && scope && liveMap[platform]?.confirmedAt) {
        const next: ConfirmMap = { ...liveMap, [platform]: { ...liveMap[platform], confirmedAt: undefined } }
        writeConfirmations(scope, next)
        setConfirmations(next)
        setClock(Date.now())
      }
      return {
        allowed: live.allowed,
        status: live.status,
        message: live.allowed ? '' : platformBlockMessage(platform, live.status),
      }
    },
    [loading, entries, scope],
  )

  const openOfficialLogin = useCallback(async (platform: Platform, creator = false) => {
    const item = resolved.find(r => r.platform === platform)
    const url = item?.loginUrl || DEFAULT_URLS[platform]
    if (creator && '__TAURI_INTERNALS__' in window) {
      await invoke('prefill_publish_platform', { platform, draft: null })
    } else {
      await openSource(url)
    }
    const activeScope = scope || (await requestScope().catch(() => ''))
    if (activeScope) {
      if (!scope) setScope(activeScope)
      const current = readConfirmations(activeScope)
      const next: ConfirmMap = {
        ...current,
        [platform]: {
          ...current[platform],
          openedAt: new Date().toISOString(),
          loginUrl: url,
        },
      }
      writeConfirmations(activeScope, next)
      setConfirmations(next)
    }
  }, [resolved, scope])

  const confirmLoggedIn = useCallback((platform: Platform) => {
    if (!scope) return
    const item = resolved.find(r => r.platform === platform)
    if (item?.serverConnected === false) return
    const current = readConfirmations(scope)
    writeConfirmations(scope, {
      ...current,
      [platform]: {
        ...current[platform],
        openedAt: current[platform]?.openedAt || new Date().toISOString(),
        confirmedAt: new Date().toISOString(),
        loginUrl: item?.loginUrl || DEFAULT_URLS[platform],
      },
    })
  }, [resolved, scope])

  const invalidateConfirmation = useCallback((platform: Platform) => {
    if (!scope) return
    const current = readConfirmations(scope)
    const next: ConfirmMap = { ...current }
    delete next[platform]
    writeConfirmations(scope, next)
  }, [scope])

  return {
    scope,
    loading,
    entries: resolved,
    getState,
    verifyAction,
    refresh,
    openOfficialLogin,
    confirmLoggedIn,
    invalidateConfirmation,
  }
}

export function PlatformConnectionNotice({
  platform,
  onOpenSettings,
}: {
  platform: Platform
  onOpenSettings?: () => void
}) {
  const { copy } = useSiteLanguage()
  const { getState, invalidateConfirmation } = usePlatformAccess()
  const state = getState(platform)
  const name = platformLabel(platform)

  if (state.status === 'authorized') {
    return (
      <Alert
        type="success"
        showIcon
        title={copy([`${name}平台授权已验证`, `${name} platform authorization verified`])}
      />
    )
  }

  if (state.status === 'user_confirmed') {
    return (
      <Alert
        type="info"
        showIcon
        title={copy([
          `当前账号已手动确认「${name}」官网登录状态（属用户自检确认，非平台官方 OAuth 授权，12 小时内有效）。如登录已过期请撤销并重新登录。`,
          `You manually confirmed web sign-in for ${name} (self-attested, not official OAuth, valid 12h). Revoke if expired.`,
        ])}
        action={
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <Button size="small" icon={<RotateCcw size={13} />} onClick={() => invalidateConfirmation(platform)}>
              {copy(['撤销确认 / 标记失效', 'Mark expired'])}
            </Button>
            {onOpenSettings && (
              <Button size="small" icon={<Settings size={13} />} onClick={onOpenSettings}>
                {copy(['设置页管理', 'Manage in Settings'])}
              </Button>
            )}
          </div>
        }
      />
    )
  }

  return null
}

/**
 * Hard gate for Social Platform Operations & Smart Publish (#15).
 * Blocks actions per current account + platform whenever backend connected !== true AND user has not explicitly confirmed (or confirmation expired).
 */
function PublishSignIns({ access }: { access: ReturnType<typeof usePlatformAccess> }) {
  const { copy } = useSiteLanguage()
  const [error, setError] = useState('')
  return (
    <section className="publish-signins" aria-label={copy(['发布账号', 'Publishing accounts'])}>
      {access.entries.map(item => {
        const name = platformLabel(item.platform)
        const confirmable = item.serverConnected === null && item.openedAt && !item.allowed && access.scope
        return (
          <div key={item.platform} className="publish-signin">
            <PlatformIcon platform={item.platform} size={20} decorative />
            <strong>{name}</strong>
            {item.allowed && <CheckCircle2 size={16} aria-label={copy(['已确认', 'Confirmed'])} />}
            <Button
              size="small"
              icon={<ExternalLink size={14} />}
              disabled={access.loading}
              aria-label={copy([`登录${name}官网`, `Sign in to ${name}`])}
              onClick={async () => {
                setError('')
                try {
                  await access.openOfficialLogin(item.platform, true)
                } catch {
                  setError(copy([`无法打开${name}官网`, `Could not open ${name}`]))
                }
              }}
            >
              {item.allowed ? copy(['官网', 'Website']) : copy(['登录', 'Sign in'])}
            </Button>
            {confirmable && (
              <Button size="small" disabled={access.loading} onClick={() => access.confirmLoggedIn(item.platform)}
                aria-label={copy([`我已登录${name}`, `Confirm ${name} sign-in`])}>
                {copy(['我已登录', 'Confirm'])}
              </Button>
            )}
          </div>
        )
      })}
      {error && <span role="alert">{error}</span>}
    </section>
  )
}

export function PlatformAccessGate({
  platform,
  publishLogin = false,
  onOpenSettings,
  children,
}: {
  platform: Platform
  onOpenSettings?: () => void
  children: ReactNode
  publishLogin?: boolean
}) {
  const { copy } = useSiteLanguage()
  const access = usePlatformAccess()
  const { getState, loading, refresh } = access
  const state = getState(platform)
  const name = platformLabel(platform)

  if (state.allowed) {
    return (
      <>
        {publishLogin ? <PublishSignIns access={access} /> : <PlatformConnectionNotice platform={platform} onOpenSettings={onOpenSettings} />}
        {children}
      </>
    )
  }

  const isRevoked = state.status === 'revoked'
  const isExpired = state.status === 'expired'
  return (
    <section
      className="zv-ops-gate-card"
      role="region"
      aria-label={copy([`${name}登录前置拦截`, `${name} sign-in required`])}
    >
      {publishLogin && <PublishSignIns access={access} />}
      <div className="zv-ops-gate-icon" aria-hidden="true" style={{ display: 'inline-flex', gap: 8, width: 'auto', padding: '0 10px' }}>
        <PlatformIcon platform={platform} size={32} decorative />
        {isRevoked || isExpired ? <ShieldAlert size={22} /> : <Lock size={22} />}
      </div>
      <h3>
        {isRevoked
          ? copy([`${name}登录状态已失效，已拦截运营与发布操作`, `${name} sign-in revoked — operations blocked`])
          : isExpired
            ? copy([`${name}官网登录确认已过期，请重新登录并确认`, `${name} sign-in confirmation expired — please re-confirm`])
          : publishLogin
            ? copy([`请先登录「${name}」并确认`, `Sign in to ${name} and confirm`])
            : copy([`请先在系统设置确认「${name}」官网登录，再启用运营与智能发布`, `Confirm ${name} sign-in in Settings before using operations`])}
      </h3>
      <p>
        {state.serverConnected === false
          ? copy([`请重新授权「${name}」，再刷新登录状态。`, `Reconnect ${name}, then refresh your sign-in status.`])
          : publishLogin ? copy(['本次登录确认有效期为 12 小时。', 'Sign-in confirmation lasts 12 hours.']) : copy([
            `登录「${name}」官网后，请返回系统设置确认。确认后 12 小时内可使用选题运营与智能发布。`,
            `Sign in on the ${name} website, then confirm in Settings. Operations and publishing will be available for 12 hours.`,
          ])}
      </p>
      <div className="zv-ops-card-actions">
        {onOpenSettings && (
          <Button type="primary" icon={<Settings size={15} />} onClick={onOpenSettings}>
            {copy(['前往系统设置完成官网登录确认', 'Go to Settings to sign in & confirm'])}
          </Button>
        )}
        <Button icon={<RefreshCw size={14} />} loading={loading} onClick={refresh}>
          {copy(['刷新连接状态', 'Refresh status'])}
        </Button>
      </div>
    </section>
  )
}

export function PlatformLoginSettingsPanel() {
  const { copy } = useSiteLanguage()
  const { entries, scope, loading, refresh, openOfficialLogin, confirmLoggedIn, invalidateConfirmation } = usePlatformAccess()

  return (
    <div className="zv-stack">
      <p className="zv-muted" style={{ margin: 0 }}>
        {copy([
          '各平台的登录状态按 ZSVerse 账号分别保存。在平台官网登录后，请回到本页确认。确认有效期为 12 小时，可随时撤销。',
          'Platform sign-ins are saved separately for each ZSVerse account. After signing in on the official site, return here to confirm. Confirmation lasts 12 hours and can be revoked at any time.',
        ])}
      </p>
      {!scope && (
        <p className="zv-muted" role="status" style={{ margin: 0 }}>
          {copy(['当前未识别到已登录的 ZSVerse 账号作用域，登录后即可按账号保存平台确认状态。', 'Sign in to ZSVerse first to save per-account platform confirmation.'])}
        </p>
      )}
      <div className="zv-platform-settings-grid">
        {entries.map(item => {
          const name = platformLabel(item.platform)
          return (
            <article key={item.platform} className="zv-platform-setting-row">
              <div className="zv-platform-setting-head">
                <PlatformIcon platform={item.platform} size={32} decorative />
                <strong>{name}</strong>
                {item.status === 'authorized' && (
                  <Tag color="green" icon={<CheckCircle2 size={12} style={{ verticalAlign: -2, marginRight: 4 }} />}>
                    {copy(['平台授权已验证', 'Platform authorized'])}
                  </Tag>
                )}
                {item.status === 'user_confirmed' && (
                  <Tag color="blue">
                    {copy(['用户已确认官网登录（非 OAuth 授权）', 'User confirmed web sign-in (non-OAuth)'])}
                  </Tag>
                )}
                {item.status === 'expired' && (
                  <Tag color="orange">
                    {copy(['确认已过期（需重新登录确认）', 'Confirmation expired'])}
                  </Tag>
                )}
                {item.status === 'revoked' && (
                  <Tag color="red">
                    {copy(['平台连接已失效', 'Connection expired'])}
                  </Tag>
                )}
                {item.status === 'unconfirmed' && (
                  <Tag color="gold">
                    {copy(['未确认登录（已拦截）', 'Unconfirmed (blocked)'])}
                  </Tag>
                )}
              </div>
              <div className="zv-platform-setting-actions">
                <Button
                  size="small"
                  icon={<ExternalLink size={13} />}
                  onClick={() => void openOfficialLogin(item.platform)}
                >
                  {copy([`打开${name}官网登录`, `Open ${name} sign-in`])}
                </Button>
                {item.status !== 'authorized' && item.status !== 'user_confirmed' && (
                  <Button
                    size="small"
                    type="primary"
                    disabled={!scope || !item.openedAt || item.serverConnected === false}
                    onClick={() => confirmLoggedIn(item.platform)}
                  >
                    {copy(['我已在官网完成登录（确认启用）', 'I signed in (Confirm enable)'])}
                  </Button>
                )}
                {item.status === 'user_confirmed' && (
                  <Button
                    size="small"
                    danger
                    icon={<RotateCcw size={13} />}
                    onClick={() => invalidateConfirmation(item.platform)}
                  >
                    {copy(['撤销确认 / 标记失效', 'Revoke / mark expired'])}
                  </Button>
                )}
              </div>
            </article>
          )
        })}
      </div>
      <div>
        <Button size="small" icon={<RefreshCw size={13} />} loading={loading} onClick={refresh}>
          {copy(['重新检测平台连接状态', 'Re-check platform status'])}
        </Button>
      </div>
    </div>
  )
}
