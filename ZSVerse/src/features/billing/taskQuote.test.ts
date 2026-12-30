import { quoteFields } from '../../test/quote'
import { expect, it } from 'vitest'
import { spendable, taskHold, quoteChanged, validateAuthoritativeQuote } from './taskQuote'
import type { TaskPrice } from './wallet'

const trial: TaskPrice = {
  operation: 'text_chat', version: 'controlled-text-usage-v1', reserve: 5, controlledTest: true,
  usagePricing: { mode: 'tokens', tokensPerUnit: 1000, inputCredits: 1, outputCredits: 2, minimumCredits: 1 },
}
it('matches UTF-8 holds and limits for the complete request', () => {
  expect(taskHold(trial, '你好')).toBe(5)
  expect(taskHold(trial, '你'.repeat(1000))).toBe(8)
  expect(taskHold(trial, 'a'.repeat(32001))).toBeNull()
  expect(taskHold({...trial, usagePricing: null}, 'hi')).toBeNull()
})
it('excludes purchased balances from a gift-only trial', () => {
  expect(spendable({welcomeCredits: 2, credits: {available: 102, frozen: 0, consumed: 0, expiringSoon: 0, expiringAt: null}}, trial)).toBe(2)
})
it('uses image count and rejects counts above the approved maximum', () => {
  const price = {operation:'image_generation',version:'fixture',reserve:68,usagePricing:{mode:'images',reservationMode:'perImage',creditsPerImage:17}}
  expect(taskHold(price,'test',3)).toBe(51)
  expect(taskHold({...price,operation:'image_edit'},'test',2)).toBeNull()
  expect(taskHold({...price,reserve:50},'test',3)).toBeNull()
})

it.each(['text_chat','vision','image_generation','image_edit','copywriting'])(
  'requires review of stale or changed %s quotes and rejects incomplete responses',
  operation => {
    const legacy = {
      operation, enabled:true, source:'ledger' as const, availableCredits:40,
      reserve:20, ruleVersion:'r1', blockedReason:null,
    }
    const current = {
      ...legacy, ...quoteFields(20), estimatedCredits:16, reserveCredits:20,
      payloadSha256:'a'.repeat(64), expiresAt:new Date(Date.now()+60000).toISOString(),
    }
    expect(validateAuthoritativeQuote(legacy,operation).ok).toBe(false)
    expect(validateAuthoritativeQuote({...legacy,expiresAt:current.expiresAt},operation).ok).toBe(false)
    for (const field of ['quoteId','payloadSha256','breakdown','reserveCredits','estimatedCredits','expiresAt']) {
      expect(validateAuthoritativeQuote({...current,[field]:undefined},operation).ok).toBe(false)
    }
    expect(validateAuthoritativeQuote({...current,expiresAt:'2099-02-30T00:00:00Z'},operation).ok).toBe(false)
    expect(validateAuthoritativeQuote({...current,expiresAt:new Date().toISOString()},operation).ok).toBe(false)
    expect(quoteChanged(current,{...current,expiresAt:'2099-01-01T00:00:00Z'})).toBe(false)
    for(const field of ['model','size','quality','inputTokens','outputTokens','referenceCount','imageCount','missingUsageCredits']) {
      expect(quoteChanged({...current,breakdown:{[field]:1}},{...current,breakdown:{[field]:2}})).toBe(true)
    }
    expect(validateAuthoritativeQuote(current,operation).ok).toBe(true)
    expect(validateAuthoritativeQuote({...current,expiresAt:'expired'},operation).ok).toBe(false)
    expect(validateAuthoritativeQuote({...current,reserveCredits:21},operation).ok).toBe(false)
    const split = {...current,breakdown:{localReserveCredits:10,hostedReserveCredits:10}}
    expect(quoteChanged(split,{...current,breakdown:{localReserveCredits:5,hostedReserveCredits:15}})).toBe(true)
    expect(validateAuthoritativeQuote({...current,breakdown:{localReserveCredits:5,hostedReserveCredits:10}},operation).ok).toBe(false)
    expect(quoteChanged(current,{...current,quoteId:'fresh'})).toBe(false)
    expect(quoteChanged(current,{...current,ruleVersion:'r2'})).toBe(true)
    expect(quoteChanged(current,{...current,reserve:25})).toBe(true)
    expect(quoteChanged(current,{...current,payloadSha256:'b'.repeat(64)})).toBe(true)
  }
)
