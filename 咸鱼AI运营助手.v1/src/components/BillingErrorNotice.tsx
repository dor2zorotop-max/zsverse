import { Button, ActionLink } from './GlassControls'
import { Alert } from 'antd'
import type { Snapshot, TaskAccessEntry, TaskBlockedReason, TaskPrice } from '../features/billing/wallet'
import { validateAuthoritativeQuote, type AuthoritativeQuoteReason } from '../features/billing/taskQuote'
import { useSiteLanguage } from '../web/siteLocale'

export type BillingBlockReason =
  | TaskBlockedReason
  | AuthoritativeQuoteReason
  | 'no_quote'
  | 'trial_expired'
  | 'acceptance_exhausted'
  | 'quote_exceeded'
  | null

export function normalizeBlockedReason(reason?: TaskBlockedReason | AuthoritativeQuoteReason | null): BillingBlockReason {
  if (!reason) return null
  if (reason === 'pricing_unavailable') return 'no_quote'
  if (reason === 'quote_limits') return 'quote_exceeded'
  if (reason === 'authorization_exhausted') return 'acceptance_exhausted'
  return reason
}

export function resolveBillingBlockReason({
  walletLoaded,
  wallet,
  operation,
  pricing,
  acceptance,
  remaining,
  hold,
  available,
  imageOptionsValid,
  taskAccess,
  liveQuote,
  quoteStatus,
}: {
  walletLoaded: boolean
  wallet?: Pick<Snapshot, 'catalog' | 'taskAccess'> | null
  operation?: string
  pricing?: TaskPrice
  acceptance?: Record<string, number> | null
  remaining: number
  hold: number | null
  available: number
  imageOptionsValid: boolean
  taskAccess?: TaskAccessEntry | null
  liveQuote?: TaskAccessEntry | null
  quoteStatus?: 'idle' | 'pending' | 'ready' | 'error'
}): BillingBlockReason {
  if (!walletLoaded) return null
  if (!imageOptionsValid) return 'quote_exceeded'
  // Idle composers have no payload to price. A null catalog hold is normal here.
  if (quoteStatus === 'idle' && !liveQuote) {
    return taskAccess?.blockedReason === 'quote_limits' ? null : normalizeBlockedReason(taskAccess?.blockedReason)
  }

  if (quoteStatus === 'pending') return 'quote_pending'
  if (quoteStatus === 'error') return 'quote_unavailable'
  if (liveQuote && operation) {
    const check = validateAuthoritativeQuote(liveQuote, operation, wallet)
    return check.ok ? null : normalizeBlockedReason(check.reason)
  }

  const authoritative = liveQuote ?? taskAccess
  if (authoritative) {
    if (authoritative.blockedReason) return normalizeBlockedReason(authoritative.blockedReason)
    if (authoritative.source === 'acceptance') {
      if ((authoritative.remainingCalls ?? 0) <= 0) return 'acceptance_exhausted'
      return null
    }
    if (hold === null && authoritative.reserve === null) {
      return pricing ? 'quote_exceeded' : 'no_quote'
    }
    const effectiveHold = authoritative.reserve ?? hold
    if (effectiveHold !== null && authoritative.availableCredits < effectiveHold) {
      return 'insufficient_credits'
    }
    return null
  }

  if (acceptance) {
    if (remaining <= 0) return 'acceptance_exhausted'
    return null
  }
  if (!pricing) return 'no_quote'
  if (hold === null) return 'quote_exceeded'
  if (available < hold) {
    if (pricing.controlledTest) return 'trial_expired'
    return 'insufficient_credits'
  }
  return null
}

export function blockedReasonMessage(reason: BillingBlockReason, lang: 'zh-CN' | 'en-US'): string {
  const en = lang === 'en-US'
  switch (reason) {
    case 'insufficient_credits':
      return en ? 'Available credits are below the quote for this task.' : '当前本任务可用 Credits 不足本次报价。'
    case 'quote_pending':
      return en ? 'Verifying task credits before submission…' : '正在核验当前任务额度，请稍候再提交…'
    case 'quote_unavailable':
      return en ? 'Credit verification is temporarily unavailable. Your input is preserved; refresh and retry.' : '当前无法完成额度核验，已拦截本次提交并保留您的输入，请刷新后重试。'
    case 'quote_stale':
      return en ? 'Pricing rule version changed. Refresh your wallet to fetch the latest quote.' : '报价规则版本已更新，当前报价已过期，请刷新后重新获取报价。'
    case 'quote_mismatch':
      return en ? 'Returned quote does not match the current operation. Submission was blocked.' : '返回的报价与当前任务类型不一致，已安全拦截本次提交，请重试。'
    case 'no_quote':
    case 'pricing_unavailable':
      return en ? 'No active pricing rule is configured for this operation yet.' : '该功能当前暂未配置可用报价规则，暂时无法提交。'
    case 'quote_exceeded':
    case 'quote_limits':
      return en ? 'Input length or image count exceeds single-task quote limits.' : '当前输入长度或生图数量超出单次报价上限，请精简文本或调低张数。'
    case 'pilot_used':
    case 'trial_expired':
      return en ? 'The single pilot allowance for this account has already been used.' : '当前账户的试点单次许可已使用或窗口已截止，现有普通余额不受影响。'
    case 'pilot_text_only':
      return en ? 'The current pilot tier supports text chat only. Commercial AI operations are pending enablement.' : '当前托管试点档位仅支持文字对话，其他 AI 功能待商业权限开放。'
    case 'hosted_pending':
      return en ? 'A hosted AI task is currently in flight with frozen balance. Wait for settlement before starting another.' : '当前托管账户有一笔在途 AI 任务正在冻结结算中，请等待该任务完成后再提交。'
    case 'hosted_disabled':
      return en ? 'Hosted AI payment channel is temporarily unavailable for consumption.' : '当前支付宝托管支付渠道暂未开放 AI 消费，请查看钱包或稍后重试。'
    case 'balance_unavailable':
      return en ? 'Hosted balance needs to be refreshed before submitting a task.' : '支付宝托管额度暂未刷新确认，请先刷新钱包状态后再试。'
    case 'acceptance_exhausted':
    case 'authorization_exhausted':
      return en ? 'Authorized test calls for this operation are exhausted.' : '当前账号该项授权验收次数已用尽，请查看钱包明细或等待重置。'
    default:
      return ''
  }
}

/**
 * Separated Billing & Eligibility Notice (#10/#11/#12/#14/#15 + backend c304ab3d Fail-Closed).
 * ONLY genuine `insufficient_credits` displays the Recharge CTA.
 */
export function BillingErrorNotice({
  reason,
  required,
  available,
  onRefresh,
  onRecharge,
  onWallet,
}: {
  reason: BillingBlockReason
  required?: number | null
  available?: number
  onRefresh?: () => void
  onRecharge?: () => void
  onWallet?: () => void
}) {
  const { copy } = useSiteLanguage()
  if (!reason) return null

  if (reason === 'quote_pending') {
    // #8: Hide live quote verification process banner; keep fail-closed guard active.
    return null
  }

  if (reason === 'quote_unavailable' || reason === 'quote_stale' || reason === 'quote_mismatch') {
    const title =
      reason === 'quote_stale'
        ? copy(['当前报价规则版本已更新，已暂停提交并保留您的输入，请刷新后获取最新报价。', 'The pricing rule version changed. Your input is preserved—refresh for the latest quote.'])
        : reason === 'quote_mismatch'
          ? copy(['报价响应与当前任务类型不匹配，已安全拦截提交并保留您的输入。', 'Quote response does not match the current task. Submission was blocked safely.'])
          : copy(['当前额度核验服务暂不可用，已安全拦截提交并保留您的输入，请稍后刷新重试。', 'Credit verification is temporarily unavailable. Your input is preserved; refresh to retry.'])
    return (
      <Alert
        type="warning"
        showIcon
        title={title}
        action={onRefresh && <Button size="small" onClick={onRefresh}>{copy(['刷新状态', 'Refresh'])}</Button>}
      />
    )
  }

  if (reason === 'insufficient_credits') {
    return (
      <Alert
        type="warning"
        showIcon
        title={copy([
          `当前本任务可用 Credits 不足本次报价${required != null ? `（需 ${required} / 可用 ${available ?? 0}）` : ''}，充值后可立即继续。`,
          `Available credits for this task are below the quote${required != null ? ` (need ${required} / have ${available ?? 0})` : ''}.`,
        ])}
        action={
          onRecharge ? (
            <Button size="small" type="primary" onClick={onRecharge}>{copy(['立即充值', 'Top up'])}</Button>
          ) : (
            <ActionLink href="#recharge" style={{ fontWeight: 600 }}>{copy(['立即充值', 'Top up'])}</ActionLink>
          )
        }
      />
    )
  }

  if (reason === 'no_quote' || reason === 'pricing_unavailable') {
    return (
      <Alert
        type="info"
        showIcon
        title={copy([
          '该功能当前暂未配置可用报价规则，暂时无法提交，你的输入内容已保留。',
          'No active pricing quote is configured for this task yet. Your input is preserved.',
        ])}
        action={onRefresh && <Button size="small" onClick={onRefresh}>{copy(['刷新状态', 'Refresh'])}</Button>}
      />
    )
  }

  if (reason === 'hosted_pending') {
    return (
      <Alert
        type="info"
        showIcon
        title={copy([
          '当前托管账户有一笔在途 AI 任务正在冻结结算，待该笔结算完成后即可继续提交。',
          'A hosted AI task is currently pending settlement. Wait for it to finish before submitting.',
        ])}
        action={onRefresh && <Button size="small" onClick={onRefresh}>{copy(['刷新状态', 'Refresh'])}</Button>}
      />
    )
  }

  if (reason === 'balance_unavailable') {
    return (
      <Alert
        type="info"
        showIcon
        title={copy([
          '当前支付宝托管额度尚未刷新确认，请刷新钱包后再试（非余额不足）。',
          'Hosted balance is pending refresh. Refresh your wallet before submitting.',
        ])}
        action={onRefresh && <Button size="small" onClick={onRefresh}>{copy(['刷新额度', 'Refresh'])}</Button>}
      />
    )
  }

  if (reason === 'hosted_disabled' || reason === 'pilot_text_only') {
    return (
      <Alert
        type="info"
        showIcon
        title={reason === 'pilot_text_only'
          ? copy([
            '当前托管试点许可仅支持文字对话，商业全功能开放后将自动解锁此项。',
            'Your current hosted pilot tier supports text chat only. Other operations unlock when commercial AI opens.',
          ])
          : copy([
            '当前支付托管渠道暂未开启 AI 扣减，你的余额与输入均不受影响。',
            'Hosted payment channel AI consumption is currently disabled. Your balance and input remain safe.',
          ])}
        action={onWallet && <Button size="small" onClick={onWallet}>{copy(['查看钱包', 'View wallet'])}</Button>}
      />
    )
  }

  if (reason === 'trial_expired' || reason === 'pilot_used') {
    return (
      <Alert
        type="info"
        showIcon
        title={copy([
          '当前账号的试点单次许可已使用或试用窗口已截止，现有普通余额不受影响。',
          'The pilot allowance or trial window for this account has ended. Standard credits are unaffected.',
        ])}
        action={onWallet && <Button size="small" onClick={onWallet}>{copy(['查看钱包', 'View wallet'])}</Button>}
      />
    )
  }

  if (reason === 'acceptance_exhausted' || reason === 'authorization_exhausted') {
    return (
      <Alert
        type="info"
        showIcon
        title={copy([
          '当前账号该项授权验收次数已用尽，请查看钱包明细或等待重置。',
          'Authorized test calls for this model are exhausted. Check your wallet for details.',
        ])}
        action={onWallet && <Button size="small" onClick={onWallet}>{copy(['查看钱包', 'View wallet'])}</Button>}
      />
    )
  }

  return (
    <Alert
      type="warning"
      showIcon
      title={copy([
        '当前输入长度或生图数量超出单次报价上限，请精简文本或调低张数后重试。',
        'Input length or image count exceeds single-task quote limits. Adjust and try again.',
      ])}
    />
  )
}
