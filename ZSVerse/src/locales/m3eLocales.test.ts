import { describe, expect, it } from 'vitest'
import i18n from '../i18n'
import enUS from './m3e-en-US.json'
import zhCN from './m3e-zh-CN.json'

function leafKeys(value: object, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, entry]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return typeof entry === 'object' && entry !== null ? leafKeys(entry as object, path) : [path]
  })
}

describe('M3E locales', () => {
  it('keeps privacy, references, routes, and errors bilingual', () => {
    expect(leafKeys(zhCN).sort()).toEqual(leafKeys(enUS).sort())
    for (const locale of [zhCN, enUS]) {
      expect(locale.nav.privacy).toBeTruthy()
      expect(locale.privacy.sections.providers.body).toMatch(/AI|通道|channel/i)
      expect(locale.privacy.sections.credentials.body).not.toMatch(/sk-[A-Za-z0-9]/)
      expect(locale.m3e.references.roles.subject).toBeTruthy()
      expect(locale.m3e.route.hostedConfirmBody).toBeTruthy()
    }
  })

  it('extends the existing sidebar translations without replacing them', () => {
    const sidebarKeys = ['today', 'products', 'ai', 'privacy', 'settings']
    for (const language of ['zh-CN', 'en-US']) {
      for (const key of sidebarKeys) {
        const translationKey = `nav.${key}`
        expect(i18n.getFixedT(language)(translationKey)).not.toBe(translationKey)
      }
    }
  })
})
