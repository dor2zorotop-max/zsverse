import { ActionButton } from './GlassControls'
import {label as uiLabel} from '../web/siteLocale'
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react'
import { useEffect, useState } from 'react'
import { PlatformIcon } from './PlatformIcon'
import type { TargetPlatform } from '../types'

export interface PostPreviewCarouselProps {
  platform: TargetPlatform
  title: string
  body: string
  images?: string[]
}

/** Shared, deterministic preview used by Today and the publish workbench. */
export function PostPreviewCarousel({ platform, title, body, images = [] }: PostPreviewCarouselProps) {
  const slides = images.length ? images : [null]
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  useEffect(() => {
    if (paused || slides.length < 2) return undefined
    const timer = window.setInterval(() => setIndex(current => (current + 1) % slides.length), 1000)
    return () => window.clearInterval(timer)
  }, [paused, slides.length])
  const image = slides[index]
  return <section className={`post-preview-carousel preview-${platform}`} aria-label={`${platform} preview`} onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
    <div className="post-preview-media">{image ? <img src={image} alt="" /> : <div className="post-preview-placeholder"><span className="zv-platform-badge is-size-24"><PlatformIcon platform={platform} size={24} decorative /><span>{platform === 'xiaohongshu' ? '小红书封面预览' : '闲鱼商品图预览'}</span></span></div>}<ActionButton className="preview-arrow previous" type="button" aria-label={uiLabel("上一张")} onClick={() => setIndex(current => (current - 1 + slides.length) % slides.length)}><ChevronLeft size={16} /></ActionButton><ActionButton className="preview-arrow next" type="button" aria-label={uiLabel("下一张")} onClick={() => setIndex(current => (current + 1) % slides.length)}><ChevronRight size={16} /></ActionButton></div>
    <div className="post-preview-copy"><strong>{title || '未命名内容'}</strong><p>{body}</p></div>
    <div className="post-preview-controls"><ActionButton className="icon-button" type="button" aria-label={paused ? '继续轮播' : '暂停轮播'} onClick={() => setPaused(current => !current)}>{paused ? <Play size={14} /> : <Pause size={14} />}</ActionButton><div className="preview-dots">{slides.map((_, dot) => <ActionButton type="button" key={dot} className={dot === index ? 'active' : ''} aria-label={`第 ${dot + 1} 张`} onClick={() => setIndex(dot)} />)}</div><small>{index + 1}/{slides.length}</small></div>
  </section>
}
