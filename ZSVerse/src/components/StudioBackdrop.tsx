import { useEffect, useRef, useState } from 'react'
import { PlatformIcon } from './PlatformIcon'
import { useSiteLanguage } from '../web/siteLocale'
import type { SampleCard } from '../web/samples'
import './studio-backdrop.css'

export function StudioBackdrop({ samples, posts = false }: { samples: readonly SampleCard[]; posts?: boolean }) {
  const { copy } = useSiteLanguage()
  const host = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({width: 1200, height: 900})

  useEffect(() => {
    if (!host.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize(entry.contentRect)
    })
    observer.observe(host.current)
    return () => observer.disconnect()
  }, [])

  // Overscan for the tilt, then repeat each complete strip for a seamless loop.
  const pitch = size.width < 640 ? 146 : 200
  const columns = Math.max(5, Math.ceil((size.width + size.height * 0.16) / pitch) + 1)
  const rows = Math.ceil((size.height + size.width * 0.16) / pitch) + 1
  return (
    <div className="zv-studio-diag-bg" aria-hidden="true">
      <div ref={host} className="zv-studio-window">
        {samples.length > 0 && (
          <div className="zv-studio-plane" style={{width: columns * pitch, height: rows * pitch}}>
            {Array.from({length: rows}, (_, row) => (
              <div className="zv-diag-row" key={row} style={{height: pitch, animationDuration: `${columns * (row % 2 ? 6 : 5)}s`}}>
                {Array.from({length: columns * 2}, (_, column) => {
                  const index = (row * 3 + column % columns) % samples.length
                  if (posts) {
                    const sample = samples[index]!
                    const pid = index % 2 ? 'xiaohongshu' : 'douyin'
                    return <figure key={column} className="creation-sample">
                      <img src={sample.src} alt="" decoding="async" />
                      <figcaption>{copy(sample.title)}</figcaption>
                      <small className="zv-platform-badge">
                        <PlatformIcon platform={pid} size={16} decorative />
                        <span>{pid === 'xiaohongshu' ? copy(['小红书', 'Xiaohongshu']) : copy(['抖音', 'Douyin'])}</span>
                      </small>
                    </figure>
                  }
                  return <img key={column} src={samples[index]!.src} alt="" decoding="async" />
                })}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
