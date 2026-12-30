import { taskCredits, type Snapshot, type TaskAccessEntry, type TaskBlockedReason, type TaskPrice } from './wallet'

type Wallet = Pick<Snapshot, 'credits' | 'welcomeCredits' | 'hostedCredits' | 'taskAccess'>
type QuoteWallet = Pick<Snapshot, 'catalog' | 'taskAccess'>

export type AuthoritativeQuoteReason =
  | TaskBlockedReason
  | 'quote_pending'
  | 'quote_unavailable'
  | 'quote_stale'
  | 'quote_mismatch'

export type AuthoritativeQuoteCheck =
  | { ok: true; quote: TaskAccessEntry }
  | { ok: false; reason: AuthoritativeQuoteReason; quote: TaskAccessEntry | null }

export function spendable(wallet: Wallet, price: TaskPrice) {
  const access = wallet.taskAccess?.[price.operation]
  if (access && typeof access.availableCredits === 'number') return access.availableCredits
  return price.controlledTest ? wallet.welcomeCredits ?? 0 : taskCredits(wallet, price.operation)
}

/**
 * Strict Fail-Closed validation of a live `POST /v1/tasks/quote` response.
 * Rejects pending/missing/failed quotes, mismatched operations, stale ruleVersion
 * (older/different than the current wallet pricing rule), missing reserve, or insufficient balance.
 */
function validExpiry(value: unknown) {
  if (typeof value !== 'string') return false
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/i.exec(value)
  if (!parts) return false
  const month = Number(parts[2])
  const day = Number(parts[3])
  return month >= 1 && month <= 12 && day > 0 &&
    day <= new Date(Date.UTC(Number(parts[1]),month,0)).getUTCDate() && Date.parse(value) > Date.now()
}

export function validateAuthoritativeQuote(
  quote: TaskAccessEntry | null | undefined,
  expectedOperation: string,
  wallet?: QuoteWallet | null,
): AuthoritativeQuoteCheck {
  if (!quote || typeof quote !== 'object') {
    return { ok: false, reason: 'quote_unavailable', quote: null }
  }
  if (quote.operation !== expectedOperation) {
    return { ok: false, reason: 'quote_mismatch', quote }
  }
  if (quote.blockedReason) {
    return { ok: false, reason: quote.blockedReason, quote }
  }
  if (quote.enabled !== true) {
    return { ok: false, reason: 'quote_unavailable', quote }
  }

  if (!validExpiry(quote.expiresAt)) {
    return { ok: false, reason: 'quote_stale', quote }
  }
  if (quote.reserve == null || !Number.isSafeInteger(quote.reserve) || quote.reserve < 0) {
    return {ok:false,reason:'quote_unavailable',quote}
  }
  if (!quote.quoteId || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(quote.quoteId) ||
      !quote.payloadSha256 || !/^[\da-f]{64}$/.test(quote.payloadSha256) ||
      !quote.ruleVersion?.trim() || quote.reserveCredits !== quote.reserve ||
      quote.estimatedCredits == null || !Number.isSafeInteger(quote.estimatedCredits) || quote.estimatedCredits < 0) {
    return {ok:false,reason:'quote_mismatch',quote}
  }
  const {localReserveCredits:local,hostedReserveCredits:hosted,source} = quote.breakdown ?? {}
  if (!source || source !== quote.source || local == null || hosted == null ||
      !Number.isSafeInteger(local) || !Number.isSafeInteger(hosted) ||
      local < 0 || hosted < 0 || local + hosted !== quote.reserve ||
      (quote.source === 'acceptance' && quote.reserve !== 0)) {
    return { ok:false, reason:'quote_mismatch', quote }
  }

  if (quote.source === 'acceptance') {
    const left = quote.remainingCalls ?? 0
    if (!Number.isSafeInteger(left) || left <= 0) {
      return { ok: false, reason: 'authorization_exhausted', quote }
    }
    return { ok: true, quote }
  }

  const expectedRuleVersion =
    wallet?.taskAccess?.[expectedOperation]?.ruleVersion ??
    wallet?.catalog?.pricing?.find(rule => rule.operation === expectedOperation)?.version ??
    null
  if (expectedRuleVersion && quote.ruleVersion !== expectedRuleVersion) {
    return { ok: false, reason: 'quote_stale', quote }
  }

  if (quote.reserve === null || quote.reserve === undefined || !Number.isSafeInteger(quote.reserve) || quote.reserve <= 0) {
    return { ok: false, reason: 'quote_unavailable', quote }
  }

  if (typeof quote.availableCredits !== 'number' || !Number.isSafeInteger(quote.availableCredits) || quote.availableCredits < quote.reserve) {
    return { ok: false, reason: 'insufficient_credits', quote }
  }

  return { ok: true, quote }
}

export function estimatedCharge(quote: TaskAccessEntry) {
  if (quote.breakdown?.estimateBasis === 'recent_usage') return quote.estimatedCredits
  if (quote.breakdown?.estimateBasis === 'upper_bound' || quote.estimatedCredits === quote.reserve) return undefined
  return quote.estimatedCredits
}

export function quoteChanged(previous: TaskAccessEntry | null, next: TaskAccessEntry) {
  if (!previous || !validExpiry(previous.expiresAt) || !validExpiry(next.expiresAt)) return true
  const disclosure = (q:TaskAccessEntry) => JSON.stringify([
    q.operation, q.reserve, q.reserveCredits ?? q.reserve, q.source, q.estimatedCredits,
    q.ruleVersion, q.payloadSha256, Boolean(q.quoteId),
    Object.entries(q.breakdown ?? {}).sort(([a],[b])=>a.localeCompare(b)),
  ])
  return disclosure(previous) !== disclosure(next)
}

export function taskFailureText(task: { errorCode?: string; status: string; operation: string }): [string, string] {
  if (task.errorCode === 'content_policy_violation' && task.status === 'refunded') {
    return ['内容审核未通过，预留额度已退回。请修改描述或更换参考图后重新生成。', 'Content review declined this request. Credits were released. Edit the prompt or change the reference image before retrying.']
  }
  if (task.status === 'refunded' && ['image_generation', 'image_edit'].includes(task.operation)) {
    if (task.errorCode === 'supplier_http_400') {
      return ['生图服务拒绝了请求，预留额度已退回。请检查描述、参考图和尺寸后重新生成。', 'The image service rejected the request. Credits were released. Review your prompt, reference image and dimensions before retrying.']
    }
    return ['图片生成未完成，预留额度已退回。', 'Image generation failed. Credits were released.']
  }
  return ['任务未完成，请在使用记录中核对结果和额度。', 'Check the task and credits in Usage.']
}

export const unresolved = (status?: string) =>
  ['created', 'reserved', 'submitted', 'cancel_requested', 'pending_reconciliation'].includes(status ?? '')

// Mirrors the server's bounded text and per-image quotes. Final settlement uses recorded usage.
export function taskHold(price: TaskPrice, prompt: string, count = 1, hasReference = false): number | null {
  const rule = price.usagePricing
  if (!Number.isSafeInteger(price.reserve) || price.reserve < 0) return null
  if (!price.controlledTest && !rule?.reservationMode) return price.reserve
  if (!rule) return null
  let amount: number
  if (rule.reservationMode === 'perImage') {
    const max = price.operation === 'image_edit' ? 1 : 4
    if (!Number.isInteger(count) || count < 1 || count > max) return null
    amount = count * Number(rule.creditsPerImage)
  } else if (
    (price.operation === 'text_chat' && (price.controlledTest || rule.reservationMode === 'boundedText'))
    || ((price.operation === 'copywriting' || price.operation === 'vision') && rule.reservationMode === 'boundedText')
  ) {
    const bytes = new TextEncoder().encode(prompt).length
    if (bytes > 32_000) return null
    const { tokensPerUnit = 0, inputCredits = -1, outputCredits = -1, minimumCredits = 0 } = rule
    if (![tokensPerUnit, inputCredits, outputCredits, minimumCredits].every(Number.isSafeInteger)
      || tokensPerUnit <= 0 || inputCredits < 0 || outputCredits < 0 || minimumCredits <= 0) return null
    const refLimit = hasReference || price.operation === 'vision' ? Number(rule.referenceTokenLimit ?? 0) : 0
    if ((hasReference || price.operation === 'vision') && (!Number.isSafeInteger(refLimit) || refLimit <= 0)) return null
    const framing = price.operation === 'copywriting' ? Number(rule.instructionTokenLimit ?? 0) : 0
    if (price.operation === 'copywriting' && (!Number.isSafeInteger(framing) || framing <= 0)) return null
    const outLimit = price.operation === 'copywriting' ? 6000 : 2000
    const weighted = (bytes + 128 + framing + refLimit) * inputCredits + outLimit * outputCredits
    if (!Number.isSafeInteger(weighted)) return null
    amount = Math.max(minimumCredits, Math.ceil(weighted / tokensPerUnit))
  } else return null
  if (!Number.isSafeInteger(amount) || amount <= 0) return null
  // The controlled wallet publishes the shortest prompt's hold, not a maximum.
  return price.controlledTest || amount <= price.reserve ? amount : null
}
