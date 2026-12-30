import './account-celebrations.css'
import { ActionButton, canRenderGlass } from './GlassControls'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ArrowRight, Sparkles } from 'lucide-react'
import { GlassBadge } from '../leibox/glass-badge'
import { creditsLabel } from '../features/billing/Presentation'
import { availableCredits, extractZsCard, type Snapshot, type ZsCardInfo } from '../features/billing/wallet'
import { useSiteLanguage } from '../web/siteLocale'
import { ZsMemberCard } from './ZsMemberCard'
import './zs-v4-glass.css'

const GlassBadgeUpgrade = lazy(() => import('../byunie/glass-badge-upgrade/GlassBadgeUpgrade')
  .then(module => ({ default: module.GlassBadgeUpgrade })))
const CreditsAdded = lazy(() => import('./CreditsAdded').then(module => ({ default: module.CreditsAdded })))

export type CelebrationPayload =
  | {
    kind: 'login'
    displayName?: string
    durationMs?: number
    onComplete?: () => void
  }
  | {
    kind: 'recharge'
    credits?: number | null
    balance?: number | null
    durationMs?: number
    onComplete?: () => void
  }

export type CardCeremonyPayload = {
  displayName?: string
  account?: string
  card: ZsCardInfo
  balance?: number | null
  onComplete?: () => void
}

const CELEBRATION_EVENT = 'zsverse-celebration'
const CEREMONY_EVENT = 'zsverse-card-ceremony'
const TRANSITION_EVENT = 'zsverse-page-transition'

const isJsdom = () => typeof navigator !== 'undefined' && navigator.userAgent.includes('jsdom')

export function triggerLoginCelebration(payload: Omit<Extract<CelebrationPayload, { kind: 'login' }>, 'kind'>) {
  window.dispatchEvent(new CustomEvent<CelebrationPayload>(CELEBRATION_EVENT, {
    detail: { kind: 'login', ...payload },
  }))
}

export function triggerRechargeCelebration(payload: Omit<Extract<CelebrationPayload, { kind: 'recharge' }>, 'kind'>) {
  window.dispatchEvent(new CustomEvent<CelebrationPayload>(CELEBRATION_EVENT, {
    detail: { kind: 'recharge', ...payload },
  }))
}

export function triggerCardCeremony(payload: CardCeremonyPayload) {
  if (!payload.card?.newlyIssued || !payload.card?.cardNumber?.trim()) {
    payload.onComplete?.()
    return
  }
  window.dispatchEvent(new CustomEvent<CardCeremonyPayload>(CEREMONY_EVENT, { detail: payload }))
}

export function triggerPageTransition(targetUrl: string, label?: string) {
  if (isJsdom()) {
    try { location.assign(targetUrl) } catch { /* ignore in test */ }
    return
  }
  window.dispatchEvent(new CustomEvent<{ targetUrl: string; label?: string }>(TRANSITION_EVENT, {
    detail: { targetUrl, label },
  }))
}

export function GlassBadgeCelebration({
  payload,
  onDone,
}: {
  payload: CelebrationPayload
  onDone: () => void
}) {
  const { copy, language } = useSiteLanguage()
  const [leaving, setLeaving] = useState(false)
  const finishedRef = useRef(false)
  const closeTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(closeTimer.current), [])
  const duration = payload.durationMs ?? (payload.kind === 'login' ? 3800 : 3000)

  const finish = () => {
    if (finishedRef.current) return
    finishedRef.current = true
    if (isJsdom()) {
      onDone()
      payload.onComplete?.()
      return
    }
    setLeaving(true)
    closeTimer.current = window.setTimeout(() => {
      onDone()
      payload.onComplete?.()
    }, 240)
  }

  useEffect(() => {
    const timer = window.setTimeout(finish, duration)
    return () => window.clearTimeout(timer)
  }, [duration])

  const isLogin = payload.kind === 'login'
  const status = isLogin ? copy(['登录成功', 'Signed in']) : copy(['已到账', 'Paid'])
  const title = isLogin
    ? (payload.displayName?.trim()
      ? copy([`欢迎回来，${payload.displayName.trim()}`, `Welcome back, ${payload.displayName.trim()}`])
      : copy(['欢迎回来', 'Welcome back']))
    : (typeof payload.credits === 'number' && payload.credits > 0
      ? copy([`Credits 已到账 · +${creditsLabel(payload.credits)}`, `Credits added · +${creditsLabel(payload.credits)}`])
      : copy(['Credits 已到账', 'Credits added']))

  const subtitle = isLogin
    ? copy(['已为您同步双端资产与工作台', 'Your account and workspace are synced across devices'])
    : (typeof payload.balance === 'number'
      ? copy([`当前可用余额 ${creditsLabel(payload.balance)} Credits`, `Current balance: ${creditsLabel(payload.balance)} Credits`])
      : copy(['支付宝已确认付款，余额已同步刷新', 'Alipay payment confirmed and balance refreshed']))

  const fallback = (
      <div className="zv-badge-modal" onKeyDown={event => { if (event.key === 'Escape') finish() }}>
        {!isLogin && <div aria-hidden="true" className="zs-credit-waves"><i /><i /><i /></div>}
        <div className="zv-badge-stage">
          {isLogin && canRenderGlass()
            ? <GlassBadge className="zv-status-badge" speed={0.14} tint={0.9}>{status}</GlassBadge>
            : <span className="zv-status-badge">{status}</span>}
        </div>
        <h2>{title}</h2>
        <p>{subtitle}</p>
        <ActionButton
          type="button"
          autoFocus
          className="zv-badge-cta primary"
          onClick={finish}
        >
          <span>{isLogin ? copy(['立即进入工作台', 'Open workspace']) : copy(['我知道了', 'Continue'])}</span>
          <ArrowRight size={15} aria-hidden="true" />
        </ActionButton>
      </div>
  )

  return (
    <div
      className={`zv-v4-overlay${leaving ? ' is-leaving' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-testid="glass-badge-celebration"
      data-kind={payload.kind}
    >
      <Suspense fallback={fallback}>
        {!canRenderGlass() ? fallback : isLogin ? (
          <GlassBadgeUpgrade className="zs-success-badge" options={{
            locale: language === 'zh-CN' ? 'zh' : 'en',
            title: status, description: title + '\n' + subtitle,
            primaryLabel: copy(['立即进入工作台', 'Open workspace']),
            secondaryLabel: copy(['关闭', 'Close']),
            autoFocus: true, background: 'transparent',
            onUpgrade: finish,
            onOpenChange: open => { if (!open) finish() },
          }} />
        ) : <CreditsAdded title={title} subtitle={subtitle} onDone={finish} />}
      </Suspense>
    </div>
  )
}

export function ZsCardRevealModal({
  payload,
  onDone,
}: {
  payload: CardCeremonyPayload
  onDone: () => void
}) {
  const { copy, language } = useSiteLanguage()
  const [showCard, setShowCard] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const finishedRef = useRef(false)
  const closeTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(closeTimer.current), [])

  const finish = () => {
    if (finishedRef.current) return
    finishedRef.current = true
    if (isJsdom()) {
      onDone()
      payload.onComplete?.()
      return
    }
    setLeaving(true)
    closeTimer.current = window.setTimeout(() => {
      onDone()
      payload.onComplete?.()
    }, 240)
  }

  const nick = payload.displayName?.trim() || copy(['新成员', 'Member'])
  const greeting = copy([`您好，${nick}`, `Hello, ${nick}`])
  const sub = copy(['这是您的专有 ZS Card', 'This is your exclusive ZS Card'])
  const hint = copy([
    '可随时在「Credits 钱包 → 充值 / 账户中心」或「ZS Plan」查看您的专属卡片',
    'View your card anytime in Credits Wallet → Top up or ZS Plan',
  ])

  return (
    <div
      className={`zv-v4-overlay${leaving ? ' is-leaving' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={sub}
      data-testid="zs-card-ceremony"
    >
      {!showCard && canRenderGlass() ? (
        <Suspense fallback={<p role="status">{greeting}</p>}>
          <GlassBadgeUpgrade className="zs-success-badge" options={{
            locale: language === 'zh-CN' ? 'zh' : 'en',
            title: copy(['注册成功', 'Account created']),
            description: greeting + '\n' + sub,
            primaryLabel: copy(['查看我的 ZS Card', 'View my ZS Card']),
            secondaryLabel: copy(['开启智枢之旅', 'Enter ZSVerse']),
            autoFocus: true, background: 'transparent',
            onUpgrade: () => setShowCard(true),
            onOpenChange: open => { if (!open) finish() },
          }} />
        </Suspense>
      ) : (
      <div className="zv-ceremony-modal">
        <span className="zv-ceremony-kicker">
          <Sparkles size={13} aria-hidden="true" />
          {canRenderGlass() ? <GlassBadge speed={0.14} tint={0.9}>{copy(['注册成功', 'Account created'])}</GlassBadge>
            : copy(['专属编号已生成', 'Exclusive Member Card Issued'])}
        </span>
        <h2>{greeting}</h2>
        <p className="zv-ceremony-sub">{sub}</p>
        <div className="zv-ceremony-card-flip">
          <ZsMemberCard
            card={payload.card}
            nickname={nick}
            account={payload.account}
            balance={payload.balance}
            compact
          />
        </div>
        <p className="zv-ceremony-hint">{hint}</p>
        <div>
          <ActionButton type="button" className="zv-badge-cta zv-glass-sweep" onClick={finish}>
            <span>{copy(['开启智枢之旅', 'Enter ZSVerse'])}</span>
            <ArrowRight size={15} aria-hidden="true" />
          </ActionButton>
        </div>
      </div>
      )}
    </div>
  )
}

export function LiquidGlassTransitionOverlay({ label }: { label?: string }) {
  const { copy } = useSiteLanguage()
  return (
    <div className="zv-glass-transition" role="status" aria-live="polite" data-testid="liquid-glass-transition">
      <div className="zv-glass-transition-label">
        <Sparkles size={16} aria-hidden="true" />
        <span>{label || copy(['正在进入智枢万象工作台…', 'Entering ZSVerse Workspace…'])}</span>
      </div>
    </div>
  )
}

type CardWallet = Pick<Snapshot, 'zsCard' | 'credits' | 'hostedCredits' | 'welcomeCredits'>

export function CelebrationHost({ wallet }: { wallet?: CardWallet | null }) {
  const [celebration, setCelebration] = useState<CelebrationPayload | null>(null)
  const [ceremony, setCeremony] = useState<CardCeremonyPayload | null>(null)
  const [transition, setTransition] = useState<{ targetUrl: string; label?: string } | null>(null)

  useEffect(() => {
    const clearFeedback = () => {
      setCelebration(null)
      setCeremony(null)
    }
    window.addEventListener('billing-identity-changed', clearFeedback)
    window.addEventListener('zs-session-changed', clearFeedback)
    const onCelebrate = (event: Event) => {
      const detail = (event as CustomEvent<CelebrationPayload>).detail
      if (detail) setCelebration(detail)
    }
    const onCeremony = (event: Event) => {
      const detail = (event as CustomEvent<CardCeremonyPayload>).detail
      if (detail?.card?.newlyIssued && detail.card.cardNumber) setCeremony(detail)
    }
    const onTransition = (event: Event) => {
      const detail = (event as CustomEvent<{ targetUrl: string; label?: string }>).detail
      if (!detail?.targetUrl) return
      const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      const show = () => setTransition(detail)
      const control = document.querySelector<HTMLElement>('[data-theme-toggle]')
      if (!reduced && control && canRenderGlass()) {
        void import('../leibox/glass-sweep').then(({sweepFrom,sweepPage})=>{
          if (!sweepPage({...sweepFrom(control,'center'), from:'top', work:Promise.resolve(), change:show,
              tune:{gather:100,run:410}, colors:['#89cfff','#1465ce','#d6ebff','#4786ce']})) show()
        }).catch(show)
      } else show()
      window.setTimeout(() => {
        location.assign(detail.targetUrl)
      }, reduced ? 80 : 640)
    }
    window.addEventListener(CELEBRATION_EVENT, onCelebrate)
    window.addEventListener(CEREMONY_EVENT, onCeremony)
    window.addEventListener(TRANSITION_EVENT, onTransition)
    return () => {
      window.removeEventListener('billing-identity-changed', clearFeedback)
      window.removeEventListener('zs-session-changed', clearFeedback)
      window.removeEventListener(CELEBRATION_EVENT, onCelebrate)
      window.removeEventListener(CEREMONY_EVENT, onCeremony)
      window.removeEventListener(TRANSITION_EVENT, onTransition)
    }
  }, [])

  const balance = wallet && extractZsCard(wallet)?.cardNumber === ceremony?.card.cardNumber
    ? availableCredits(wallet)
    : ceremony?.balance
  return (
    <>
      {ceremony && <ZsCardRevealModal key={ceremony.card.cardNumber} payload={{ ...ceremony, balance }} onDone={() => setCeremony(current => current === ceremony ? null : current)} />}
      {!ceremony && celebration && <GlassBadgeCelebration payload={celebration} onDone={() => setCelebration(current => current === celebration ? null : current)} />}
      {transition && <LiquidGlassTransitionOverlay label={transition.label} />}
    </>
  )
}
