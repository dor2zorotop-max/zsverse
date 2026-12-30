import { Children, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useSamples } from '../web/samples'
import { useSiteLanguage } from '../web/siteLocale'
import { StudioBackdrop } from './StudioBackdrop'
import './creation-stage.css'

export function CreationBackdrop({ active }: { active: boolean }) {
  const samples = useSamples()
  const { copy } = useSiteLanguage()
  return <>
    <div className={active ? 'creation-posts subdued' : 'creation-posts'}>
      <StudioBackdrop samples={samples} posts />
    </div>
    {!active && <h2 className="creation-greeting">{copy(['您好，准备好迸发灵感了吗？', 'Hello, ready for a spark of inspiration?'])}</h2>}
  </>
}

export function PostCarousel({ children }: { children: ReactNode }) {
  const posts = Children.toArray(children)
  const [index, setIndex] = useState(0)
  const { copy } = useSiteLanguage()
  if (!posts.length) return null
  const current = Math.min(index, posts.length - 1)
  const step = (delta: number) => setIndex((current + delta + posts.length) % posts.length)
  return <section className="creation-results" tabIndex={posts.length > 1 ? 0 : undefined}
    onKeyDown={event => {
      if (event.target !== event.currentTarget && !(event.target as Element).closest('.creation-controls')) return
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      step(event.key === 'ArrowRight' ? 1 : -1)
    }}>
    {posts.length > 1 && <div className="creation-controls">
      <button type="button" aria-label={copy(['上一篇', 'Previous post'])} onClick={() => step(-1)}><ChevronLeft size={18} /></button>
      <span aria-live="polite">{current + 1} / {posts.length}</span>
      <button type="button" aria-label={copy(['下一篇', 'Next post'])} onClick={() => step(1)}><ChevronRight size={18} /></button>
    </div>}
    {posts.map((post, i) => <div key={i} hidden={i !== current} className="creation-slide">{post}</div>)}
  </section>
}
