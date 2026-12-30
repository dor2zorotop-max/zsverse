import { ActionButton, canRenderGlass } from '../components/GlassControls'
import { GlassToaster, toast } from '../leibox/glass-toast'
import '../components/glass-utilities.css'
import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, CircleAlert, Gift, Info, X } from 'lucide-react'
import { useSiteLanguage } from '../web/siteLocale'
import { dismissToast, useToast, visibleNotices } from './toast'
import './notifications.css'

function Card({ item }: { item: ReturnType<typeof useToast>[number] }) {
  const { copy } = useSiteLanguage()
  const [leaving, setLeaving] = useState(false)
  const [paused, setPaused] = useState(false)
  const remainingRef = useRef(item.duration || 3500)
  const startedRef = useRef(Date.now())

  const beginDismiss = () => {
    if (typeof navigator !== 'undefined' && navigator.userAgent.includes('jsdom')) {
      dismissToast(item.id)
      return
    }
    setLeaving(true)
    window.setTimeout(() => dismissToast(item.id), 200)
  }

  useEffect(() => {
    remainingRef.current = item.duration || 3500
    setLeaving(false)
  }, [item.id, item.duration])

  useEffect(() => {
    if (paused || leaving) return
    startedRef.current = Date.now()
    const timer = window.setTimeout(() => beginDismiss(), remainingRef.current)
    return () => window.clearTimeout(timer)
  }, [item.id, paused, leaving])

  const onEnter = () => {
    remainingRef.current = Math.max(450, remainingRef.current - (Date.now() - startedRef.current))
    setPaused(true)
  }
  const onLeave = () => setPaused(false)

  const welcome = item.kind === 'welcome'
  const Icon = welcome
    ? Gift
    : item.kind === 'success'
      ? CheckCircle2
      : item.kind === 'info'
        ? Info
        : item.kind === 'warning'
          ? AlertTriangle
          : CircleAlert

  return (
    <div
      className={`zs-notice ${item.kind}${leaving ? ' leaving' : ''}${paused ? ' paused' : ''}`}
      role={item.kind === 'error' ? 'alert' : 'status'}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
    >
      <Icon className="zs-notice-icon" size={18} aria-hidden="true" />
      <div className="zs-notice-body">
        {welcome ? (
          <>
            <strong>{copy(['欢迎加入智枢万象！', 'Welcome to ZSVerse!'])}</strong>
            <p>{copy(['您的新人体验额度已到账。', 'Your welcome credits are ready.'])}</p>
            <b>+50 Credits</b>
            <p>{copy(['开启您的第一次 AI 创作。', 'Start your first AI creation.'])}</p>
            <ActionButton
              className="zs-notice-cta"
              onClick={() => {
                window.dispatchEvent(new Event('zs-open-assistant'))
                beginDismiss()
              }}
            >
              {copy(['立即体验', 'Get started'])}
            </ActionButton>
          </>
        ) : (
          item.message
        )}
      </div>
      <ActionButton
        className="zs-notice-close"
        aria-label={copy(['关闭通知', 'Dismiss notification'])}
        onClick={beginDismiss}
      >
        <X size={15} />
      </ActionButton>
      {item.duration > 0 && (
        <i
          className="zs-notice-bar"
          aria-hidden="true"
          style={{ animationDuration: `${item.duration}ms` }}
        />
      )}
    </div>
  )
}

export default function Toast() {
  const items = useToast()
  const native = canRenderGlass()
  const shown = useRef(new Set<number>())
  useEffect(() => {
    if (!native) return
    const notifications = items.filter(item => item.kind !== 'welcome')
    for (const id of shown.current) {
      if (!notifications.some(item => item.id === id)) {
        shown.current.delete(id)
        toast.dismiss(String(id))
      }
    }
    for (const item of notifications) {
      if (item.kind === 'welcome' || shown.current.has(item.id)) continue
      shown.current.add(item.id)
      toast[item.kind](item.message, {
        id: String(item.id), duration:item.duration, onDismiss:()=>dismissToast(item.id),
      })
    }
  },[items,native])
  return (
    <aside aria-live="polite" className="zs-notices">
      {native && <GlassToaster side="bottom" gather={false} maxVisible={3} labels={{less:"收起",clear:"清空"}}/>}
      {visibleNotices(items.filter(item=>!native || item.kind==='welcome')).map(item => (
        <Card key={item.id} item={item} />
      ))}
    </aside>
  )
}
