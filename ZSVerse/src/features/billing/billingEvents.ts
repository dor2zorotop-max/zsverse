import { notify, notifyOnce } from '../../mvp/toast'
import { triggerRechargeCelebration } from '../../components/GlassCelebrationOverlays'
import { readLanguage } from '../../web/siteLocale'
import type { Draw } from './wallet'

const celebratedOrders = new Set<string>()

function refreshBalances() {
  window.dispatchEvent(new Event('zs-wallet-changed'))
  window.dispatchEvent(new Event('billing-task-changed'))
}

function celebratePaymentOnce(key: string, credits?: number | null, balance?: number | null) {
  if (celebratedOrders.has(key)) return
  try {
    if (localStorage.getItem(key)) return
    localStorage.setItem(key, '1')
  } catch {
    celebratedOrders.add(key)
  }
  celebratedOrders.add(key)
  triggerRechargeCelebration({ credits, balance })
}

export function paymentResult(
  scope: string,
  id: string,
  status: string,
  manual: boolean,
  details?: { grantStatus?: string; credits?: number | null; balance?: number | null },
) {
  const en = readLanguage() === 'en-US'
  const key = 'zsverse-payment-seen:' + scope + ':' + id + ':' + status
  if (status === 'payment_observed') {
    refreshBalances()
    notifyOnce(key, en ? 'Alipay confirmed payment.' : '支付宝已确认付款。')
    const posted = details?.grantStatus === 'posted' ||
      (details?.grantStatus == null && Number.isFinite(details?.balance))
    if (posted) celebratePaymentOnce('zsverse-payment-celebrated:' + scope + ':' + id, details?.credits, details?.balance)
  } else if (status === 'failed') {
    notifyOnce(key, en ? 'Payment failed. Check the original order.' : '付款未成功，请核对原订单。', 'warning')
  } else if (manual) {
    notify(en ? 'Payment pending. Check the original order again later.' : '付款结果待确认，请稍后查询原订单。', 'info')
  }
}

export function drawResult(scope: string, result: Draw) {
  const en = readLanguage() === 'en-US'
  if (result.id && result.status === 'awarded' && result.rewardStatus === 'posted' && result.credits > 0) {
    refreshBalances()
    notifyOnce('zsverse-reward-seen:' + scope + ':' + result.id,
      (en ? 'Reward credited: +' : '奖励已到账，+') + result.credits + ' Credits')
  } else if (result.status === 'no_reward') {
    notify(en ? 'No prize this time.' : '本次未中奖。', 'info')
  } else {
    notify(en ? 'Reward pending. Check your draw history.' : '奖励待确认，请查看抽奖记录。', 'info')
  }
}
