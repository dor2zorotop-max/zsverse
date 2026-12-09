import type { ServiceType } from '../types'

export type CanonicalServiceType = Exclude<ServiceType, 'custom'>

const keys: Record<CanonicalServiceType, string> = {
  store_poster: 'm4.poster',
  pdf_image_editing: 'm4.pdf',
  ai_portrait: 'm4.portrait',
}

export function serviceTypeLabel(
  value: string | null | undefined,
  t: (key: string) => string,
): string {
  if (value && value in keys) return t(keys[value as CanonicalServiceType])
  return t('m6.unknown')
}

export function serviceTypeKey(value: string | null | undefined): string | null {
  return value && value in keys ? value : null
}

export function serviceTypeTranslationKey(value: string | null | undefined): string {
  return value && value in keys ? keys[value as CanonicalServiceType] : 'm6.unknown'
}
