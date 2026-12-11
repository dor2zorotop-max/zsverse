import { invoke } from '@tauri-apps/api/core'
export type Product = { skuVersion: string; sku?: string; kind: string; name: string; amountMinor: number; currency: string; credits: number; bonusCredits: number; validityDays: number | null; rules?: string; metadata?: {discountLabel?: string; source?: string} }
export type Order = { id: string; skuVersion: string; status: string; amountMinor: number; currency: string; credits: number; bonusCredits: number; createdAt: string; expiresAt?: string; paidAt?: string; grantStatus?: string; paymentMethod?: string; productName?: string | null; catalogVersion?: string | null; sku?: string | null }
export type Task = { id: string; operation: string; status: string; ruleVersion: string; reserved: number; settled: number; errorCode?: string; createdAt?: string; endedAt?: string; attempts?: number; result?: {provider?: string; simulated?: boolean; text?: string; imageSvg?: string; model?:string; requestId?:string; usage?:{input_tokens?:number;output_tokens?:number;prompt_tokens?:number;completion_tokens?:number}; supplierCost?:number|null} }
export type Entry = { id: string; taskId?: string; businessRef?: string; operation?: string; kind: string; status: string; deltaAvailable: number; deltaFrozen: number; deltaConsumed: number; createdAt: string; reason?: string; ruleVersion?: string; source?: string }
export type Draw = { id: string; prizeCode?: string; ticketOrderId?: string; prizeName: string; credits: number; status: string; rewardStatus: string; createdAt: string; expiresAt: string }
export type Snapshot = {
 role?: string; commerceSandbox?: boolean;
 overview?:{total:number;consumed:number;todayConsumed:number}; status: 'connected_test' | 'connected_cloud'; testMode: boolean; provider?: string; environment?: string; paymentsEnabled?: boolean; email: string; requestScope: string;
 credits: { total?: number; recharged?: number; available: number; frozen: number; consumed: number; expiringSoon: number; expiringAt: string | null };
 hostedCredits?: { source: 'alipay_ai_pay'; available: number | null; quotaUnit: 'POINT'; frozen: number; consumed: number; recharged: number; aiConsumptionEnabled: boolean } | null;
 welcomeCredits?: number;
 aiAcceptance?: Record<string, number> | null;
 subscription: { status: string; planVersion?: string; startsAt?: string; endsAt?: string };
 subscriptions?: { entries: {id:string; planVersion:string; status:string; startsAt:string; endsAt:string; orderId?:string}[] };
 catalog: { version?: string; products: Product[]; pricing: { operation: string; version: string; reserve: number; successCharge: number; usagePricing?: {mode:string} | null }[] };
 ledger: { entries: Entry[] }; orders: { entries: Order[] }; tasks: { entries: Task[] };
 lottery: { available: boolean; campaign?: { code: string; startsAt: string; endsAt: string; rules: { description?: string; drawsPerAccount: number; rechargeThresholdMinor?:number; rewardValidityDays?:number; weightTotal?:number } }; drawsRemaining?: number; drawsUsed?: number; drawsExpired?: number; prizes?: { code: string; name: string; credits: number; weight: number; remaining?: number }[] };
 lotteryHistory: { entries: Draw[] };
}
export function availableCredits(wallet: Pick<Snapshot,'hostedCredits'|'welcomeCredits'|'credits'>) {
 const hosted = wallet.hostedCredits
 if (!hosted) return wallet.credits.available
 const welcome = wallet.welcomeCredits ?? 0
 return hosted.available === null ? welcome || null : hosted.available + welcome
}
export function consumedCredits(wallet: Pick<Snapshot,'hostedCredits'|'credits'>) {
 return wallet.credits.consumed + (wallet.hostedCredits?.consumed ?? 0)
}
export function taskCredits(wallet: Pick<Snapshot,'hostedCredits'|'welcomeCredits'|'credits'>, operation: string) {
 const hosted = wallet.hostedCredits
 if (!hosted) return wallet.credits.available
 return (wallet.welcomeCredits ?? 0) +
  (operation === 'text_chat' && hosted.aiConsumptionEnabled ? hosted.available ?? 0 : 0)
}
export type WalletAction = { action: 'order'; sku: string; key: string; method?: string } | { action: 'pay' | 'refund_order' | 'cancel_order' | 'order_status' | 'task_status' | 'cancel'; id: string } | { action: 'ledger' | 'orders'; offset: number } | { action: 'draw'; key: string } | { action: 'task'; operation: string; key: string; outcome: string; prompt?: string } | {action:'records';section:string;offset:number;from:string;to:string;kind:string;q:string}
 | { action: 'now_pay_overview' }
 | { action: 'now_pay_create'; sku_version: string; order_id?: string; batch?: import('./NowPay').Installment }
 | { action: 'now_pay_refresh'; id: string }
export const walletRequest = <T,>(input: WalletAction) => invoke<T>('billing_wallet_request', { input })
export function checkedSnapshot(value: unknown): Snapshot {
 const s = value as Snapshot | null
 if (!s || !((s.status === 'connected_test' && s.testMode === true) || (s.status === 'connected_cloud' && s.testMode === false)) || !s.email || !s.credits || ![s.credits.available, s.credits.frozen, s.credits.consumed, s.credits.expiringSoon].every(n => Number.isSafeInteger(n) && n >= 0)
   || !s.subscription || !Array.isArray(s.catalog?.products) || !Array.isArray(s.catalog?.pricing) || !Array.isArray(s.ledger?.entries) || !Array.isArray(s.orders?.entries) || !Array.isArray(s.tasks?.entries) || !s.lottery || !Array.isArray(s.lotteryHistory?.entries)) throw new Error('计费服务响应无效，余额未确认。')
 return s
}
export const statusLabel = (s: string) => ({ awaiting_payment: '待支付', cancelled: '已取消', not_posted: '未发放', refund_pending: '退款待核对', paid: '测试支付已入账', closed: '支付失败 / 已关闭', reserved: '额度已冻结', submitted: '任务执行中', cancel_requested: '取消已请求，等待确认', pending_reconciliation: '待核对（额度仍冻结）', succeeded: '已结算', settled: '已结算', refunded: '已释放额度', failed: '失败', posted: '已入账', active: '生效中', scheduled: '待生效', revoked: '已撤销', expired: '已到期', none: '暂无订阅', awarded: '奖励已发放', no_reward: '未中奖'  }[s] || s)
export const operationLabel = (s: string) => ({ copywriting: 'AI 文案生成', image_generation: 'AI 图片生成', image_edit: 'AI 图片编辑', vision: '图片理解', text_chat: '文字对话', purchase_credit: '充值', purchase_bonus: '充值赠送', subscription_grant: '订阅赠送', lottery_reward: '活动奖励', expiry: '额度到期', reserve: '任务冻结', settle: '消费结算', failure_refund: '失败释放', cancel_refund: '取消释放', manual_adjustment: '人工调账' }[s] || s)
export const dateLabel = (s?: string | null) => s ? new Date(s).toLocaleString() : '—'
export function wheelBackground(weights: number[]) {
 const total = weights.reduce((n, w) => n + w, 0)
 if (!total || weights.some(w => !Number.isSafeInteger(w) || w <= 0)) return '#e2e8e6'
 const colors = ['#d1eae4', '#f5dfac', '#d6dcee', '#efd5dd']
 let end = 0
 return `conic-gradient(${weights.map((w, i) => {
  const start = end; end += w / total * 100
  return `${colors[i % colors.length]} ${start}% ${end}%`
 }).join(',')})`
}
