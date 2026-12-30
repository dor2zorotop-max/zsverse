import { describe, expect, it } from 'vitest'
import enUS from './m3-en-US.json'
import zhCN from './m3-zh-CN.json'

describe('M3 locales', () => {
  it('cover provider, image, and error namespaces in both languages', () => {
    for (const locale of [zhCN, enUS]) {
      expect(locale.m3.providers.defaultText).toBeTruthy()
      expect(locale.m3.providers.defaultImage).toBeTruthy()
      expect(locale.m3.image.fromImageBrief).toBeTruthy()
      expect(locale.m3.errors.invalidApiKey).toBeTruthy()
      expect(locale.m3.errors.imageDecodeFailed).toBeTruthy()
      expect(locale.m3.providers.configurationValid).toBeTruthy()
      expect(locale.m3.providers.realImageTest).toBeTruthy()
      expect(locale.m3.providers.daseinImageGuide).toContain('/responses')
      expect(locale.m3.providers.daseinImageGuide).toContain('/images/generations')
      expect(locale.m3.providers.daseinImageGuide).toContain('gpt-5.6-terra')
      expect(locale.m3.providers.daseinImageGuide).toContain('gpt-image-2')
      expect(locale.m3.providers.imageToolModel).toBeTruthy()
      expect(locale.m3.providers.hostedHostModel).toBeTruthy()
      expect(locale.m3.providers.hostedImageEndpoint).toBeTruthy()
      expect(locale.m3.providers.daseinTextGuide).toContain('/v1/responses')
      expect(locale.m3.errors.daseinUpstreamAccessForbidden).toBeTruthy()
      expect(locale.m3.errors.daseinUpstreamTemporarilyUnavailable).toBeTruthy()
      expect(locale.m3.errors.upstreamTemporarilyUnavailable).toBeTruthy()
      expect(locale.m3.errors.imageModelNotFound).toBeTruthy()
      expect(locale.m3.errors.imageNetworkError).toBeTruthy()
    }
  })
})
