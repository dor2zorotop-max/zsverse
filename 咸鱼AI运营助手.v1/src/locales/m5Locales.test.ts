import { describe, expect, it } from 'vitest'
import en from './m5-en-US.json'
import zh from './m5-zh-CN.json'

function leafKeys(value: object, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, entry]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return typeof entry === 'object' && entry !== null ? leafKeys(entry as object, path) : [path]
  })
}

describe('M5 locale resources', () => {
  it('keeps browser publishing safety copy bilingual', () => {
    expect(leafKeys(zh).sort()).toEqual(leafKeys(en).sort())
    for (const locale of [zh, en]) {
      expect(locale.m5.manualPublishBoundary).toBeTruthy()
      expect(locale.m5.securityStop).toBeTruthy()
      expect(locale.m5.privacy.body).toBeTruthy()
      expect(locale.m5.workflowStates.awaiting_manual_review).toBeTruthy()
      expect(locale.m5.noSubmitPerformed).toBeTruthy()
    }
  })
})
