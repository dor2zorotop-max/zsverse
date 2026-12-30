import { Button } from '../components/GlassControls'
import '../features/billing/billingLayout.css'
import { Settlement } from '../features/billing/TaskAmounts'
import { taskFailureText } from '../features/billing/taskQuote'
import { label as uiLabel, useSiteLanguage } from './siteLocale'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Input, Modal, Select, Tag } from 'antd'
import { ArrowUpRight, ShieldCheck, Sparkles, Wallet } from 'lucide-react'
import { consumedCredits, availableCredits, dateLabel, extractZsCard, operationLabel, statusLabel, taskCredits, type Draw, type Order, type Task, type ZsCardInfo } from '../features/billing/wallet'
import { ZsMemberCard } from '../components/ZsMemberCard'
import { useAccountWallet } from './useAccountWallet'
import { accountApi, http, post } from './api'
import { NowPay, type Installment, approvedCreditsCatalog } from '../features/billing/NowPay'
import { drawResult } from '../features/billing/billingEvents'
import { creditsLabel } from '../features/billing/Presentation'
import { CreditsWheel } from '../features/billing/CreditsWheel'
import { wheelTarget } from '../features/billing/wheelGeometry'
import { confirmPendingRequest, pendingRequestKey } from '../features/billing/pendingRequest'
import { DateReelPicker } from '../components/DateReelPicker'
import { EmptyData, LoadState, Panel, RefreshButton, useData, useOperation } from './shared'

type RecordPage = { entries: Task[]; total: number }
const money = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })
const nowPayOverview = <T,>() => http<T>('/v1/payments/nowpay')
const nowPayCreate = <T,>(skuVersion: string, orderId?: string, batch?: Installment) => post<T>('/v1/payments/nowpay', { skuVersion, orderId, batch })
const nowPayRefresh = <T,>(id: string) => post<T>(`/v1/payments/nowpay/${encodeURIComponent(id)}/refresh`, {})
const nowPayCancel = (id: string) => post<{ id?: string; status: string }>(`/v1/payments/nowpay/${encodeURIComponent(id)}/cancel`, {})

function statusColor(status: string): string {
  if (status === 'succeeded' || status === 'settled' || status === 'paid' || status === 'posted') return 'success'
  if (status === 'reserved' || status === 'submitted' || status === 'pending_reconciliation' || status === 'awaiting_payment') return 'processing'
  if (status === 'failed' || status === 'closed') return 'error'
  return 'default'
}

const webBilling = {
  records(query: { from: string; to: string; q: string; kind: string; offset: number }) {
    const params = new URLSearchParams({ section: 'tasks', ...query, offset: String(query.offset) })
    return http<RecordPage>(`/v1/records?${params}`)
  },
  orders: (offset: number) => http<{ entries: Order[] }>(`/v1/orders?offset=${offset}`),
  order: (id: string) => http<Order>(`/v1/orders/${encodeURIComponent(id)}`),
  cancelOrder: (id: string) => post<unknown>(`/v1/orders/${encodeURIComponent(id)}/cancel`, {}),
  task: (id: string) => http<Task>(`/v1/tasks/${encodeURIComponent(id)}`),
  draw: (idempotencyKey: string) => post<Draw>('/v1/lottery/draw', { idempotencyKey }),
  testRecharge: accountApi.testRecharge,
  nowPayOverview, nowPayCreate, nowPayRefresh, nowPayCancel,
}

export type BillingApi = typeof webBilling & {
  openPayment?: (url: string) => Promise<void>
  recharge?: () => void
  guide?: () => Promise<void>
}

function Records({ api, inspect }: { api: BillingApi; inspect: (id: string) => void }) {
  const { copy } = useSiteLanguage()
  const [filter, setFilter] = useState({ from: '', to: '', q: '', kind: '' })
  const [query, setQuery] = useState({ ...filter, offset: 0 })
  const load = useCallback(() => api.records(query), [api, query])
  const data = useData(load)

  return (
    <div className="zv-wallet-records zv-stack">
      <form className="zv-wallet-filter-bar" onSubmit={event => { event.preventDefault(); setQuery({ ...filter, offset: 0 }) }}>
        <label>
          <span>{uiLabel('开始日期')}</span>
          <DateReelPicker
            value={filter.from}
            onChange={from => setFilter(prev => ({ ...prev, from }))}
            placeholder={copy(['滚动选择开始日', 'Start date'])}
            ariaLabel={uiLabel('开始日期')}
          />
        </label>
        <label>
          <span>{uiLabel('结束日期')}</span>
          <DateReelPicker
            value={filter.to}
            onChange={to => setFilter(prev => ({ ...prev, to }))}
            placeholder={copy(['滚动选择结束日', 'End date'])}
            ariaLabel={uiLabel('结束日期')}
          />
        </label>
        <label>
          <span>{uiLabel('业务类型')}</span>
          <Select
            value={filter.kind}
            options={['', 'copywriting', 'text_chat', 'image_generation', 'image_edit', 'vision'].map(value => ({
              value,
              label: value ? operationLabel(value) : uiLabel('全部'),
            }))}
            onChange={value => setFilter(prev => ({ ...prev, kind: value }))}
          />
        </label>
        <label>
          <span>{uiLabel('任务或订单号')}</span>
          <Input value={filter.q} maxLength={128} placeholder={copy(['按单号检索…', 'Search ID…'])} onChange={e => setFilter(prev => ({ ...prev, q: e.target.value }))} />
        </label>
        <div className="zv-align-end">
          <Button htmlType="submit" type="primary" loading={data.busy}>{uiLabel('查询')}</Button>
        </div>
      </form>

      <LoadState busy={data.busy} error={data.error}>
        {data.value && !data.busy && (
          <>
            {data.value.entries.length ? (
              <div className="platform-table zv-wallet-table-wrap">
                <table className="zv-table zv-wallet-table">
                  <thead>
                    <tr>
                      <th scope="col">{uiLabel('时间')}</th>
                      <th scope="col">{uiLabel('功能')}</th>
                      <th scope="col">{uiLabel('状态')}</th>
                      <th scope="col" className="num">{uiLabel('消耗 Credits')}</th>
                      <th scope="col">{uiLabel('详情')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.value.entries.map(task => (
                      <tr key={task.id}>
                        <td className="mono">{dateLabel(task.createdAt)}</td>
                        <td><strong>{operationLabel(task.operation)}</strong></td>
                        <td>
                          <Tag color={statusColor(task.status)}>
                            {task.status === 'succeeded' || task.status === 'settled' ? uiLabel('已完成') : statusLabel(task.status)}
                          </Tag>
                        </td>
                        <td className="num mono">{creditsLabel(task.settled)}</td>
                        <td><Button type="link" size="small" onClick={() => inspect(task.id)}>{uiLabel('查看')}</Button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyData text={uiLabel('暂无使用记录')} />
            )}
            <div className="zv-toolbar">
              <Button disabled={!query.offset} onClick={() => setQuery({ ...query, offset: query.offset - 20 })}>{uiLabel('上一页')}</Button>
              <span>{uiLabel('第 {page} 页').replace('{page}', String(query.offset / 20 + 1))}</span>
              <Button disabled={query.offset + 20 >= data.value.total} onClick={() => setQuery({ ...query, offset: query.offset + 20 })}>{uiLabel('下一页')}</Button>
            </div>
          </>
        )}
      </LoadState>
    </div>
  )
}

function Orders({ api }: { api: BillingApi }) {
  const { copy } = useSiteLanguage()
  const [offset, setOffset] = useState(0)
  const [selected, setSelected] = useState<Order>()
  const operation = useOperation()
  const load = useCallback(() => api.orders(offset), [api, offset])
  const data = useData(load)
  return (
    <div className="zv-stack">
      {operation.feedback}
      <LoadState busy={data.busy} error={data.error}>
        {data.value && (data.value.entries.length ? (
          <div className="platform-table zv-wallet-table-wrap">
            <table className="zv-table zv-wallet-table">
              <thead>
                <tr>
                  <th scope="col">{uiLabel('订单')}</th>
                  <th scope="col">{uiLabel('创建时间')}</th>
                  <th scope="col" className="num">{uiLabel('金额')}</th>
                  <th scope="col">{uiLabel('状态')}</th>
                  <th scope="col">{uiLabel('详情')}</th>
                </tr>
              </thead>
              <tbody>
                {data.value.entries.map(order => (
                  <tr key={order.id}>
                    <td><strong>{order.productName || order.skuVersion}</strong><small className="mono">{order.id}</small></td>
                    <td className="mono">{dateLabel(order.createdAt)}</td>
                    <td className="num mono">{order.currency === 'CNY' ? money.format(order.amountMinor / 100) : `${order.amountMinor} ${order.currency}`}</td>
                    <td><Tag color={statusColor(order.status)}>{order.status === 'paid' ? uiLabel('服务端已入账') : statusLabel(order.status)}</Tag></td>
                    <td>
                      <Button size="small" disabled={operation.busy} onClick={() => void operation.run(async () => setSelected(await api.order(order.id)))}>
                        {uiLabel('查询状态')}
                      </Button>
                      {['awaiting_payment', 'waiting'].includes(order.status) &&
                        <Button disabled={operation.busy || data.busy} onClick={() => void operation.run(async () => {
                          try {
                            await api.cancelOrder(order.id)
                          } finally {
                            await data.reload()
                            const current = await api.order(order.id)
                            if (current.id === order.id) setSelected(current)
                            if (current.status === 'paid') window.dispatchEvent(new Event('zs-wallet-changed'))
                          }
                        })}>{copy(['取消订单', 'Cancel order'])}</Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyData text={uiLabel('暂无订单')} />
        ))}
      </LoadState>
      <div className="zv-toolbar">
        <Button disabled={!offset || data.busy} onClick={() => setOffset(offset - 20)}>{uiLabel('上一页')}</Button>
        <RefreshButton busy={data.busy} onClick={() => void data.reload()} />
        <Button disabled={data.busy || (data.value?.entries.length ?? 0) < 20} onClick={() => setOffset(offset + 20)}>{uiLabel('下一页')}</Button>
      </div>
      {selected && (
        <dl className="zv-detail zv-wallet-detail-card">
          <dt>{uiLabel('订单编号')}</dt><dd className="mono">{selected.id}</dd>
          <dt>{uiLabel('商品版本')}</dt><dd>{selected.skuVersion}</dd>
          <dt>{uiLabel('订单额度')}</dt><dd>{selected.credits.toLocaleString('zh-CN')} Credits{selected.bonusCredits > 0 && ` + ${selected.bonusCredits} 赠送`}</dd>
          <dt>{uiLabel('支付状态')}</dt><dd>{selected.status === 'paid' ? uiLabel('服务端已入账') : statusLabel(selected.status)}</dd>
          <dt>{uiLabel('额度状态')}</dt><dd>{selected.grantStatus ? statusLabel(selected.grantStatus) : uiLabel('等待确认')}</dd>
          <dt>{uiLabel('支付时间')}</dt><dd>{dateLabel(selected.paidAt)}</dd>
          <dt>{uiLabel('支付期限')}</dt><dd>{dateLabel(selected.expiresAt)}</dd>
        </dl>
      )}
    </div>
  )
}

type WebWallet = Awaited<ReturnType<typeof accountApi.wallet>>

function restoredWheelRotation(wallet: WebWallet): number {
  const prizes = wallet.lottery.prizes ?? []
  const latest = wallet.lotteryHistory.entries[0]
  const code = latest?.prizeCode
  if (code && prizes.some(prize => prize.code === code)) {
    return wheelTarget(prizes, code, 0)
  }
  return 0
}

function lotterySyncKey(wallet: WebWallet, latestOverride?: Pick<Draw, 'id' | 'prizeCode'> | null): string {
  const latest = latestOverride ?? wallet.lotteryHistory.entries[0]
  const prizesSig = (wallet.lottery.prizes ?? []).map(p => `${p.code}:${p.weight}`).join(',')
  return `${wallet.userId}|${latest?.id ?? ''}|${latest?.prizeCode ?? ''}|${prizesSig}`
}

function WalletLottery({
  api,
  wallet,
  refresh,
  walletError = '',
  walletBusy = false,
}: {
  api: BillingApi
  wallet: WebWallet
  refresh: () => Promise<void>
  walletError?: string
  walletBusy?: boolean
}) {
  const { copy } = useSiteLanguage()
  const operation = useOperation()
  const [draw, setDraw] = useState<Draw>()
  const [rotation, setRotation] = useState(() => restoredWheelRotation(wallet))
  const [spinning, setSpinning] = useState(false)
  const [awaitingWalletSync, setAwaitingWalletSync] = useState(false)
  const [refreshingSync, setRefreshingSync] = useState(false)
  const active = useRef(false)
  const mounted = useRef(false)
  const userIdRef = useRef(wallet.userId)
  const lastServerKeyRef = useRef(lotterySyncKey(wallet))
  const pendingDrawKeyRef = useRef('')

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    if (!spinning) return
    const timer = window.setTimeout(() => setSpinning(false), 2100)
    return () => window.clearTimeout(timer)
  }, [spinning])

  useEffect(() => {
    const serverKey = lotterySyncKey(wallet)
    if (userIdRef.current !== wallet.userId) {
      // Account switch: clear prior user's draw/spin/sync lock and immediately restore new account's latest valid prize.
      userIdRef.current = wallet.userId
      lastServerKeyRef.current = serverKey
      pendingDrawKeyRef.current = ''
      setDraw(undefined)
      setSpinning(false)
      setAwaitingWalletSync(false)
      setRotation(restoredWheelRotation(wallet))
      return
    }
    if (serverKey === lastServerKeyRef.current) {
      // Snapshot has not changed (e.g. post-draw refresh is still in flight > 2100ms or failed): preserve current draw & angle.
      return
    }
    if (pendingDrawKeyRef.current && serverKey === pendingDrawKeyRef.current) {
      // Server snapshot confirmed the local draw we already rotated/animated to: sync marker without interrupting angle/spin.
      lastServerKeyRef.current = serverKey
      pendingDrawKeyRef.current = ''
      setAwaitingWalletSync(false)
      return
    }
    if (!spinning) {
      // Genuinely new server snapshot (e.g. drawn on Desktop or another tab): align pointer to latest valid prize.
      lastServerKeyRef.current = serverKey
      pendingDrawKeyRef.current = ''
      setAwaitingWalletSync(false)
      setDraw(undefined)
      setRotation(restoredWheelRotation(wallet))
    }
  }, [wallet, spinning])

  const walletRefreshNeeded = Boolean((awaitingWalletSync && !refreshingSync) || walletError)

  const retryWalletRefresh = async () => {
    if (refreshingSync) return
    setRefreshingSync(true)
    try {
      await refresh()
    } catch {
      // Kept in walletRefreshNeeded state so user can retry cleanly without misleading AI errors.
    } finally {
      if (mounted.current) setRefreshingSync(false)
    }
  }

  const drawOnce = () => {
    if (active.current || spinning || awaitingWalletSync || walletRefreshNeeded) return
    active.current = true
    const currentUserId = wallet.userId
    void operation.run(async () => {
      // Desktop snapshots already carry the opaque scope used by pending requests.
      let scope = currentUserId
      if (api === webBilling) {
        const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(currentUserId))
        scope = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
      }
      if (!mounted.current || userIdRef.current !== currentUserId) return
      const key = pendingRequestKey(scope, 'draw')
      const result = await api.draw(key)
      if (!mounted.current || userIdRef.current !== currentUserId) return
      confirmPendingRequest(scope, 'draw')
      drawResult(scope, result)
      setDraw(result)
      const prizes = wallet.lottery.prizes ?? []
      pendingDrawKeyRef.current = lotterySyncKey(wallet, result)
      setAwaitingWalletSync(true)
      if (result.prizeCode && prizes.some(prize => prize.code === result.prizeCode)) {
        setRotation(prev => wheelTarget(prizes, result.prizeCode!, prev))
        setSpinning(!window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      }
      setRefreshingSync(true)
      try {
        await refresh()
      } catch {
        // Draw already succeeded on server; keep awaitingWalletSync=true so user refreshes wallet before drawing again.
      } finally {
        if (mounted.current) setRefreshingSync(false)
      }
    }).finally(() => { active.current = false })
  }
  return (
    <>
      {operation.feedback}
      {walletRefreshNeeded && (
        <Alert
          type="warning"
          showIcon
          role="alert"
          title={
            awaitingWalletSync
              ? copy([
                '本次抽奖已成功，但钱包余额与剩余抽奖券待刷新；为避免按过期票数继续抽奖，请先刷新钱包同步最新票数与记录。',
                'Your draw succeeded, but wallet balance and remaining tickets need to refresh before drawing again.',
              ])
              : copy([
                '钱包余额与剩余抽奖券待刷新，同步最新票数前已暂停抽奖，请先点击刷新钱包。',
                'Wallet balance and remaining tickets need to refresh before drawing.',
              ])
          }
          action={
            <Button size="small" loading={refreshingSync || walletBusy} onClick={() => void retryWalletRefresh()}>
              {copy(['刷新钱包', 'Refresh wallet'])}
            </Button>
          }
        />
      )}
      <CreditsWheel
        lottery={wallet.lottery}
        history={wallet.lotteryHistory.entries}
        draw={draw}
        rotation={rotation}
        busy={operation.busy || awaitingWalletSync || walletRefreshNeeded}
        spinning={spinning}
        onStop={() => setSpinning(false)}
        onDraw={wallet.commerceSandbox || wallet.lottery.available ? drawOnce : undefined}
      />
    </>
  )
}

type BillingProps = {
  page: 'wallet' | 'recharge' | 'orders' | 'usage' | 'lottery'
  displayName?: string
  userCard?: ZsCardInfo | null
}

export function Billing(props: BillingProps) {
  const data = useAccountWallet()
  return <BillingView {...props} data={data} />
}

export function BillingView({ page, displayName, userCard, data, api = webBilling }: BillingProps & {
  api?: BillingApi
  data: ReturnType<typeof useData<WebWallet | undefined>>
}) {
  const { copy } = useSiteLanguage()
  const operation = useOperation()
  const [detail, setDetail] = useState<Task>()
  const [previewOp, setPreviewOp] = useState<'text_chat' | 'copywriting' | 'image_generation' | 'image_edit' | 'vision'>('text_chat')
  const wallet = data.value

  const moduleBreakdown = useMemo(() => {
    const entries = wallet?.tasks?.entries ?? []
    const totals = new Map<string, number>()
    let sum = 0
    for (const t of entries) {
      if (t.settled > 0) {
        totals.set(t.operation, (totals.get(t.operation) ?? 0) + t.settled)
        sum += t.settled
      }
    }
    if (!sum) return []
    const colors: Record<string, string> = {
      text_chat: '#2484ff',
      copywriting: '#0a8f6a',
      image_generation: '#6366f1',
      image_edit: '#22c1dc',
      vision: '#f59e0b',
    }
    return [...totals.entries()].map(([op, value]) => ({
      op,
      label: operationLabel(op),
      value,
      pct: Math.max(4, Math.round((value / sum) * 100)),
      color: colors[op] || '#1264d1',
    }))
  }, [wallet?.tasks?.entries])

  const totalAvail = wallet && !data.error ? availableCredits(wallet) : null
  const taskUsable = wallet ? taskCredits(wallet, previewOp) : null

  useEffect(() => {
    if (data.busy) return
    window.dispatchEvent(new CustomEvent('zs-wallet-synced', {
      detail: {
        userId: wallet?.userId ?? null,
        available: data.error ? null : totalAvail,
        error: Boolean(data.error),
      },
    }))
  }, [data.busy, data.error, wallet?.userId, totalAvail])

  return (
    <div className="zv-stack zv-wallet-v3">
      {operation.feedback}

      {page === 'wallet' && (
        <LoadState busy={data.busy} error={data.error}>
          {wallet && (
            <>
              {/* #15 Four-Bucket Luminous Hero Asset Card + #5 ZS Card */}
              <section className="zv-wallet-hero">
                <div className="zv-wallet-hero-main">
                  <span className="zv-wallet-chip"><Wallet size={14} />{copy(['Credits 资产总览', 'Credits Overview'])}</span>
                  <div style={{ margin: '10px 0 14px' }}>
                    <ZsMemberCard
                      card={extractZsCard(wallet) ?? userCard}
                      nickname={displayName || wallet.displayName}
                      account={wallet.email}
                      balance={totalAvail}
                      compact
                    />
                  </div>
                  <div className="zv-wallet-total">
                    <span className="zv-wallet-total-label">{uiLabel('可用 Credits')}</span>
                    <strong>{totalAvail === null ? uiLabel('待刷新') : creditsLabel(totalAvail)}</strong>
                    <span>Credits</span>
                  </div>
                  <p className="zv-wallet-sub">
                    <span>{uiLabel('已消费 Credits')} <b>{creditsLabel(consumedCredits(wallet))}</b></span>
                    {wallet.credits.frozen > 0 && <> · <span>{copy(['预占冻结中', 'Frozen'])} <b>{creditsLabel(wallet.credits.frozen)}</b></span></>}
                    {(wallet.hostedCredits?.recharged ?? wallet.credits.recharged) != null && (
                      <> · <span>{uiLabel('累计充值到账')} <b>{creditsLabel(wallet.hostedCredits?.recharged ?? wallet.credits.recharged ?? 0)}</b></span></>
                    )}
                  </p>
                  <div className="zv-wallet-hero-actions">
                    <Button type="primary" size="large" href={api.recharge ? undefined : '#recharge'} onClick={api.recharge} style={{ borderRadius: 999 }}>
                      {copy(['立即充值', 'Top up Credits'])}
                    </Button>
                    <Button size="large" href={api.guide ? undefined : '/docs/?chapter=credits'} onClick={api.guide && (() => void operation.run(api.guide!))} style={{ borderRadius: 999 }} icon={<ArrowUpRight size={15} />}>
                      {copy(['查看计费说明', 'Billing guide'])}
                    </Button>
                    <RefreshButton busy={data.busy} onClick={() => void data.reload()} />
                  </div>
                </div>

                {/* 4 Explicit Buckets */}
                <div className="zv-wallet-buckets">
                  <div className="zv-bucket-card">
                    <span>{copy(['普通可用余额', 'Standard Balance'])}</span>
                    <strong>{creditsLabel(wallet.credits.available)}</strong>
                    <small>{copy(['适用于已开通商业报价的全部任务', 'Usable across priced modules'])}</small>
                  </div>

                  {(wallet.welcomeCredits ?? 0) > 0 && (
                    <div className="zv-bucket-card">
                      <span>{copy(['赠送 / 体验额度', 'Welcome / Trial'])}</span>
                      <strong>{creditsLabel(wallet.welcomeCredits!)}</strong>
                      <small>{copy(['活动赠额；计量试用仅计入赠送额度', 'Promotional grant; metered trials draw here'])}</small>
                    </div>
                  )}

                  {wallet.hostedCredits && (
                    <div className="zv-bucket-card">
                      <span>{copy(['支付宝托管额度', 'Alipay Hosted Quota'])}</span>
                      <strong>{wallet.hostedCredits.available === null ? uiLabel('待刷新') : creditsLabel(wallet.hostedCredits.available)}</strong>
                      <small>
                        {wallet.hostedCredits.aiConsumptionEnabled
                          ? (wallet.hostedCredits.commercial
                            ? copy(['商业托管消费已启用，按实际任务用量扣减', 'Commercial hosted AI consumption enabled'])
                            : copy(['当前适用：已启用许可的文字对话试点', 'Scope: licensed text chat pilot']))
                          : copy(['已核验余额，待开启对应任务消费开关', 'Verified balance; awaiting consumption switch'])}
                      </small>
                    </div>
                  )}

                  <div className="zv-bucket-card highlight">
                    <div className="zv-bucket-head">
                      <span><Sparkles size={13} />{copy(['本任务可用额', 'Usable for Task'])}</span>
                      <Select
                        size="small"
                        value={previewOp}
                        onChange={v => setPreviewOp(v)}
                        options={[
                          { value: 'text_chat', label: copy(['AI 对话', 'AI Chat']) },
                          { value: 'copywriting', label: copy(['内容创作', 'Copywriting']) },
                          { value: 'image_generation', label: copy(['图片生成', 'Image Gen']) },
                          { value: 'image_edit', label: copy(['图片编辑', 'Image Edit']) },
                          { value: 'vision', label: copy(['图片理解', 'Vision']) },
                        ]}
                      />
                    </div>
                    <strong>{taskUsable === null ? '—' : creditsLabel(taskUsable)}</strong>
                    <small>{copy(['按当前所选业务口径实时换算，避免误解', 'Real-time spendable amount for selected task'])}</small>
                  </div>
                </div>
              </section>

              {/* Consumption Breakdown Bar (shown only when real settled data exists) */}
              {moduleBreakdown.length > 0 && (
                <section className="zv-wallet-breakdown">
                  <div className="zv-section-heading">
                    <h3>{copy(['按业务维度消耗概览', 'Usage Breakdown by Module'])}</h3>
                    <span className="zv-muted"><ShieldCheck size={14} style={{ verticalAlign: -2 }} /> {copy(['服务端核验结算数据', 'Server-settled usage'])}</span>
                  </div>
                  <div className="zv-breakdown-bar" role="img" aria-label={copy(['业务消耗占比', 'Usage breakdown'])}>
                    {moduleBreakdown.map(seg => (
                      <span key={seg.op} style={{ width: `${seg.pct}%`, background: seg.color }} title={`${seg.label}: ${seg.value} Credits`} />
                    ))}
                  </div>
                  <div className="zv-breakdown-legend">
                    {moduleBreakdown.map(seg => (
                      <div key={seg.op}>
                        <i style={{ background: seg.color }} />
                        <span>{seg.label}</span>
                        <strong>{creditsLabel(seg.value)} Credits ({seg.pct}%)</strong>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </LoadState>
      )}

      {page !== 'wallet' && page !== 'usage' && (
        <Panel
          title={{ recharge: uiLabel('Credits 充值'), orders: uiLabel('订单中心'), lottery: uiLabel('抽奖活动') }[page]}
          actions={<RefreshButton busy={data.busy} onClick={() => void data.reload()} />}
        >
          <LoadState busy={data.busy} error={wallet && page === 'lottery' ? '' : data.error}>
            {wallet && page === 'recharge' && (
              <NowPay
                scope={wallet.userId}
                key={wallet.userId}
                overview={api.nowPayOverview}
                create={api.nowPayCreate}
                refresh={api.nowPayRefresh}
                cancel={api.nowPayCancel}
                open={api.openPayment}
                onTestRecharge={async (skuVersion, idempotencyKey) => {
                  const res = await api.testRecharge(skuVersion, idempotencyKey)
                  await data.reload()
                  return res
                }}
                catalog={approvedCreditsCatalog(wallet.catalog)}
                initialQuantity={Number(new URLSearchParams(location.search).get('quantity'))}
                initialSku={new URLSearchParams(location.search).get('pack') ?? undefined}
                memberCard={{
                  card: extractZsCard(wallet) ?? userCard,
                  nickname: displayName || wallet.displayName,
                  account: wallet.email,
                  balance: totalAvail,
                }}
                fallback={<EmptyData text={uiLabel('暂无充值档位')} />}
              />
            )}
            {wallet && page === 'lottery' && <WalletLottery api={api} key={wallet.userId} wallet={wallet} refresh={data.reload} walletError={data.error} walletBusy={data.busy} />}
            {page === 'orders' && <Orders api={api} />}
          </LoadState>
        </Panel>
      )}

      {(page === 'wallet' || page === 'usage') && (
        <Panel title={uiLabel('使用记录')}>
          <Records api={api} inspect={id => void operation.run(async () => setDetail(await api.task(id)))} />
          <Modal centered title={uiLabel('使用详情')} open={!!detail} onCancel={() => setDetail(undefined)} footer={null}>
            {detail && (
              <dl className="zv-detail">
                <dt>{uiLabel('任务编号')}</dt><dd className="mono">{detail.id}</dd>
                <dt>{uiLabel('状态')}</dt><dd>{statusLabel(detail.status)}</dd>
                {detail.status === 'refunded' && ['image_generation', 'image_edit'].includes(detail.operation) && (
                  <><dt>{copy(['说明', 'Details'])}</dt><dd>{copy(taskFailureText(detail))}</dd></>
                )}
                <dt>{uiLabel('模型')}</dt><dd>{detail.result?.model ?? '未返回'}</dd>
                <dt>{uiLabel('输入 Tokens')}</dt><dd>{detail.result?.usage?.input_tokens ?? detail.result?.usage?.prompt_tokens ?? '未返回'}</dd>
                <dt>{uiLabel('输出 Tokens')}</dt><dd>{detail.result?.usage?.output_tokens ?? detail.result?.usage?.completion_tokens ?? '未返回'}</dd>
                <dt>{uiLabel('已用额度')}</dt><dd><Settlement task={detail} showSettled/></dd>
              </dl>
            )}
          </Modal>
        </Panel>
      )}
    </div>
  )
}
