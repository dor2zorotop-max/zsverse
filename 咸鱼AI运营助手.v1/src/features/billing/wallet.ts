import { invoke } from '@tauri-apps/api/core'
export type Product = { skuVersion: string; sku?: string; kind: string; name: string; amountMinor: number; currency: string; credits: number; bonusCredits: number; validityDays: number | null; rules?: string; metadata?: {discountLabel?: string; source?: string} }
export type Order = { id: string; skuVersion: string; status: string; amountMinor: number; currency: string; credits: number; bonusCredits: number; createdAt: string; expiresAt?: string; paidAt?: string; grantStatus?: string; paymentMethod?: string; productName?: string | null; catalogVersion?: string | null; sku?: string | null }
export type Task = { id: string; operation: string; status: string; ruleVersion: string; reserved: number; settled: number; errorCode?: string; progressPercent?: number; createdAt?: string; endedAt?: string; attempts?: number; result?: {provider?: string; simulated?: boolean; text?: string; imageSvg?: string; model?:string; requestId?:string; usage?:{input_tokens?:number;output_tokens?:number;prompt_tokens?:number;completion_tokens?:number}; supplierCost?:number|null} }
export type Entry = { id: string; taskId?: string; businessRef?: string; operation?: string; kind: string; status: string; deltaAvailable: number; deltaFrozen: number; deltaConsumed: number; createdAt: string; reason?: string; ruleVersion?: string; source?: string }
export type Draw = { id: string; prizeCode?: string; ticketOrderId?: string; prizeName: string; credits: number; status: string; rewardStatus: string; createdAt: string; expiresAt: string }
export type TaskBlockedReason =
 | 'pricing_unavailable'
 | 'quote_limits'
 | 'insufficient_credits'
 | 'hosted_pending'
 | 'pilot_used'
 | 'hosted_disabled'
 | 'pilot_text_only'
 | 'balance_unavailable'
 | 'authorization_exhausted'
export type TaskAccessEntry = {
 quoteId?: string
 expiresAt?: string
 payloadSha256?: string
 estimatedCredits?: number
 reserveCredits?: number
 breakdown?: {
   reasoningEffort?: string
   estimateBasis?: 'recent_usage' | 'upper_bound'
   source?:string; localReserveCredits?:number; hostedReserveCredits?:number
   missingUsageCredits?: number; outputMicrosPerImage?: number
   model?: string; size?: string; quality?: string; imageCount?: number; referenceCount?: number
   inputTokens?: number; outputTokens?: number; searchCalls?: number; depth?: number; count?: number
 }
 operation: string
 enabled: boolean
 source: 'ledger' | 'welcome' | 'hosted' | 'welcome_then_hosted' | 'acceptance'
 availableCredits: number
 reserve: number | null
 blockedReason: TaskBlockedReason | null
 ruleVersion?: string | null
 remainingCalls?: number
}
export type TaskPrice = {
 operation: string
 version: string
 reserve: number
 successCharge?: number
 controlledTest?: boolean
 usagePricing?: {
  mode: string
  model?: string
  availableModels?: string[]
  reasoningEfforts?: Record<string, string[]>
  reservationMode?: string
  tokensPerUnit?: number
  inputCredits?: number
  outputCredits?: number
  minimumCredits?: number
  creditsPerImage?: number
  instructionTokenLimit?: number
  referenceTokenLimit?: number
 } | null
}
export type ZsCardInfo = {
 cardNumber: string
 issuedAt: string
 newlyIssued?: boolean
}
export function extractZsCard(input: unknown): ZsCardInfo | undefined {
 if (!input || typeof input !== 'object') return undefined
 const raw = (input as { zsCard?: unknown }).zsCard ?? input
 if (!raw || typeof raw !== 'object') return undefined
 const obj = raw as Record<string, unknown>
 const cardNumber = typeof obj.cardNumber === 'string' ? obj.cardNumber.trim() : ''
 if (!cardNumber) return undefined
 const issuedAt = typeof obj.issuedAt === 'string' ? obj.issuedAt : ''
 const newlyIssued = obj.newlyIssued === true
 return { cardNumber, issuedAt, newlyIssued }
}
export function maskAccountLabel(email?: string | null, phone?: string | null): string {
 const cleanEmail = (email ?? '').trim()
 if (cleanEmail && cleanEmail.includes('@')) {
  const parts = cleanEmail.split('@')
  const local = parts[0] ?? ''
  const domain = parts[1] ?? ''
  if (local.length <= 2) return `${local[0] ?? '*'}***@${domain}`
  return `${local.slice(0, 2)}***${local.slice(-1)}@${domain}`
 }
 const cleanPhone = (phone ?? '').trim()
 if (cleanPhone.length >= 7) return `${cleanPhone.slice(0, 3)}****${cleanPhone.slice(-4)}`
 return cleanEmail || cleanPhone || '—'
}
export type Snapshot = {
 role?: string; commerceSandbox?: boolean; displayName?: string; zsCard?: ZsCardInfo | null;
 overview?:{total:number;consumed:number;todayConsumed:number}; status: 'connected_test' | 'connected_cloud'; testMode: boolean; provider?: string; environment?: string; paymentsEnabled?: boolean; email: string; requestScope: string;
 credits: { total?: number; recharged?: number; available: number; frozen: number; consumed: number; expiringSoon: number; expiringAt: string | null };
 hostedCredits?: { source: 'alipay_ai_pay'; available: number | null; quotaUnit: 'POINT'; frozen: number; consumed: number; recharged: number; aiConsumptionEnabled: boolean; commercial?: boolean; pilotUsed?: boolean } | null;
 welcomeCredits?: number;
 aiAcceptance?: Record<string, number> | null;
 acceptedTasks?: {id:string;operation:string}[];
 taskAccess?: Record<string, TaskAccessEntry> | null;
 subscription: { status: string; planVersion?: string; startsAt?: string; endsAt?: string };
 subscriptions?: { entries: {id:string; planVersion:string; status:string; startsAt:string; endsAt:string; orderId?:string}[] };
 catalog: { version?: string; products: Product[]; pricing: TaskPrice[] };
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
export function taskCredits(wallet: Pick<Snapshot,'hostedCredits'|'welcomeCredits'|'credits'|'taskAccess'>, operation: string) {
 const access = wallet.taskAccess?.[operation]
 if (access && typeof access.availableCredits === 'number') return access.availableCredits
 const hosted = wallet.hostedCredits
 if (!hosted) return wallet.credits.available
 const hostedAllowed = hosted.aiConsumptionEnabled && !hosted.pilotUsed && hosted.frozen <= 0 && (hosted.commercial || operation === 'text_chat')
 return (wallet.welcomeCredits ?? 0) + (hostedAllowed ? hosted.available ?? 0 : 0)
}
export type WalletAction = { action: 'order'; sku: string; key: string; method?: string } | { action: 'pay' | 'refund_order' | 'cancel_order' | 'order_status' | 'task_status' | 'cancel'; id: string } | { action: 'ledger' | 'orders'; offset: number } | { action: 'draw'; key: string } | { action: 'task'; operation: string; key: string; outcome: string; prompt?: string } | { action: 'quote'; operation: string; payload: Record<string, unknown> } | {action:'records';section:string;offset:number;from:string;to:string;kind:string;q:string}
 | { action: 'now_pay_overview' }
 | { action: 'now_pay_create'; sku_version: string; order_id?: string; batch?: import('./NowPay').Installment }
 | { action: 'now_pay_refresh' | 'now_pay_cancel'; id: string }
 | { action: 'test_recharge'; sku_version: string; key: string }
export const walletRequest = <T,>(input: WalletAction) => invoke<T>('billing_wallet_request', { input })
export function checkedSnapshot(value: unknown): Snapshot {
 const s = value as Snapshot | null
 if (!s || !((s.status === 'connected_test' && s.testMode === true) || (s.status === 'connected_cloud' && s.testMode === false)) || !s.email || !s.credits || ![s.credits.available, s.credits.frozen, s.credits.consumed, s.credits.expiringSoon].every(n => Number.isSafeInteger(n) && n >= 0)
   || !s.subscription || !Array.isArray(s.catalog?.products) || !Array.isArray(s.catalog?.pricing) || !Array.isArray(s.ledger?.entries) || !Array.isArray(s.orders?.entries) || !Array.isArray(s.tasks?.entries) || !s.lottery || !Array.isArray(s.lotteryHistory?.entries)) throw new Error('计费服务响应无效，余额未确认。')
 return s
}
export const statusLabel = (s: string) => ({ created:'已创建，待处理', awaiting_payment: '待支付', cancelled: '已取消', not_posted: '未发放', refund_pending: '退款待核对', paid: '测试支付已入账', closed: '支付失败 / 已关闭', reserved: '额度已冻结', submitted: '任务执行中', cancel_requested: '取消已请求，等待确认', pending_reconciliation: '待核对（额度仍冻结）', succeeded: '已完成', settled: '已完成', refunded: '已释放额度', failed: '失败', posted: '已入账', active: '生效中', scheduled: '待生效', revoked: '已撤销', expired: '已到期', none: '暂无订阅', awarded: '奖励已发放', no_reward: '未中奖'  }[s] || s)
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
