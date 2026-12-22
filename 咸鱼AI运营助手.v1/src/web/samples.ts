import { useEffect, useState } from 'react'
import type { Translation } from './siteLocale'

export type SampleCard = {
  id: string
  category: string
  categoryLabel: Translation
  title: Translation
  src: string
  originalSrc?: string
  targetTier?: string
  ratio: string
  targetRatio?: string
  size: string
  prompt: Translation
}

type ManifestItem = {
  id?: string
  category?: string
  categoryLabel?: [string, string] | string
  title?: [string, string] | string
  thumbPath?: string
  thumbnailPath?: string
  originalPath?: string
  relativePath?: string
  ratio?: string
  targetRatio?: string
  size?: string
  targetTier?: string
  displayPromptZh?: string
  displayPromptEn?: string
  prompt?: [string, string] | string
  qaStatus?: string
  excluded?: boolean
  revised?: boolean
}

const EXCLUDED_UNREVISED_IDS = new Set([
  'xiaohongshu-009-zs-coffee-morning-pour-poster',
])

const KNOWN_CATEGORY_LABELS = {
  ecommerce: ['电商主图', 'E-Commerce'],
  beauty: ['美妆护肤', 'Beauty'],
  apparel: ['服饰穿搭', 'Apparel'],
  model: ['人物模特', 'Fashion Model'],
  portrait: ['人物肖像', 'Portrait'],
  xiaohongshu: ['小红书种草', 'Xiaohongshu'],
  douyin: ['抖音视频封面', 'Douyin Cover'],
  poster: ['品牌海报', 'Brand Poster'],
  art: ['艺术插画', 'Art & 3D'],
  lifestyle: ['家居数码美食', 'Lifestyle & 3C'],
} as const satisfies Record<string, Translation>

const categoryLabelOf = (cat: string): Translation =>
  (KNOWN_CATEGORY_LABELS as Record<string, Translation>)[cat] ?? [cat, cat]

function ratioToSize(ratio?: string): string {
  switch (ratio) {
    case '1:1': return '1024x1024'
    case '3:4': return '1152x1536'
    case '4:3': return '1536x1152'
    case '9:16': return '864x1536'
    case '16:9': return '1536x864'
    default: return '1152x1536'
  }
}

function asTranslation(value: [string, string] | string | undefined, fallback: Translation): Translation {
  if (Array.isArray(value) && value.length >= 2 && value[0] && value[1]) return [value[0], value[1]]
  if (typeof value === 'string' && value.trim()) return [value.trim(), value.trim()]
  return fallback
}

function resolveSampleAssetUrl(base: string, rel?: string): string {
  if (!rel || !/^(thumbs|originals)\/[\w-]+(?:\/[\w-]+)?\.[a-f0-9]{8,64}\.(webp|jpe?g|png)$/.test(rel)) return ''
  return `${base}/${rel}`
}

// Bundled fallback for offline sessions and older deployments.
const commercialSamples: readonly SampleCard[] = [
  {
    id: 'perfume',
    category: 'ecommerce',
    categoryLabel: ['电商主图', 'E-Commerce'],
    title: ['水波折射冰银香水棚拍', 'Glacial Perfume Studio Hero'],
    src: '/samples/sample-ecommerce-perfume.jpg',
    ratio: '3:4',
    size: '1152x1536',
    prompt: ['轻奢透明玻璃香水瓶置于清澈水波镜面，柔和晨曦冰银高光折射，商业电商棚拍主图，极简高级质感', 'Luxury crystal perfume bottle on clear rippled water, soft luminous silver-blue studio lighting, commercial e-commerce hero shot'],
  },
  {
    id: 'fashion',
    category: 'model',
    categoryLabel: ['人物模特', 'Fashion Model'],
    title: ['都市轻奢通勤女装大片', 'Urban Editorial Fashion'],
    src: '/samples/sample-model-fashion.jpg',
    ratio: '3:4',
    size: '1152x1536',
    prompt: ['都市轻奢极简米白西装通勤穿搭，柔和自然窗光，清透珍珠白建筑背景，高级时尚画报人像', 'Minimalist ivory blazer editorial fashion portrait in soft daylight, airy architectural backdrop, clean commercial lookbook'],
  },
  {
    id: 'douyin',
    category: 'douyin',
    categoryLabel: ['抖音视频封面', 'Douyin Cover'],
    title: ['高能 3D 蓝银透明耳机视觉', '3D Translucent Audio Cover'],
    src: '/samples/sample-douyin-3d.jpg',
    ratio: '3:4',
    targetRatio: '9:16',
    size: '864x1536',
    prompt: ['3D 透明磨砂冰蓝头戴式耳机悬浮于明亮极光渐变空间，玻璃折射质感与微光粒子，高点击率数码测评封面', '3D translucent frosted glacier-blue headphones floating in luminous pearl-cyan gradient, crisp studio refraction, high-CTR cover'],
  },
  {
    id: 'art',
    category: 'art',
    categoryLabel: ['艺术插画', 'Art & 3D'],
    title: ['液态折射玻璃雕塑海报', 'Liquid Refraction Glass Art'],
    src: '/samples/sample-art-glass.svg',
    ratio: '3:4',
    targetRatio: '1:1',
    size: '1024x1024',
    prompt: ['流线型液态冰川蓝银玻璃艺术雕塑，通透晨曦白背景与棱镜色散高光，现代数字艺术海报', 'Sculpted liquid glacier-blue glass wave on pearl-white canvas with soft prism dispersion, modern editorial art poster'],
  },
  {
    id: 'xhs',
    category: 'xiaohongshu',
    categoryLabel: ['小红书种草', 'Xiaohongshu'],
    title: ['晨光极简桌面美学清单', 'Morning Minimal Desk Aesthetic'],
    src: '/samples/sample-xhs-minimal.svg',
    ratio: '3:4',
    size: '1152x1536',
    prompt: ['晨光下的极简银白桌面美学俯拍，玻璃杯、笔记本与无线耳机自然留白排版，小红书高赞种草封面风格', 'Bright morning minimalist desk flatlay with glass, notebook, and sleek silver gadgets, airy Xiaohongshu aesthetic'],
  },
  {
    id: 'poster',
    category: 'poster',
    categoryLabel: ['品牌海报', 'Brand Poster'],
    title: ['新品发布冰银几何展台 KV', 'Product Launch Silver KV'],
    src: '/samples/sample-brand-poster.svg',
    ratio: '3:4',
    targetRatio: '16:9',
    size: '1536x864',
    prompt: ['新品发布会极简几何冰银展台主视觉，明亮清透蓝白渐层光影，预留干净标题排版区', 'Minimalist geometric silver-blue product launch podium, bright clean daylight gradient with editorial typography space'],
  },
]

export function useSamples() {
  const [samples, setSamples] = useState<readonly SampleCard[]>(commercialSamples)
  useEffect(() => {
    if (typeof fetch !== 'function') return
    let active = true
    const isNative = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
    const base = isNative ? 'https://zhishuverse.cn/samples' : '/samples'
    void fetch(`${base}/manifest.json`, { cache: 'no-store', credentials: 'omit' })
      .then(res => (res.ok ? res.json() : Promise.reject(new Error('no manifest'))))
      .then((manifest: { items?: ManifestItem[] } | ManifestItem[]) => {
        if (!active) return
        const rawItems = Array.isArray(manifest) ? manifest : Array.isArray(manifest?.items) ? manifest.items : []
        const mapped: SampleCard[] = []
        const seen = new Set<string>()
        for (const item of rawItems) {
          const id = item.id?.trim()
          const cat = item.category?.trim()
          if (item.excluded || item.qaStatus === 'rejected') continue
          if (id && EXCLUDED_UNREVISED_IDS.has(id) && item.qaStatus !== 'approved' && !item.revised) continue
          const orig = resolveSampleAssetUrl(base, item.originalPath || item.relativePath)
          const thumb = resolveSampleAssetUrl(base, item.thumbPath || item.thumbnailPath)
          if (!id || !cat || !thumb.startsWith(base + '/thumbs/') || !orig.startsWith(base + '/originals/') || seen.has(id)) continue
          seen.add(id)
          const catLabel = asTranslation(item.categoryLabel, categoryLabelOf(cat))
          const title = asTranslation(item.title, catLabel)
          const displayZh = item.displayPromptZh?.trim()
          const displayEn = item.displayPromptEn?.trim()
          const displayPrompt: Translation = displayZh && displayEn
            ? [displayZh, displayEn]
            : displayZh
              ? [displayZh, displayZh]
              : displayEn
                ? [displayEn, displayEn]
                : asTranslation(item.prompt, title)
          mapped.push({
            id,
            category: cat,
            categoryLabel: catLabel,
            title,
            src: thumb,
            originalSrc: orig,
            targetTier: item.targetTier,
            ratio: item.ratio || '3:4',
            targetRatio: item.targetRatio,
            size: ratioToSize(item.targetRatio || item.ratio),
            prompt: displayPrompt,
          })
        }
        if (mapped.length) {
          const merged = [...mapped, ...commercialSamples.filter(s => !seen.has(s.id))]
          setSamples(merged)
        }
      })
      .catch(() => { /* Keep built-in local samples gracefully when manifest is unavailable */ })
    return () => { active = false }
  }, [])

  return samples
}

export async function originalBlob(sample: SampleCard) {
  const response = await fetch(sample.originalSrc || sample.src, { credentials: 'omit' })
  if (!response.ok) throw new Error('Sample unavailable')
  const blob = await response.blob()
  if (!blob.type.startsWith('image/')) throw new Error('Invalid image')
  return blob
}
