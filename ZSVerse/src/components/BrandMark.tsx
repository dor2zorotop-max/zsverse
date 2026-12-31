import { useTheme } from '../theme/ThemeProvider'

export type BrandMarkVariant =
  | 'mark'
  | 'lockup-en'
  | 'lockup-horizontal'
  | 'lockup-stacked'
  | 'silver-emboss'
  | 'silver-mono'
  | 'app-icon'

export type BrandMarkTone = 'auto' | 'light' | 'dark'

export const BRAND_LOGO_ASSETS = {
  mark: {
    light: '/brand/logo/zsverse-mark-light.svg',
    dark: '/brand/logo/zsverse-mark-dark.svg',
  },
  'lockup-en': {
    light: '/brand/logo/zsverse-lockup-en-light.svg',
    dark: '/brand/logo/zsverse-lockup-en-dark.svg',
  },
  'lockup-horizontal': {
    light: '/brand/logo/zsverse-lockup-horizontal-light.svg',
    dark: '/brand/logo/zsverse-lockup-horizontal-dark.svg',
  },
  'lockup-stacked': {
    light: '/brand/logo/zsverse-lockup-stacked-light.svg',
    dark: '/brand/logo/zsverse-lockup-stacked-dark.svg',
  },
  'silver-emboss': {
    light: '/brand/logo/zsverse-mark-silver-emboss.svg',
    dark: '/brand/logo/zsverse-mark-silver-emboss.svg',
  },
  'silver-mono': {
    light: '/brand/logo/zsverse-mark-silver-mono.svg',
    dark: '/brand/logo/zsverse-mark-silver-mono.svg',
  },
  'app-icon': {
    light: '/brand/logo/zsverse-app-icon-light.svg',
    dark: '/brand/logo/zsverse-app-icon-dark.svg',
  },
} as const satisfies Record<BrandMarkVariant, { light: string; dark: string }>

const HORIZONTAL_LOCKUP_RATIO = 1392 / 512
const EN_LOCKUP_RATIO = 2012 / 440

export function resolveBrandLogoSrc(variant: BrandMarkVariant, resolvedTheme: 'light' | 'dark'): string {
  return BRAND_LOGO_ASSETS[variant][resolvedTheme]
}

export function BrandMark({
  size = 36,
  variant = 'mark',
  tone = 'auto',
  className,
  alt = '',
}: {
  size?: number
  variant?: BrandMarkVariant
  tone?: BrandMarkTone
  className?: string
  alt?: string
}) {
  const { resolved } = useTheme()
  const domDark = typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark'
  const effectiveTheme: 'light' | 'dark' = tone === 'auto'
    ? (resolved === 'dark' || domDark ? 'dark' : 'light')
    : tone
  const src = resolveBrandLogoSrc(variant, effectiveTheme)
  const isWide = variant === 'lockup-en' || variant === 'lockup-horizontal'
  const ratio = variant === 'lockup-en' ? EN_LOCKUP_RATIO : HORIZONTAL_LOCKUP_RATIO
  const width = isWide ? Math.round(size * ratio) : size
  const height = size

  return (
    <img
      className={className}
      src={src}
      width={width}
      height={height}
      alt={alt}
      decoding="async"
      data-brand-variant={variant}
      data-brand-tone={effectiveTheme}
      style={isWide ? { width: 'auto' } : undefined}
    />
  )
}
