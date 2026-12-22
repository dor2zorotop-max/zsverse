import { useLayoutEffect, useRef } from 'react'
import { mountDistortionWaves } from '../byunie/distortion-waves/DistortionWavesEngine.js'
import { useSiteLanguage } from '../web/siteLocale'

export function CreditsAdded({ title, subtitle, onDone }: {
  title: string
  subtitle: string
  onDone: () => void
}) {
  const { copy } = useSiteLanguage()
  const host = useRef<HTMLDivElement>(null)
  const confirmed = copy(['支付成功', 'Payment confirmed'])
  const added = copy(['Credits 已到账', 'Credits added'])
  const paid = copy(['支付宝已确认付款', 'Payment confirmed by Alipay'])
  const available = copy(['可用于 AI 对话与创作', 'Ready for AI chat and creation'])
  const continueLabel = copy(['完成', 'Done'])
  const finish = useRef(onDone)
  finish.current = onDone

  useLayoutEffect(() => {
    const wave = mountDistortionWaves(host.current!, {
      type: 'center', palette: 'green', showControls: false, height: 0,
    })
    const style = document.createElement('style')
    style.textContent = '.dw-scene { background: transparent; padding: 0; }'
    wave.root.append(style)
    // Replace both layers before the engine snapshots them for the transition.
    for (const layer of wave.root.querySelectorAll<HTMLElement>('.dw-layer')) {
      layer.querySelector('.dw-title')!.textContent = layer.getAttribute('data-dw-layer') === 'content' ? confirmed : added
      layer.querySelector('.dw-caption')!.textContent = subtitle
      const details = [title, paid, available]
      layer.querySelectorAll('.dw-checklist li > span:last-child').forEach((label, index) => {
        label.textContent = details[index] ?? ''
      })
    }
    const button = wave.root.querySelector<HTMLButtonElement>('[data-dw-cta]')!
    button.textContent = continueLabel
    button.addEventListener('click', event => {
      event.stopImmediatePropagation()
      finish.current()
    }, { capture: true })
    button.focus({ preventScroll: true })
    const start = window.setTimeout(() => {
      wave.update({ revealed: true })
      button.textContent = continueLabel
    }, 220)
    return () => {
      window.clearTimeout(start)
      wave.destroy()
    }
  }, [confirmed, added, paid, available, continueLabel, title, subtitle])

  return <div className="zs-credits-added" data-motion-component="distortion-waves" ref={host}
    onKeyDown={event => { if (event.key === 'Escape') onDone() }} />
}
