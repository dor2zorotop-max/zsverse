import './zs-diamond.css'
import { ActionButton } from './GlassControls'
import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { Sparkles } from 'lucide-react'
import { creditsLabel } from '../features/billing/Presentation'
import { maskAccountLabel, type ZsCardInfo } from '../features/billing/wallet'
import { useSiteLanguage } from '../web/siteLocale'
import './zs-v4-glass.css'

export type ZsMemberCardProps = {
  card?: ZsCardInfo | null
  cardNumber?: string | null
  nickname?: string | null
  account?: string | null
  balance?: number | null
  preview?: boolean
  compact?: boolean
  ctaLabel?: string
  onCta?: () => void
  className?: string
}

function SilverEmbossEmblem() {
  return (
    <img
      className="zv-zs-card-crystal"
      src="/brand/logo/zsverse-mark-silver-emboss.svg"
      width={54}
      height={54}
      alt=""
      aria-hidden="true"
      decoding="async"
      data-testid="zs-card-emblem"
    />
  )
}

export function ZsMemberCard({
  card,
  cardNumber,
  nickname,
  account,
  balance,
  preview = false,
  compact = false,
  ctaLabel,
  onCta,
  className,
}: ZsMemberCardProps) {
  const { copy } = useSiteLanguage()
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 72, gy: 22, active: false })
  const [pulsing, setPulsing] = useState(false)
  const prevBalance = useRef<number | null | undefined>(balance)

  useEffect(() => {
    if (typeof balance === 'number' && typeof prevBalance.current === 'number' && balance !== prevBalance.current) {
      setPulsing(true)
      const timer = window.setTimeout(() => setPulsing(false), 560)
      prevBalance.current = balance
      return () => window.clearTimeout(timer)
    }
    prevBalance.current = balance
  }, [balance])

  const resolvedNumber = (card?.cardNumber ?? cardNumber ?? '').trim()
  const displayNo = resolvedNumber || (preview ? '••••••' : '------')
  const holderName = nickname?.trim() || (preview ? copy(['智枢会员', 'ZSVerse Member']) : copy(['已登录账户', 'Signed-in Account']))
  const holderAccount = account ? maskAccountLabel(account) : (preview ? copy(['登录后领取您的专属编号 ZS Card', 'Sign in to claim your exclusive ZS Card']) : '—')
  const balanceText = preview
    ? '—'
    : balance === null || balance === undefined
      ? copy(['待刷新', 'Pending'])
      : creditsLabel(balance)

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1
    const ny = ((event.clientY - rect.top) / rect.height) * 2 - 1
    const rx = Math.max(-8, Math.min(8, -ny * 8))
    const ry = Math.max(-10, Math.min(10, nx * 10))
    const gx = Math.round(50 - nx * 36)
    const gy = Math.round(50 - ny * 36)
    setTilt({ rx, ry, gx, gy, active: true })
  }

  const handlePointerLeave = useCallback(() => {
    setTilt({ rx: 0, ry: 0, gx: 72, gy: 22, active: false })
  }, [])

  useEffect(() => {
    window.addEventListener('blur', handlePointerLeave)
    return () => window.removeEventListener('blur', handlePointerLeave)
  }, [handlePointerLeave])

  const cardStyle = {
    '--zv-rx': `${tilt.rx.toFixed(2)}deg`,
    '--zv-ry': `${tilt.ry.toFixed(2)}deg`,
    '--zv-gx': `${tilt.gx}%`,
    '--zv-gy': `${tilt.gy}%`,
  } as CSSProperties

  return (
    <div className={`zv-zs-card-stage${compact ? ' is-compact' : ''}${className ? ` ${className}` : ''}`}>
      <div
        className={`zv-zs-card${tilt.active ? ' is-tilting' : ''}`}
        style={cardStyle}
        data-testid="zs-member-card"
        data-card-number={resolvedNumber || ''}
        onPointerMove={handlePointerMove}
        onPointerUp={event => { if (event.pointerType === 'touch') handlePointerLeave() }}
        onPointerLeave={handlePointerLeave}
        onPointerCancel={handlePointerLeave}
      >
        <div className="zv-zs-card-sheen" aria-hidden="true" />
        <div className="zs-diamond-cut" aria-hidden="true" />
        <SilverEmbossEmblem />

        <div className="zv-zs-card-top">
          <div className="zv-zs-card-brand">
            <span className="zv-zs-card-chip" aria-hidden="true" />
            <span className="zv-zs-card-brand-word">ZSVerse</span>
          </div>
        </div>

        <div className="zv-zs-card-mid">
          <div className="zv-zs-card-number" aria-label={`ZS Card No. ${displayNo}`}>
            <em>No.</em>
            <i aria-hidden="true" />
            <span>{displayNo}</span>
          </div>

          <div className="zv-zs-card-balance-row">
            <span className="zv-zs-card-balance-label">{copy(['余额', 'Balance'])}</span>
            <strong className={`zv-zs-card-balance-val${pulsing ? ' is-pulsing' : ''}`}>{balanceText}</strong>
            {!preview && <span className="zv-zs-card-balance-unit">Credits</span>}
          </div>

          {preview && onCta && (
            <ActionButton type="button" className="zv-zs-card-preview-cta zv-glass-sweep" onClick={onCta}>
              <Sparkles size={13} aria-hidden="true" />
              {ctaLabel || copy(['登录领取专属 ZS Card', 'Sign in for your ZS Card'])}
            </ActionButton>
          )}
        </div>

        <div className="zv-zs-card-bottom">
          <div className="zv-zs-card-holder">
            <strong>{holderName}</strong>
            <span>{holderAccount}</span>
          </div>
          <div className="zv-zs-card-stamp">
            <strong>ZS Card</strong>
            <small>ZSVerse Member</small>
          </div>
        </div>
      </div>
    </div>
  )
}
