import { useEffect, useMemo, useRef } from 'react'
import { BorderBeam } from '../../byunie/border-beam/BorderBeam'
import { ShaderFlood } from '../../byunie/shader-flood/ShaderFlood'
import { canRenderGlass } from '../../components/GlassControls'

const colors: Record<string, [string, string, string]> = {
  'ZV-C100': ['#087c72', '#21dab5', '#aafbdc'],
  'ZV-C500': ['#006bc1', '#21bcfb', '#b0edff'],
  'ZV-C1000': ['#2634bf', '#5376ff', '#b5c9ff'],
  'ZV-C3000': ['#7020bd', '#b168ff', '#efbaff'],
  'ZV-C10000': ['#b85409', '#ffae24', '#fff2ac'],
}

// Fit the two original demo surfaces to the real card. Only their visual layers paint.
const surfaceStyle = `
  :host, .motion-frame, .motion-body, .sf-container, .sf-scene, .sf-stage, .sf-grid,
  .sf-card, .library-demo, .library-visual, .library-visual > div, [data-beam] {
    height: 100% !important;
    min-height: 0 !important;
    width: 100% !important;
    padding: 0;
    background: transparent;
    border: 0;
  }
  .sf-grid { grid-template-columns: 1fr; }
  .sf-card > *, .library-visual section { display: none; }
`

export function PackMotion({ sku, featured }: { sku: string; featured?: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const flood = useMemo(() => ({
    items: [{ title: '', description: '', colors: colors[sku] ?? colors['ZV-C500'] }],
  }), [sku])
  const beam = useMemo(() => ({
    showControls: false, strength: featured ? 1 : 0.36, colorVariant: featured ? 'colorful' as const : 'ice' as const,
  }), [featured])

  useEffect(() => {
    const pack = host.current?.parentElement
    if (!pack) return
    const motion = host.current!
    const surfaces = motion.querySelectorAll('[data-motion-surface]')
    for (const surface of surfaces) {
      const style = document.createElement('style')
      style.textContent = surfaceStyle
      surface.shadowRoot?.append(style)
    }
    const target = motion.querySelector('[data-motion-component="shader-flood"] [data-motion-surface]')?.shadowRoot?.querySelector('.sf-card')
    if (!target) return
    const forward = (event: PointerEvent) => {
      const enter = event.type === 'pointerenter'
      if (enter && pack.matches(':disabled')) return
      target.dispatchEvent(new PointerEvent(enter ? 'pointerover' : 'pointerout', {
        bubbles: true, clientX: event.clientX, clientY: event.clientY, pointerType: event.pointerType,
      }))
      motion.toggleAttribute('data-flood-active', target.getAttribute('data-active') === 'true')
    }
    pack.addEventListener('pointerenter', forward)
    pack.addEventListener('pointerleave', forward)
    pack.addEventListener('pointercancel', forward)
    return () => {
      pack.removeEventListener('pointerenter', forward)
      pack.removeEventListener('pointerleave', forward)
      pack.removeEventListener('pointercancel', forward)
    }
  }, [sku])

  if (!canRenderGlass()) return null
  return (
    <div ref={host} className="zs-pack-motion" aria-hidden="true" inert>
      <ShaderFlood options={flood} />
      <BorderBeam options={beam} />
    </div>
  )
}
