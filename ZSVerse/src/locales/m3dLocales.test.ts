import { describe, expect, it } from 'vitest'
import enUS from './m3d-en-US.json'
import zhCN from './m3d-zh-CN.json'

function leafKeys(value: object, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, entry]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return typeof entry === 'object' && entry !== null
      ? leafKeys(entry as object, path)
      : [path]
  })
}

describe('M3D locales', () => {
  it('keep the zh-CN and en-US message trees aligned', () => {
    expect(leafKeys(zhCN).sort()).toEqual(leafKeys(enUS).sort())
  })

  it('cover paid requests, product images, assets, and error states', () => {
    for (const locale of [zhCN, enUS]) {
      expect(locale.m3d.billingNotice).toBeTruthy()
      expect(locale.m3d.hostedRetryNotice).toBeTruthy()
      expect(locale.m3d.assets.actualSize).toBeTruthy()
      expect(locale.m3d.errors.batchAborted).toBeTruthy()
      expect(locale.m3d.errors.primaryCoverRemoveForbidden).toBeTruthy()
    }
  })
})
