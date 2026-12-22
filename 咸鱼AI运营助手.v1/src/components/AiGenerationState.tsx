import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { playImageMotion } from './LibraryParticles'
import { useSiteLanguage } from '../web/siteLocale'
import './ai-generation-state.css'

const Generating = lazy(async () => ({ default: (await import('../byunie/ai-generating/AiImageGeneration')).AiImageGeneration }))

type GenerationProps = {
  image?: boolean
  startedAt?: number | string
  progress?: number
  label?: string
}

function estimatedPercent(start: number, image: boolean) {
  const tau = image ? 45000 : 18000
  return Math.max(1, Math.min(97, Math.floor(98 - 97 * Math.exp((start - Date.now()) / tau))))
}

export function AiGenerationState({ image = false, startedAt, progress, label }: GenerationProps) {
  const { copy } = useSiteLanguage()
  const indicator = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!image) return
    const frame = requestAnimationFrame(() => {
      indicator.current?.scrollIntoView?.({ block: 'center', behavior: 'instant' })
    })
    return () => cancelAnimationFrame(frame)
  }, [image])
  const [mountedAt] = useState(Date.now)
  const timestamp = typeof startedAt === 'string' ? Date.parse(startedAt) : startedAt
  const start = timestamp && Number.isFinite(timestamp) ? timestamp : mountedAt
  const [estimate, setEstimate] = useState(() => estimatedPercent(start, image))
  const measured = typeof progress === 'number' && Number.isFinite(progress) && progress >= 0 && progress <= 100
  useEffect(() => {
    if (measured) return
    setEstimate(estimatedPercent(start, image))
    const timer = window.setInterval(() => {
      const value = estimatedPercent(start, image)
      setEstimate(value)
      if (value >= 97) window.clearInterval(timer)
    }, 900)
    return () => window.clearInterval(timer)
  }, [image, start, measured])
  const percentText = `${measured ? Math.floor(progress) : estimate}%`
  return <div ref={indicator} role="status" className={image ? 'zs-thinking ai-generating' : 'zs-thinking zs-gpt-inline'}>
    {image ? (
      <>
        {typeof IntersectionObserver !== 'undefined' && typeof ResizeObserver !== 'undefined' && <Suspense fallback={null}>
          <Generating className="zs-generation-art"/>
        </Suspense>}
        <span className="zs-thinking-label">{label ?? copy(['正在生成图片…', 'Generating image…'])}</span>
      </>
    ) : (
      <div className="zs-gpt-inline-row">
        <span className="zs-gpt-pulse-dot" aria-hidden="true" />
        <span className="zs-gpt-shimmer-text">{label ?? copy(['正在思考并组织回复…', 'Thinking…'])}</span>
      </div>
    )}
    <strong className="zs-thinking-pct" aria-live="off">{percentText}</strong>
  </div>
}

export function AiImageReveal({ children }: { children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = host.current
    if (!element) return
    let dispose: (() => void) | undefined
    const reveal = () => {
      const image = element.querySelector('img')
      if (image?.naturalWidth && !dispose) dispose = playImageMotion(image, element)
    }
    element.addEventListener('load', reveal, true)
    reveal()
    return () => {
      element.removeEventListener('load', reveal, true)
      dispose?.()
    }
  }, [])
  return <div ref={host} className="image-dust-disintegration">
    {children}
  </div>
}
