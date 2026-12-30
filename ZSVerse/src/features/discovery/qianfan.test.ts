import { describe, expect, it } from 'vitest'
import { classifyQianfanPage, QIANFAN_APP_ORIGIN, QIANFAN_LOGIN_URL, QIANFAN_OBSERVED_CAPABILITIES } from './qianfan'

describe('Xiaohongshu Qianfan entry and auth states', () => {
  it('uses the customer login entry and ark business origin', () => {
    expect(QIANFAN_LOGIN_URL).toBe('https://customer.xiaohongshu.com/login?service=https://ark.xiaohongshu.com/ark?from=xhsbusiness')
    expect(QIANFAN_APP_ORIGIN).toBe('https://ark.xiaohongshu.com/')
    expect(QIANFAN_LOGIN_URL).not.toContain('qianfan.xiaohongshu.com')
  })
  it('allows the customer to ark redirect chain and authenticated ark state', () => {
    expect(classifyQianfanPage({ url: 'https://customer.xiaohongshu.com/login' })).toBe('redirecting')
    expect(classifyQianfanPage({ url: 'https://ark.xiaohongshu.com/ark?from=xhsbusiness', authenticatedMarker: true })).toBe('authenticated')
  })
  it.each([
    ['https://ark.xiaohongshu.com/ark/login', { loginCancelled: true }, 'login_cancelled'],
    ['https://ark.xiaohongshu.com/ark/forbidden', { permissionDenied: true }, 'permission_insufficient'],
    ['https://ark.xiaohongshu.com/ark', {}, 'auth_required'],
  ] as const)('maps %s to %s', (url, flags, expected) => expect(classifyQianfanPage({ url, ...flags })).toBe(expected))
  it('rejects unrelated hosts and the retired entry', () => {
    expect(classifyQianfanPage({ url: 'https://example.com/' })).toBe('invalid_host')
    expect(classifyQianfanPage({ url: 'https://qianfan.xiaohongshu.com/' })).toBe('invalid_host')
  })
  it('keeps observed UI capabilities separate from unavailable and unknown contracts', () => {
    expect(QIANFAN_OBSERVED_CAPABILITIES.find(item => item.key === 'trend_and_hot_words')?.status).toBe('VERIFIED_BROWSER_READONLY')
    expect(QIANFAN_OBSERVED_CAPABILITIES.find(item => item.key === 'related_post_search')?.status).toBe('FEATURE_UNAVAILABLE')
    expect(QIANFAN_OBSERVED_CAPABILITIES.find(item => item.key === 'stable_api')?.status).toBe('CONTRACT_UNKNOWN')
  })
})

