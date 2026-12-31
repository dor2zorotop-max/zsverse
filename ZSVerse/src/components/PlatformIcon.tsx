import type { CSSProperties } from 'react'
import { readLanguage, useSiteLanguage, type Translation } from '../web/siteLocale'
import './platform-icon.css'

export type SupportedPlatformId = 'xiaohongshu' | 'xianyu' | 'douyin'

/**
 * UIUX standard square 1:1 icon scale:
 * - 16px: inline micro pills / Hero floating cards / Bento tags
 * - 20px: sidebar items & H1B theater card titles / rows
 * - 24px: platform switcher / smart publish headers
 * - 32px: platform authorization / connection settings cards (PlatformConnections)
 */
export type PlatformIconSize = 16 | 20 | 24 | 32

export interface PlatformAssetMeta {
  id: SupportedPlatformId
  src: string
  names: Translation
}

export const PLATFORM_ICON_ASSETS: Record<SupportedPlatformId, PlatformAssetMeta> = {
  xiaohongshu: {
    id: 'xiaohongshu',
    src: '/brand/platforms/xiaohongshu.png',
    names: ['小红书', 'Xiaohongshu'],
  },
  xianyu: {
    id: 'xianyu',
    src: '/brand/platforms/xianyu.png',
    names: ['闲鱼', 'Xianyu'],
  },
  douyin: {
    id: 'douyin',
    src: '/brand/platforms/douyin.png',
    names: ['抖音', 'Douyin'],
  },
}

export const SUPPORTED_PLATFORM_IDS: readonly SupportedPlatformId[] = ['xiaohongshu', 'xianyu', 'douyin']

export function normalizePlatformId(input?: string | null): SupportedPlatformId | null {
  if (!input) return null
  const key = input.trim().toLowerCase()
  if (key === 'xiaohongshu' || key === 'xhs' || key === 'rednote') return 'xiaohongshu'
  if (key === 'xianyu' || key === 'xy' || key === 'goofish') return 'xianyu'
  if (key === 'douyin' || key === 'dy') return 'douyin'
  return null
}

function defaultPlatformName(platform: SupportedPlatformId): string {
  const names = PLATFORM_ICON_ASSETS[platform].names
  return readLanguage() === 'en-US' ? names[1] : names[0]
}

export function PlatformIcon({
  platform,
  size = 20,
  decorative = true,
  label,
  className,
  style,
}: {
  platform: SupportedPlatformId
  size?: PlatformIconSize
  /** True when rendered next to visible full platform text; false when rendered standalone. */
  decorative?: boolean
  label?: string
  className?: string
  style?: CSSProperties
}) {
  const asset = PLATFORM_ICON_ASSETS[platform]
  const resolvedLabel = decorative ? '' : (label ?? defaultPlatformName(platform))
  const boxStyle: CSSProperties = {
    width: size,
    height: size,
    ...style,
  }

  return (
    <span
      className={`zv-platform-icon is-${platform}${className ? ` ${className}` : ''}`}
      data-platform-icon={platform}
      data-size={size}
      style={boxStyle}
      aria-hidden={decorative ? 'true' : undefined}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : resolvedLabel}
    >
      <img
        src={asset.src}
        width={size}
        height={size}
        alt={decorative ? '' : resolvedLabel}
        decoding="async"
        draggable={false}
      />
    </span>
  )
}

export function PlatformBadge({
  platform,
  size = 16,
  label,
  className,
}: {
  platform: SupportedPlatformId
  size?: PlatformIconSize
  label?: string
  className?: string
}) {
  const { copy } = useSiteLanguage()
  const text = label ?? copy(PLATFORM_ICON_ASSETS[platform].names)
  return (
    <span className={`zv-platform-badge is-size-${size}${className ? ` ${className}` : ''}`} data-platform={platform}>
      <PlatformIcon platform={platform} size={size} decorative />
      <span>{text}</span>
    </span>
  )
}
