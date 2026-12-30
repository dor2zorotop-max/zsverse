import { describe, expect, it } from 'vitest'
import en from './m6-en-US.json'
import zh from './m6-zh-CN.json'

function leafKeys(value: object, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, entry]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return typeof entry === 'object' && entry !== null ? leafKeys(entry as object, path) : [path]
  })
}

describe('M6 locale resources', () => {
  it('keeps performance and read-only safety copy bilingual', () => {
    expect(leafKeys(zh).sort()).toEqual(leafKeys(en).sort())
    for (const locale of [zh, en]) {
      expect(locale.m6.unknown).toBeTruthy()
      expect(locale.m6.syncBoundary).toBeTruthy()
      expect(locale.m6.privacy).toBeTruthy()
      expect(locale.m6.confidenceStates.insufficient_data).toBeTruthy()
      expect(locale.m6.applyConfirmBody).toBeTruthy()
    }
  })
})
