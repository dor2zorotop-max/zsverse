import i18n from '../i18n'
import en from '../locales/studio-en.json'

const sourceCopy = new Map(Object.entries(en).map(([source, translated]) => [translated, source]))
// UI copy only. User content and protocol/model values must never be translated.
i18n.addResourceBundle('en-US', 'studio', en, true, true)
i18n.addResourceBundle('zh-CN', 'studio', Object.fromEntries(Object.keys(en).map(key => [key, key])), true, true)
const savedLanguage = typeof localStorage === 'undefined' ? null : localStorage.getItem('studio-language')
if (savedLanguage === 'en-US' || savedLanguage === 'zh-CN') void i18n.changeLanguage(savedLanguage)
export function tx(copy: string, values?: Record<string, unknown>): string {
  return i18n.t(sourceCopy.get(copy) ?? copy, { ...values, ns: 'studio', keySeparator: false, nsSeparator: false, defaultValue: copy }) as string
}
export function displayDate(date: string) { return new Date(date).toLocaleString(i18n.resolvedLanguage === 'en-US' ? 'en-US' : 'zh-CN') }
