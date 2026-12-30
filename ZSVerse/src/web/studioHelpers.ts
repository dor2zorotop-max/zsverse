import { useEffect, useRef, useState } from 'react'
import { label as uiLabel } from './siteLocale'
import { assetsApi, http, type AiTask } from './api'
import type { PokerImageItem } from '../components/PokerImageDeck'

export const imageTypes = ['image_generation', 'image_edit']
export const referenceTypes = ['vision', 'image_edit']
export const activeStatuses = ['created', 'created', 'reserved', 'submitted', 'cancel_requested']
export const studioSizes = [
  { size: '1024x1024', ratio: '1:1' },
  { size: '1152x1536', ratio: '3:4' },
  { size: '1536x1152', ratio: '4:3' },
  { size: '864x1536', ratio: '9:16' },
  { size: '1536x864', ratio: '16:9' },
] as const

export const taskList = () => http<{ entries: AiTask[] }>('/v1/tasks')
export const imageFormat: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
}

export function toImageBlob(image: NonNullable<NonNullable<AiTask['result']>['images']>[number]): Blob {
  const type = imageFormat[image.format?.toLowerCase()]
  if (!type || !image.base64) throw new Error(uiLabel('生成图片格式不支持。'))
  return new Blob([Uint8Array.from(atob(image.base64), char => char.charCodeAt(0))], { type })
}

export function referenceAsPng(file: Blob): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
    return Promise.reject(new Error(uiLabel('请选择不超过 5 MB 的 PNG、JPEG 或 WebP 图片。')))
  }
  return createImageBitmap(file).then(bitmap => {
    try {
      if (bitmap.width > 4096 || bitmap.height > 4096) throw new Error(uiLabel('参考图最长边须不超过 4096 像素。'))
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const context = canvas.getContext('2d')
      if (!context) throw new Error(uiLabel('无法读取参考图。'))
      context.drawImage(bitmap, 0, 0)
      const base64 = canvas.toDataURL('image/png').split(',')[1]
      if (!base64 || base64.length > 6 * 1024 * 1024) throw new Error(uiLabel('转换后的 PNG 过大，请选更小的参考图。'))
      return base64
    } finally {
      bitmap.close()
    }
  })
}

export function useTaskPokerImages(
  task: AiTask | undefined,
  onReference?: (file: File) => void,
): PokerImageItem[] {
  const [items, setItems] = useState<PokerImageItem[]>([])
  const onReferenceRef = useRef(onReference)
  onReferenceRef.current = onReference

  useEffect(() => {
    const raw = task?.result?.images
    if (!task || !raw?.length) {
      setItems(prev => (prev.length ? [] : prev))
      return
    }
    const urls: string[] = []
    const built: PokerImageItem[] = []
    raw.forEach((img, index) => {
      try {
        const blob = toImageBlob(img)
        const url = URL.createObjectURL(blob)
        urls.push(url)
        const fmt = img.format?.toLowerCase() || 'png'
        const name = `zhishuverse-${task.id.slice(0, 8)}-${index + 1}.${fmt}`
        built.push({
          id: `${task.id}-${index}`,
          src: url,
          name,
          format: fmt,
          mimeType: imageFormat[fmt],
          getBlob: async () => blob,
          onSaveToLibrary: async () => {
            await assetsApi.upload(blob, name)
          },
          onUseAsReference: onReferenceRef.current
            ? () => onReferenceRef.current?.(new File([blob], name, { type: imageFormat[fmt] || 'image/png' }))
            : undefined,
        })
      } catch {
        // Ignore undecodable entries cleanly
      }
    })
    setItems(built)
    return () => {
      urls.forEach(url => URL.revokeObjectURL(url))
    }
  }, [task])

  return items
}
