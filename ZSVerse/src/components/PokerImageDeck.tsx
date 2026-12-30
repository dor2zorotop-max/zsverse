import { ActionButton } from './GlassControls'
import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, FolderDown, ImagePlus, Pencil, Sparkles, X } from 'lucide-react'
import { zipSync } from 'fflate'
import { notify } from '../mvp/toast'
import { useSiteLanguage } from '../web/siteLocale'
import './poker-deck.css'

export interface PokerImageItem {
  id: string
  src: string
  name: string
  format?: string
  mimeType?: string
  getBlob?: () => Promise<Blob>
  onSaveToLibrary?: () => Promise<void>
  onUseAsReference?: () => void
  onDownloadSingle?: (finalFilename: string) => Promise<void>
}

export function resolveImageExt(item: Pick<PokerImageItem, 'format' | 'mimeType' | 'src' | 'name'>): string {
  const fmt = item.format?.toLowerCase().replace(/^\./, '')
  if (fmt === 'jpg' || fmt === 'jpeg') return '.jpg'
  if (fmt === 'png') return '.png'
  if (fmt === 'webp') return '.webp'
  if (fmt === 'svg') return '.svg'
  const mime = item.mimeType?.toLowerCase()
  if (mime?.includes('jpeg') || mime?.includes('jpg')) return '.jpg'
  if (mime?.includes('png')) return '.png'
  if (mime?.includes('webp')) return '.webp'
  if (mime?.includes('svg')) return '.svg'
  const source = item.src || item.name || ''
  if (/\.jpe?g(\?|$)/i.test(source)) return '.jpg'
  if (/\.webp(\?|$)/i.test(source)) return '.webp'
  if (/\.svg(\?|$)/i.test(source)) return '.svg'
  return '.png'
}

function stripExt(name: string): string {
  return name.replace(/\.(png|jpe?g|webp|svg)$/i, '').trim() || 'zsverse-image'
}

function sanitizeFileBase(base: string): string {
  return base.replace(/[\\/:*?"<>|]/g, '_').trim() || 'zsverse-image'
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

async function resolveBlob(item: PokerImageItem): Promise<Blob> {
  if (item.getBlob) return item.getBlob()
  const response = await fetch(item.src)
  if (!response.ok) throw new Error('无法读取图片数据')
  return response.blob()
}

export function PokerImageDeck({
  items,
  align = 'right',
  groupLabel = 'zsverse-images',
  onDownloadGroup,
}: {
  items: PokerImageItem[]
  align?: 'right' | 'left'
  groupLabel?: string
  onDownloadGroup?: (entries: { item: PokerImageItem; filename: string }[]) => Promise<void>
}) {
  const { copy } = useSiteLanguage()
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const [closing, setClosing] = useState(false)
  const [names, setNames] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  const activeItem = activeIndex !== null ? items[activeIndex] ?? null : null
  const downloadableItems = useMemo(() => items.filter(item => Boolean(item.src || item.getBlob)), [items])

  const closeLightbox = () => {
    setClosing(true)
    window.setTimeout(() => {
      setActiveIndex(null)
      setClosing(false)
    }, 175)
  }

  useEffect(() => {
    if (activeIndex === null) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeLightbox()
      if (e.key === 'ArrowLeft' && items.length > 1) setActiveIndex(i => (i === null ? 0 : (i - 1 + items.length) % items.length))
      if (e.key === 'ArrowRight' && items.length > 1) setActiveIndex(i => (i === null ? 0 : (i + 1) % items.length))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [activeIndex, items.length])

  if (!items.length) return null

  const getBaseName = (item: PokerImageItem) => names[item.id] ?? stripExt(item.name)
  const getFinalFilename = (item: PokerImageItem) => `${sanitizeFileBase(getBaseName(item))}${resolveImageExt(item)}`

  async function handleSaveSingle(item: PokerImageItem) {
    if (busy) return
    setBusy(true)
    const filename = getFinalFilename(item)
    try {
      if (item.onDownloadSingle) {
        await item.onDownloadSingle(filename)
      } else {
        const blob = await resolveBlob(item)
        triggerBlobDownload(blob, filename)
      }
      notify(copy([`已保存 ${filename}`, `Saved ${filename}`]), 'success')
    } catch {
      notify(copy(['图片保存未完成，请重试。', 'Could not save image. Try again.']), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function handleDownloadGroup() {
    if (busy || downloadableItems.length <= 1) return
    setBusy(true)
    try {
      // Deduplicate identical custom names with -1, -2 suffixes
      const seen = new Map<string, number>()
      const entries = downloadableItems.map(item => {
        const ext = resolveImageExt(item)
        const base = sanitizeFileBase(getBaseName(item))
        const key = `${base}${ext}`.toLowerCase()
        const count = (seen.get(key) ?? 0) + 1
        seen.set(key, count)
        const filename = count === 1 ? `${base}${ext}` : `${base}-${count}${ext}`
        return { item, filename }
      })

      if (onDownloadGroup) {
        await onDownloadGroup(entries)
        notify(copy([`已完成 ${entries.length} 张组图保存。`, `Saved ${entries.length} images.`]), 'success')
        return
      }

      const files: Record<string, Uint8Array> = {}
      const failures: string[] = []
      for (const { item, filename } of entries) {
        try {
          const blob = await resolveBlob(item)
          files[filename] = new Uint8Array(await blob.arrayBuffer())
        } catch {
          failures.push(filename)
        }
      }
      const okCount = Object.keys(files).length
      if (!okCount) throw new Error('no downloadable files')
      const zipped = zipSync(files, { level: 0 })
      const zipBytes = new Uint8Array(zipped.byteLength)
      zipBytes.set(zipped)
      const zipBlob = new Blob([zipBytes], { type: 'application/zip' })
      triggerBlobDownload(zipBlob, `${sanitizeFileBase(groupLabel)}-${okCount}pics.zip`)
      if (failures.length) {
        notify(copy([`已打包下载 ${okCount} 张，${failures.length} 张读取失败。`, `Downloaded ${okCount}; ${failures.length} failed.`]), 'warning')
      } else {
        notify(copy([`已打包下载此组 ${okCount} 张图片。`, `Downloaded ${okCount} images as ZIP.`]), 'success')
      }
    } catch {
      notify(copy(['组图打包下载未完成，请重试。', 'Batch download failed. Try again.']), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={`zv-poker-wrap${align === 'left' ? ' align-left' : ''}`}>
      <div className="zv-poker-deck" role="group" aria-label={copy(['生成图片组', 'Generated image stack'])}>
        {items.map((item, idx) => (
          <ActionButton
            key={item.id}
            type="button"
            className={`zv-poker-card${items.length === 1 ? ' single' : ''}${activeIndex === idx ? ' extracted' : ''}`}
            aria-label={copy([`预览图片 ${idx + 1} / ${items.length}`, `Preview image ${idx + 1} of ${items.length}`])}
            onClick={() => { setClosing(false); setActiveIndex(idx) }}
          >
            <img src={item.src} alt={item.name} loading="lazy" />
            <span className="zv-poker-badge">{idx + 1}/{items.length}</span>
          </ActionButton>
        ))}
      </div>
      <span className="zv-poker-hint">
        {items.length > 1
          ? copy([`共 ${items.length} 张 · 点击卡牌抽出居中预览与批量下载`, `${items.length} images · Click any card to inspect or batch save`])
          : copy(['点击卡片居中预览、改名与保存本地', 'Click to preview, rename, and save'])}
      </span>

      {activeItem && activeIndex !== null && (
        <div
          className={`zv-poker-backdrop${closing ? ' closing' : ''}`}
          role="dialog"
          aria-modal="true"
          aria-label={copy(['图片预览与保存', 'Image preview and download'])}
          onClick={e => { if (e.target === e.currentTarget) closeLightbox() }}
        >
          <div className="zv-poker-modal">
            <div className="zv-poker-modal-top">
              <span className="zv-poker-counter">
                {copy([`第 ${activeIndex + 1} 张 / 共 ${items.length} 张`, `Image ${activeIndex + 1} of ${items.length}`])}
              </span>
              <ActionButton
                type="button"
                className="zv-poker-close"
                aria-label={copy(['关闭并滑回原位', 'Close and slide back'])}
                onClick={closeLightbox}
              >
                <X size={17} />
              </ActionButton>
            </div>

            <div className="zv-poker-stage">
              <img src={activeItem.src} alt={getFinalFilename(activeItem)} />
              {items.length > 1 && (
                <>
                  <ActionButton
                    type="button"
                    className="zv-poker-nav prev"
                    aria-label={copy(['上一张', 'Previous'])}
                    onClick={() => setActiveIndex((activeIndex - 1 + items.length) % items.length)}
                  >
                    <ChevronLeft size={18} />
                  </ActionButton>
                  <ActionButton
                    type="button"
                    className="zv-poker-nav next"
                    aria-label={copy(['下一张', 'Next'])}
                    onClick={() => setActiveIndex((activeIndex + 1) % items.length)}
                  >
                    <ChevronRight size={18} />
                  </ActionButton>
                </>
              )}
            </div>

            <div className="zv-poker-controls">
              <div className="zv-poker-rename">
                <Pencil size={14} aria-hidden="true" />
                <input
                  type="text"
                  aria-label={copy(['本地下载文件名', 'Download filename'])}
                  maxLength={80}
                  value={getBaseName(activeItem)}
                  onChange={e => setNames(prev => ({ ...prev, [activeItem.id]: e.target.value }))}
                  placeholder={copy(['输入本地保存名称', 'Enter download name'])}
                />
                <span className="zv-poker-ext">{resolveImageExt(activeItem)}</span>
              </div>

              <div className="zv-poker-actions">
                <ActionButton
                  type="button"
                  className="zv-poker-btn primary"
                  disabled={busy}
                  data-zv-caption={copy(['保存至本地', 'Save locally'])}
                  data-zv-caption-pos="top"
                  onClick={() => void handleSaveSingle(activeItem)}
                >
                  <Download size={15} />
                  <span>{copy(['保存本地', 'Save'])}</span>
                </ActionButton>

                {downloadableItems.length > 1 && (
                  <ActionButton
                    type="button"
                    className="zv-poker-btn"
                    disabled={busy}
                    onClick={() => void handleDownloadGroup()}
                  >
                    <FolderDown size={15} />
                    <span>{copy([`下载此组 ${downloadableItems.length} 张`, `Download ${downloadableItems.length} as ZIP`])}</span>
                  </ActionButton>
                )}

                {activeItem.onSaveToLibrary && (
                  <ActionButton
                    type="button"
                    className="zv-poker-btn"
                    disabled={busy}
                    onClick={() => {
                      setBusy(true)
                      void activeItem.onSaveToLibrary!()
                        .then(() => notify(copy(['已保存到素材库。', 'Saved to library.']), 'success'))
                        .catch(() => notify(copy(['保存到素材库失败。', 'Could not save to library.']), 'error'))
                        .finally(() => setBusy(false))
                    }}
                  >
                    <ImagePlus size={15} />
                    <span>{copy(['存素材库', 'To library'])}</span>
                  </ActionButton>
                )}

                {activeItem.onUseAsReference && (
                  <ActionButton
                    type="button"
                    className="zv-poker-btn"
                    disabled={busy}
                    onClick={() => { activeItem.onUseAsReference!(); closeLightbox() }}
                  >
                    <Sparkles size={15} />
                    <span>{copy(['作为参考图', 'Edit this'])}</span>
                  </ActionButton>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
