import { Button, ActionButton } from '../components/GlassControls'
import { useEffect, useState } from 'react'
import { Modal } from 'antd'
import { Download, Sparkles } from 'lucide-react'
import { PlatformIcon, normalizePlatformId } from '../components/PlatformIcon'
import { resolveImageExt } from '../components/PokerImageDeck'
import { notify } from '../mvp/toast'
import { downloadFile } from './api'
import { useSiteLanguage } from './siteLocale'
import { originalBlob, type SampleCard } from './samples'
import './sample-gallery.css'

export function SampleGallery({ samples, onApply, marquee = false }: {
  samples: readonly SampleCard[]
  onApply: (sample: SampleCard) => void
  marquee?: boolean
}) {
  const { copy } = useSiteLanguage()
  const [category, setCategory] = useState('all')
  const [limit, setLimit] = useState(8)
  const [preview, setPreview] = useState<SampleCard>()
  const [previewUrl, setPreviewUrl] = useState('')
  const labels = new Map(samples.map(sample => [sample.category, sample.categoryLabel]))
  const categories = [{ id: 'all', label: ['全部', 'All'] as const }, ...Array.from(labels, ([id, label]) => ({ id, label }))]
  const visibleSamples = category === 'all' ? samples : samples.filter(s => s.category === category)
  const showcaseLoop = samples.slice(0, 12)

  useEffect(() => {
    if (!preview) return
    let active = true
    let url = ''
    void originalBlob(preview).then(blob => {
      if (active) {
        url = URL.createObjectURL(blob)
        setPreviewUrl(url)
      }
    }).catch(() => {
      if (active) notify(copy(['原图暂不可用', 'Original unavailable']), 'error')
    })
    return () => {
      active = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [preview, copy])

  async function downloadSample(sample: SampleCard) {
    try {
      const downloadUrl = sample.originalSrc || sample.src
      const blob = await originalBlob(sample)
      const ext = resolveImageExt({ src: downloadUrl, mimeType: blob.type, name: sample.id })
      downloadFile(blob, `zsverse-sample-${sample.id}${ext}`)
      notify(copy([`已免费下载图例「${copy(sample.title)}」（0 Credits）`, `Downloaded "${copy(sample.title)}" (0 Credits)`]), 'success')
    } catch {
      notify(copy(['图例下载失败，请重试。', 'Sample download failed.']), 'error')
    }
  }

  return (
    <section className="zv-sample-gallery-section" aria-label={copy(['商业灵感样例画廊', 'Commercial sample gallery'])}>
      <div className="zv-sample-gallery-head">
        <div>
          <h3>{copy(['高频商业灵感样图库', 'Curated Commercial Samples'])}</h3>
          <p>{copy(['零积分免费下载高清样图，或一键填入同款提示词快速创作。', 'Download watermark-free samples at 0 Credits or reuse any prompt with one click.'])}</p>
        </div>
        <div className="zv-category-pills" role="tablist" aria-label={copy(['样例分类', 'Sample categories'])}>
          {categories.map(cat => {
            const catPlatform = normalizePlatformId(cat.id)
            return (
              <ActionButton
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={category === cat.id}
                className={category === cat.id ? 'active' : undefined}
                onClick={() => { setCategory(cat.id); setLimit(8) }}
              >
                {catPlatform && <PlatformIcon platform={catPlatform} size={16} decorative />}
                <span>{copy(cat.label)}</span>
              </ActionButton>
            )
          })}
        </div>
      </div>

      {marquee && category === 'all' && (
        <div className="zv-marquee-strip" aria-label={copy(['精选画廊自动滑移', 'Curated marquee'])}>
          <div className="zv-marquee-track">
            {[...showcaseLoop, ...showcaseLoop].map((sample, idx) => (
              <article
                key={`${sample.id}-${idx}`}
                className="zv-marquee-card"
                onClick={() => onApply(sample)}
              >
                <img crossOrigin="anonymous" src={sample.src} alt={copy(sample.title)} loading="lazy" decoding="async" />
                <span className="zv-sample-free-tag">0 Credits{sample.targetTier ? ` · ${sample.targetTier}` : ''}</span>
                <div className="zv-marquee-overlay">
                  <span className="zv-sample-cat zv-platform-badge">
                    {normalizePlatformId(sample.category) && (
                      <PlatformIcon platform={normalizePlatformId(sample.category)!} size={16} decorative />
                    )}
                    <span>{copy(sample.categoryLabel)}</span>
                  </span>
                  <strong>{copy(sample.title)}</strong>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      <div className="zv-sample-grid">
        {(marquee ? visibleSamples.slice(0, limit) : visibleSamples).map(sample => (
          <article key={sample.id} className="zv-sample-tile">
            <ActionButton type="button" className="zv-sample-thumb" onClick={() => { setPreviewUrl(''); setPreview(sample) }}>
              <img crossOrigin="anonymous" src={sample.src} alt={copy(sample.title)} loading="lazy" decoding="async" />
              <span className="zv-sample-free-tag">0 Credits{sample.targetTier ? ` · ${sample.targetTier}` : ''}</span>
            </ActionButton>
            <div className="zv-sample-info">
              <span className="zv-sample-cat zv-platform-badge">
                {normalizePlatformId(sample.category) && (
                  <PlatformIcon platform={normalizePlatformId(sample.category)!} size={16} decorative />
                )}
                <span>
                  {copy(sample.categoryLabel)} · {copy([`原图 ${sample.ratio}`, `Source ${sample.ratio}`])}
                  {sample.targetRatio && sample.targetRatio !== sample.ratio ? copy([` · 同款建议 ${sample.targetRatio}`, ` · Gen ${sample.targetRatio}`]) : ''}
                </span>
              </span>
              <h4>{copy(sample.title)}</h4>
              <div className="zv-sample-tile-actions">
                <Button size="small" icon={<Download size={13} />} onClick={() => void downloadSample(sample)}>
                  {copy(['下载图例', 'Download'])}
                </Button>
                <Button
                  size="small"
                  type="primary"
                  ghost
                  icon={<Sparkles size={13} />}
                  onClick={() => onApply(sample)}
                >
                  {copy(['用同款词', 'Use prompt'])}
                </Button>
              </div>
            </div>
          </article>
        ))}
      </div>
      {marquee && limit < visibleSamples.length && (
        <Button htmlType="button" onClick={() => setLimit(value => value + 8)}>
          {copy(['查看更多样例', 'Show more samples'])}
        </Button>
      )}
      <Modal open={!!preview} onCancel={() => setPreview(undefined)} title={preview && copy(preview.title)} centered footer={null} width={840}>
        {preview && <img className="zv-original-preview" src={previewUrl || preview.src} alt={copy(preview.title)} />}
      </Modal>
    </section>
  )
}
