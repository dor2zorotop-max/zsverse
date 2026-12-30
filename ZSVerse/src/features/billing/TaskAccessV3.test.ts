import { quoteFields } from '../../test/quote'
import { describe, expect, it } from 'vitest'
import { taskCredits, type Snapshot, type TaskAccessEntry } from './wallet'
import { estimatedCharge, spendable, taskHold, validateAuthoritativeQuote } from './taskQuote'
import { resolveBillingBlockReason } from '../../components/BillingErrorNotice'
import { isValidDisplayName, localizeAuthError } from './PhoneCodeForm'

describe('v3 backend e3814cb0 contract alignment', () => {
  it('shows only an independent charge estimate alongside the maximum hold', () => {
    const quote: TaskAccessEntry = {
      operation: 'copywriting', enabled: true, source: 'ledger',
      availableCredits: 50, reserve: 13, estimatedCredits: 13, blockedReason: null,
    }
    expect(estimatedCharge(quote)).toBeUndefined()
    expect(estimatedCharge({ ...quote, estimatedCredits: 3 })).toBe(3)
    expect(estimatedCharge({ ...quote, breakdown: { estimateBasis: 'upper_bound' } })).toBeUndefined()
    expect(estimatedCharge({ ...quote, estimatedCredits: 3, breakdown: { estimateBasis: 'recent_usage' } })).toBe(3)
  })

  it('distinguishes an empty composer from an invalid image count and a rejected live quote', () => {
    const input = {
      walletLoaded: true, remaining: 0, hold: null, available: 50,
      imageOptionsValid: true, quoteStatus: 'idle' as const,
      pricing: { operation: 'image_generation', version: 'v4', reserve: 50 },
    }
    expect(resolveBillingBlockReason(input)).toBeNull()
    expect(resolveBillingBlockReason({ ...input, imageOptionsValid: false })).toBe('quote_exceeded')
    const rejected: TaskAccessEntry = {
      operation: 'image_generation', enabled: false, source: 'ledger',
      availableCredits: 50, reserve: null, blockedReason: 'quote_limits',
    }
    expect(resolveBillingBlockReason({ ...input, taskAccess: rejected })).toBeNull()
    expect(resolveBillingBlockReason({ ...input, quoteStatus: 'ready', liveQuote: rejected })).toBe('quote_exceeded')
  })

  it('prefers wallet.taskAccess over legacy text-only hosted checks across all 5 operations', () => {
    const taskAccess: Record<string, TaskAccessEntry> = {
      text_chat: { operation: 'text_chat', enabled: true, source: 'hosted', availableCredits: 100, reserve: 5, blockedReason: null, ruleVersion: 'v2' },
      copywriting: { operation: 'copywriting', enabled: true, source: 'hosted', availableCredits: 100, reserve: 13, blockedReason: null, ruleVersion: 'v2' },
      vision: { operation: 'vision', enabled: true, source: 'hosted', availableCredits: 100, reserve: 6, blockedReason: null, ruleVersion: 'v2' },
      image_generation: { operation: 'image_generation', enabled: true, source: 'welcome_then_hosted', availableCredits: 150, reserve: 18, blockedReason: null, ruleVersion: 'v2' },
      image_edit: { operation: 'image_edit', enabled: false, source: 'hosted', availableCredits: 100, reserve: null, blockedReason: 'pilot_text_only', ruleVersion: 'v2' },
    }
    const wallet: Pick<Snapshot, 'credits' | 'welcomeCredits' | 'hostedCredits' | 'taskAccess'> = {
      credits: { available: 0, frozen: 0, consumed: 0, expiringSoon: 0, expiringAt: null },
      welcomeCredits: 50,
      hostedCredits: { source: 'alipay_ai_pay', available: 100, quotaUnit: 'POINT', frozen: 0, consumed: 0, recharged: 100, aiConsumptionEnabled: true, commercial: true },
      taskAccess,
    }

    expect(taskCredits(wallet, 'image_generation')).toBe(150)
    expect(taskCredits(wallet, 'copywriting')).toBe(100)
    expect(spendable(wallet, { operation: 'image_generation', version: 'v2', reserve: 72 })).toBe(150)

    expect(resolveBillingBlockReason({
      walletLoaded: true,
      remaining: 0,
      hold: 18,
      available: 150,
      imageOptionsValid: true,
      taskAccess: taskAccess.image_generation,
    })).toBeNull()

    expect(resolveBillingBlockReason({
      walletLoaded: true,
      remaining: 0,
      hold: 18,
      available: 100,
      imageOptionsValid: true,
      taskAccess: taskAccess.image_edit,
    })).toBe('pilot_text_only')
  })

  it('separates every backend blockedReason and honors acceptance remainingCalls', () => {
    const cases: Array<[TaskAccessEntry, string | null]> = [
      [{ operation: 'text_chat', enabled: false, source: 'hosted', availableCredits: 0, reserve: 18, blockedReason: 'insufficient_credits' }, 'insufficient_credits'],
      [{ operation: 'copywriting', enabled: false, source: 'ledger', availableCredits: 100, reserve: null, blockedReason: 'pricing_unavailable' }, 'no_quote'],
      [{ operation: 'image_generation', enabled: false, source: 'hosted', availableCredits: 100, reserve: null, blockedReason: 'hosted_pending' }, 'hosted_pending'],
      [{ operation: 'text_chat', enabled: false, source: 'hosted', availableCredits: 100, reserve: 5, blockedReason: 'pilot_used' }, 'pilot_used'],
      [{ operation: 'image_generation', enabled: false, source: 'hosted', availableCredits: 100, reserve: 18, blockedReason: 'hosted_disabled' }, 'hosted_disabled'],
      [{ operation: 'vision', enabled: false, source: 'hosted', availableCredits: 0, reserve: 6, blockedReason: 'balance_unavailable' }, 'balance_unavailable'],
      [{ operation: 'text_chat', enabled: true, source: 'acceptance', availableCredits: 0, reserve: 0, blockedReason: null, remainingCalls: 2 }, null],
      [{ operation: 'text_chat', enabled: false, source: 'acceptance', availableCredits: 0, reserve: 0, blockedReason: 'authorization_exhausted', remainingCalls: 0 }, 'acceptance_exhausted'],
    ]

    for (const [entry, expected] of cases) {
      expect(resolveBillingBlockReason({
        walletLoaded: true,
        remaining: entry.remainingCalls ?? 0,
        hold: entry.reserve,
        available: entry.availableCredits,
        imageOptionsValid: true,
        taskAccess: entry,
      })).toBe(expected)
    }
  })

  it('mirrors boundedText reservation for copywriting and vision alongside text_chat and perImage', () => {
    const copyRule = {
      operation: 'copywriting',
      version: 'v2',
      reserve: 100,
      usagePricing: {
        mode: 'tokens',
        reservationMode: 'boundedText',
        tokensPerUnit: 1000,
        inputCredits: 1,
        outputCredits: 2,
        minimumCredits: 1,
        instructionTokenLimit: 500,
        referenceTokenLimit: 1000,
      },
    }
    expect(taskHold(copyRule, 'ok', 1, false)).toBe(13)
    expect(taskHold(copyRule, 'ok', 1, true)).toBe(14)
  })

  it('lets live POST /v1/tasks/quote override dynamic taskAccess(enabled=true, reserve=null) when off by 1 credit', () => {
    const dynamicAccess: TaskAccessEntry = {
      operation: 'text_chat',
      enabled: true,
      source: 'hosted',
      availableCredits: 4,
      reserve: null,
      blockedReason: null,
      ruleVersion: 'v2',
    }
    const offByOneQuote: TaskAccessEntry = {
      operation: 'text_chat',
      enabled: false,
      source: 'hosted',
      availableCredits: 4,
      reserve: 5,
      blockedReason: 'insufficient_credits',
      ruleVersion: 'v2',
    }
    expect(resolveBillingBlockReason({
      walletLoaded: true,
      remaining: 0,
      hold: 5,
      available: 4,
      imageOptionsValid: true,
      taskAccess: dynamicAccess,
      liveQuote: offByOneQuote,
    })).toBe('insufficient_credits')
  })

  it('enforces Fail-Closed validateAuthoritativeQuote for missing, stale ruleVersion, mismatched operation, and null reserve', () => {
    const wallet: Pick<Snapshot, 'catalog' | 'taskAccess'> = {
      catalog: {
        products: [],
        pricing: [{ operation: 'text_chat', version: 'v1', reserve: 5 }],
      },
      taskAccess: {
        text_chat: { operation: 'text_chat', enabled: true, source: 'hosted', availableCredits: 100, reserve: null, blockedReason: null, ruleVersion: 'v1' },
      },
    }

    expect(validateAuthoritativeQuote(null, 'text_chat', wallet)).toMatchObject({ ok: false, reason: 'quote_unavailable' })
    expect(validateAuthoritativeQuote({
      ...quoteFields(5,'hosted'),
      operation: 'text_chat', enabled: true, source: 'hosted', availableCredits: 100, reserve: 5, blockedReason: null, ruleVersion: 'v0',
    }, 'text_chat', wallet)).toMatchObject({ ok: false, reason: 'quote_stale' })
    expect(validateAuthoritativeQuote({
      ...quoteFields(5,'hosted'),
      operation: 'image_edit', enabled: true, source: 'hosted', availableCredits: 100, reserve: 5, blockedReason: null, ruleVersion: 'v1',
    }, 'text_chat', wallet)).toMatchObject({ ok: false, reason: 'quote_mismatch' })
    expect(validateAuthoritativeQuote({
      ...quoteFields(5,'hosted'),
      operation: 'text_chat', enabled: true, source: 'hosted', availableCredits: 100, reserve: null, blockedReason: null, ruleVersion: 'v1',
    }, 'text_chat', wallet)).toMatchObject({ ok: false, reason: 'quote_unavailable' })
    expect(validateAuthoritativeQuote({
      ...quoteFields(5,'hosted'),
      operation: 'text_chat', enabled: true, source: 'hosted', availableCredits: 100, reserve: 5, blockedReason: null, ruleVersion: 'v1',
    }, 'text_chat', wallet)).toMatchObject({ ok: true })
  })

  it('localizes display_name_required and invalid_display_name to pure English even when native detail is Chinese', () => {
    const reqMsg = localizeAuthError({ detail: '请填写昵称。若当前版本没有昵称输入框，请升级客户端或前往新版 Web 注册。' }, 'en-US')
    expect(reqMsg).not.toMatch(/[\u4e00-\u9fff]/)
    expect(reqMsg.toLowerCase()).toContain('update')
    const invMsg = localizeAuthError({ detail: '昵称须为 2–24 个可见字符，请修改后重试。' }, 'en-US')
    expect(invMsg).not.toMatch(/[\u4e00-\u9fff]/)
    expect(invMsg).toContain('2–24')
    const codeMsg = localizeAuthError({ code: 'DISPLAY_NAME_REQUIRED', detail: '任意中文' }, 'en-US')
    expect(codeMsg).not.toMatch(/[\u4e00-\u9fff]/)
  })

  it('validates registration displayName within trimmed 2-24 character bounds', () => {
    expect(isValidDisplayName('')).toBe(false)
    expect(isValidDisplayName(' A ')).toBe(false)
    expect(isValidDisplayName('星河')).toBe(true)
    expect(isValidDisplayName('  林星河 ZSVerse  ')).toBe(true)
    expect(isValidDisplayName('a'.repeat(25))).toBe(false)
  })
})
