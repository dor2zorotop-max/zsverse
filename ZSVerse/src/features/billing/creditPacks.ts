import './zs-pack-light.css'
import type { Translation } from '../../web/siteLocale'

export const creditPackMeta: Record<string, { name: Translation; tag?: Translation; featured?: boolean }> = {
  'ZV-C100': { name: ['体验包', 'Starter'] },
  'ZV-C500': { name: ['标准包', 'Standard'] },
  'ZV-C1000': { name: ['常用包', 'Plus'], tag: ['最受欢迎', 'Popular'], featured: true },
  'ZV-C3000': { name: ['进阶包', 'Pro'] },
  'ZV-C10000': { name: ['商业包', 'Business'] },
}
