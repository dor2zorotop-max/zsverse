import { useEffect, useRef, useState } from 'react'
import { HammerheadChart } from '../byunie/hammerhead-chart/HammerheadChart'
import './zs-hammerhead.css'

const DESKTOP_FINE_QUERY = '(min-width: 768px) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)'
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'
const COARSE_OR_NO_HOVER_QUERY = '(hover: none), (pointer: coarse)'
const IDLE_HIDE_DELAY_MS = 900
const FADE_OUT_MS = 190

let activeSharkHost: HTMLDivElement | null = null

function wipeHostCanvas(host: HTMLElement | null) {
  if (!host) return
  const surfaces = host.querySelectorAll<HTMLElement>('[data-motion-surface]')
  surfaces.forEach(surface => {
    const canvas = surface.shadowRoot?.querySelector<HTMLCanvasElement>('canvas')
    const ctx = canvas?.getContext?.('2d')
    if (canvas && ctx) {
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.restore()
    }
  })
}

function clearHostState(host: HTMLElement | null) {
  if (!host) return
  delete host.dataset.swimming
  delete host.dataset.fading
  host.style.visibility = 'hidden'
  host.style.transform = ''
  wipeHostCanvas(host)
}

function isHammerheadEligible(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  if (window.innerWidth > 0 && window.innerWidth < 768) return false
  if (window.matchMedia(REDUCED_MOTION_QUERY).matches) return false
  if (window.matchMedia(COARSE_OR_NO_HOVER_QUERY).matches) return false
  return window.matchMedia(DESKTOP_FINE_QUERY).matches
}

function hasBlockingModalOpen(): boolean {
  if (typeof document === 'undefined') return false
  const modal = document.querySelector<HTMLElement>(
    '[role="dialog"][aria-modal="true"], .ant-modal-wrap:not([style*="display: none"])',
  )
  if (!modal) return false
  const style = window.getComputedStyle(modal)
  return style.display !== 'none' && style.visibility !== 'hidden'
}

export function ZsHammerhead({ variant = 'page' }: { variant?: 'hero' | 'page' }) {
  const ref = useRef<HTMLDivElement>(null)
  const [eligible, setEligible] = useState<boolean>(() => isHammerheadEligible())

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const desktopMedia = window.matchMedia(DESKTOP_FINE_QUERY)
    const reducedMedia = window.matchMedia(REDUCED_MOTION_QUERY)
    const coarseMedia = window.matchMedia(COARSE_OR_NO_HOVER_QUERY)
    const syncEligibility = () => {
      const next = isHammerheadEligible()
      setEligible(next)
      if (!next) clearHostState(ref.current)
    }
    syncEligibility()
    desktopMedia.addEventListener('change', syncEligibility)
    reducedMedia.addEventListener('change', syncEligibility)
    coarseMedia.addEventListener('change', syncEligibility)
    window.addEventListener('resize', syncEligibility, { passive: true })
    return () => {
      desktopMedia.removeEventListener('change', syncEligibility)
      reducedMedia.removeEventListener('change', syncEligibility)
      coarseMedia.removeEventListener('change', syncEligibility)
      window.removeEventListener('resize', syncEligibility)
    }
  }, [])

  useEffect(() => {
    const node = ref.current
    if (!eligible || !node) {
      clearHostState(node)
      return
    }

    // Prevent stacked multi-instance ghosts if remounted or mounted twice
    if (activeSharkHost && activeSharkHost !== node) {
      clearHostState(activeSharkHost)
    }
    activeSharkHost = node

    let lastX = 0
    let idleTimer = 0
    let fadeTimer = 0
    let disposed = false

    function clearTimers() {
      if (idleTimer) {
        window.clearTimeout(idleTimer)
        idleTimer = 0
      }
      if (fadeTimer) {
        window.clearTimeout(fadeTimer)
        fadeTimer = 0
      }
    }

    function clearImmediately() {
      clearTimers()
      clearHostState(node)
    }

    function startIdleFade() {
      idleTimer = 0
      if (disposed || !node || !node.hasAttribute('data-swimming')) return
      node.dataset.fading = ''
      fadeTimer = window.setTimeout(() => {
        fadeTimer = 0
        clearImmediately()
      }, FADE_OUT_MS)
    }

    function onPointerMove(event: PointerEvent) {
      if (disposed || !node) return
      if (
        !isHammerheadEligible()
        || document.hidden
        || event.pointerType !== 'mouse'
        || hasBlockingModalOpen()
        || event.clientX <= 0
        || event.clientY <= 0
        || event.clientX >= window.innerWidth
        || event.clientY >= window.innerHeight
      ) {
        clearImmediately()
        return
      }
      if (activeSharkHost && activeSharkHost !== node) {
        clearHostState(activeSharkHost)
        activeSharkHost = node
      }
      clearTimers()
      delete node.dataset.fading
      const right = event.clientX >= lastX
      lastX = event.clientX
      const x = Math.max(0, Math.min(window.innerWidth - 124, event.clientX + (right ? -136 : 12)))
      const y = event.clientY + 90 > window.innerHeight ? event.clientY - 86 : event.clientY + 14
      node.style.visibility = 'visible'
      node.style.transform = `translate3d(${x}px, ${y}px, 0) scaleX(${right ? 1 : -1})`
      if (!node.hasAttribute('data-swimming')) node.dataset.swimming = ''
      idleTimer = window.setTimeout(startIdleFade, IDLE_HIDE_DELAY_MS)
    }

    function onWindowMouseOut(event: MouseEvent) {
      if (!event.relatedTarget) clearImmediately()
    }

    function onVisibilityChange() {
      if (document.hidden) clearImmediately()
    }

    function onFocusIn(event: FocusEvent) {
      const target = event.target as HTMLElement | null
      if (target?.closest?.('[role="dialog"], .ant-modal-wrap')) {
        clearImmediately()
      }
    }

    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointercancel', clearImmediately, { passive: true })
    window.addEventListener('blur', clearImmediately)
    window.addEventListener('pagehide', clearImmediately)
    window.addEventListener('mouseout', onWindowMouseOut)
    window.addEventListener('resize', clearImmediately, { passive: true })
    document.documentElement.addEventListener('pointerleave', clearImmediately)
    document.addEventListener('mouseleave', clearImmediately)
    document.addEventListener('visibilitychange', onVisibilityChange)
    document.addEventListener('focusin', onFocusIn)

    return () => {
      disposed = true
      clearImmediately()
      if (activeSharkHost === node) activeSharkHost = null
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointercancel', clearImmediately)
      window.removeEventListener('blur', clearImmediately)
      window.removeEventListener('pagehide', clearImmediately)
      window.removeEventListener('mouseout', onWindowMouseOut)
      window.removeEventListener('resize', clearImmediately)
      document.documentElement.removeEventListener('pointerleave', clearImmediately)
      document.removeEventListener('mouseleave', clearImmediately)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      document.removeEventListener('focusin', onFocusIn)
    }
  }, [eligible])

  if (!eligible || typeof IntersectionObserver === 'undefined') return null
  return (
    <div
      ref={ref}
      className={`zs-hammerhead${variant === 'hero' ? ' is-hero' : ''}`}
      data-testid="zs-hammerhead"
      data-variant={variant}
      aria-hidden="true"
    >
      <HammerheadChart options={{ pointerOnly: true }} />
    </div>
  )
}
