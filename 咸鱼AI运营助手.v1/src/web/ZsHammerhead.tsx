import { useEffect, useRef } from 'react'
import { HammerheadChart } from '../byunie/hammerhead-chart/HammerheadChart'
import './zs-hammerhead.css'

export function ZsHammerhead() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = ref.current
    if (!node || !window.matchMedia) return
    const enabled = window.matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)')
    let lastX = 0
    let hideTimer = 0
    function hide() {
      window.clearTimeout(hideTimer)
      delete node!.dataset.swimming
    }
    function swim(event: PointerEvent) {
      if (!enabled.matches || event.pointerType !== 'mouse') return
      const right = event.clientX >= lastX
      lastX = event.clientX
      const x = Math.max(0, Math.min(innerWidth - 124, event.clientX + (right ? -136 : 12)))
      const y = event.clientY + 90 > innerHeight ? event.clientY - 86 : event.clientY + 14
      node!.style.transform = `translate3d(${x}px, ${y}px, 0) scaleX(${right ? 1 : -1})`
      if (!node!.hasAttribute('data-swimming')) node!.dataset.swimming = ''
      window.clearTimeout(hideTimer)
      hideTimer = window.setTimeout(hide, 900)
    }
    window.addEventListener('pointermove', swim)
    window.addEventListener('blur', hide)
    document.documentElement.addEventListener('pointerleave', hide)
    enabled.addEventListener('change', hide)
    return () => {
      hide()
      enabled.removeEventListener('change', hide)
      window.removeEventListener('pointermove', swim)
      window.removeEventListener('blur', hide)
      document.documentElement.removeEventListener('pointerleave', hide)
    }
  }, [])
  if (typeof IntersectionObserver === 'undefined') return null
  return <div ref={ref} className="zs-hammerhead" aria-hidden="true">
    <HammerheadChart options={{ pointerOnly: true }} />
  </div>
}
