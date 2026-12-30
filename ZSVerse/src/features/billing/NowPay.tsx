import { walletRequest } from './wallet'
import { Button, ActionButton, ActionLink, canRenderGlass } from '../../components/GlassControls'
import { useCallback, useEffect, useRef, useState } from 'react'
import { readPlan, reservePart, finishPlan, planKey, type CheckoutPlan } from './checkoutPlan'
import { label, useSiteLanguage } from '../../web/siteLocale'
import { creditsLabel } from './Presentation'
import type { Snapshot } from './wallet'
import { InputNumber, Modal, QRCode, Tag } from 'antd'
import { CircleCheck, RefreshCw, ShieldCheck } from 'lucide-react'
import { notify } from '../../mvp/toast'
import { paymentResult } from './billingEvents'
import { creditPackMeta } from './creditPacks'
import { PackMotion } from './PackMotion'
import { ZsMemberCard, type ZsMemberCardProps } from '../../components/ZsMemberCard'
import './credits-checkout.css'

type Offer = { sku: string; skuVersion: string; amountMinor: number; credits: number }
type Order = { grantStatus?: string; id: string; status: string; providerPending?: boolean; createdAt: string; offer: Offer | null }
export type Installment = { id: string; number: number; quantity: number }
export type TestRechargeResult = { simulated: true; credits: number; tickets: number; orderId: string }
type Overview = {
  batch?: (CheckoutPlan & { statuses?: Record<string, string>; entries?: Record<string, Entry> }) | null
  enabled: boolean
  reason?: 'ready' | 'pending_order' | 'tester' | 'role_restricted' | 'disabled' | string
  balance?: number | null
  catalog?: Offer[]
  orders?: Order[]
  purchaseSkuVersion?: string
  purchaseApproved?: boolean
  repeatPurchases?: boolean
}
type Entry = { url: string; qr: string; expiresAtBeijing: string }
type Purchase = { id: string; status: string; entry: Entry | null }
type Observation = { grantStatus?: string; id: string; status: string; providerPending?: boolean; balance: number | null; entry?: Entry | null }

function checkoutSweep(button: HTMLElement, work: Promise<void>) {
  if (!canRenderGlass() || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  void import('../../leibox/glass-sweep').then(({ sweepPage, sweepFrom }) => {
    if (button.isConnected) sweepPage({
      ...sweepFrom(button, 'center'), work, change: () => {},
      tune: { gather: 90, run: 420 }, colors: ['#89cfff', '#1465ce', '#d6ebff', '#4786ce'],
    })
  }).catch(() => {})
}

type CancelResponse = { id?: string; status: string; providerPending?: boolean }

function reconcileStatus(...states: (string | undefined)[]) {
  if (states.includes('payment_observed')) return 'payment_observed'
  if (states.includes('cancelled')) return 'cancelled'
  if (states.includes('failed')) return states.includes('cancel_requested') ? 'cancelled' : 'failed'
  if (states.includes('cancel_requested')) return 'cancel_requested'
  return states.find(Boolean)
}

export function approvedCreditsCatalog(catalog: Snapshot['catalog']): Offer[] {
  return (catalog.version ? catalog.products : []).flatMap(product =>
    product.kind === 'credit_pack' && product.sku && product.currency === 'CNY' ? [{
      sku: product.sku, skuVersion: product.skuVersion, amountMinor: product.amountMinor, credits: product.credits,
    }] : [])
}

const orderStates: Record<string, Parameters<typeof label>[0]> = {
  prepared: '准备中',
  waiting: '等待付款',
  payment_observed: '支付宝已确认付款',
  unknown: '待查询',
  failed: '未成功',
}

function testRechargeKeyStorage(scope: string, skuVersion: string) {
  return `zs-test-recharge-key:${scope}:${skuVersion}`
}

class TestRechargeStorageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TestRechargeStorageError'
  }
}

function getOrCreateTestRechargeKey(scope: string, skuVersion: string): string {
  const storageKey = testRechargeKeyStorage(scope, skuVersion)
  try {
    const existing = sessionStorage.getItem(storageKey)
    if (existing && existing.trim()) return existing
    const created = crypto.randomUUID()
    sessionStorage.setItem(storageKey, created)
    const verify = sessionStorage.getItem(storageKey)
    if (verify !== created) {
      throw new Error('storage_unverified')
    }
    return created
  } catch {
    // Fail-closed: never mint an unpersisted UUID that could double-credit on retry when sessionStorage is unavailable/full.
    throw new TestRechargeStorageError('当前浏览器会话存储不可用或已满，为防止重复入账已阻止本次模拟充值。请清理浏览器存储空间或关闭无痕限制后重试。')
  }
}

function clearTestRechargeKey(scope: string, skuVersion: string) {
  try {
    sessionStorage.removeItem(testRechargeKeyStorage(scope, skuVersion))
  } catch { /* ignore */ }
}

export function NowPay({
  overview,
  create,
  refresh,
  open,
  cancel,
  onTestRecharge,
  fallback,
  catalog,
  initialSku,
  initialQuantity,
  scope,
  memberCard,
}: {
  scope: string
  overview: () => Promise<Overview>
  create: (skuVersion: string, orderId?: string, batch?: Installment) => Promise<Purchase>
  refresh: (id: string) => Promise<Observation>
  cancel?: (id: string) => Promise<CancelResponse>
  onTestRecharge?: (skuVersion: string, idempotencyKey: string) => Promise<TestRechargeResult>
  open?: (url: string) => Promise<void>
  fallback: React.ReactNode
  catalog?: Offer[]
  initialQuantity?: number
  initialSku?: string
  memberCard?: ZsMemberCardProps
}) {
  const [data, setData] = useState<Overview>()
  const [overviewError, setOverviewError] = useState('')
  const [reloadNonce, setReloadNonce] = useState(0)
  const [purchase, setPurchase] = useState<Purchase>()
  const [selected, setSelected] = useState<Offer>()
  const [quantity, setQuantity] = useState<number | null>(1)
  const { language, copy } = useSiteLanguage()
  const money = new Intl.NumberFormat(language, { style: 'currency', currency: 'CNY' })
  const [plan, setPlan] = useState<CheckoutPlan | null>(null)
  const [storageError, setStorageError] = useState(false)
  const [observations, setObservations] = useState<Record<string, string>>({})
  const [didRestore, setDidRestore] = useState(false)
  const mounted = useRef(false)
  const revision = useRef(0)
  const pendingOrder = useRef<string | undefined>(undefined)

  useEffect(() => {
    mounted.current = true
    const load = () => {
      try {
        setPlan(readPlan(scope))
        setStorageError(false)
      } catch { setStorageError(true) }
      setDidRestore(true)
    }
    load()
    const changed = (event: StorageEvent) => {
      if (event.key === null || event.key === planKey(scope)) {
        setPurchase(undefined)
        setSelected(undefined)
        restoredSelection.current = false
        load()
      }
    }
    window.addEventListener('storage', changed)
    return () => {
      mounted.current = false
      ++revision.current
      window.removeEventListener('storage', changed)
    }
  }, [scope])

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const running = useRef(false)
  const lastReturnCheck = useRef(0)
  const restoredSelection = useRef(false)

  useEffect(() => {
    let active = true
    let lastCheck = 0
    const load = () => {
      const request = ++revision.current
      lastCheck = Date.now()
      void overview().then(value => {
        if (!active || request !== revision.current) return
        setObservations(previous => {
          const next = { ...previous }
          for (const order of value.orders ?? []) {
            next[order.id] = reconcileStatus(order.status, next[order.id]) ?? order.status
          }
          for (const [id, status] of Object.entries(value.batch?.statuses ?? {})) {
            next[id] = reconcileStatus(status, next[id]) ?? status
          }
          return next
        })
        if (value.batch) {
          try {
            const { statuses, entries, ...cloud } = value.batch
            const saved = readPlan(scope)
            const ahead = saved && saved.skuVersion === cloud.skuVersion && saved.quantity === cloud.quantity &&
              saved.orderIds.length === cloud.orderIds.length + 1 && cloud.orderIds.every((id, index) => saved.orderIds[index] === id)
            const current = ahead ? saved : cloud
            if (JSON.stringify(saved) !== JSON.stringify(current)) {
              localStorage.setItem(planKey(scope), JSON.stringify(current))
              restoredSelection.current = false
              setPurchase(undefined)
            }
            const unresolved = cloud.orderIds.find(id => statuses?.[id] !== 'payment_observed')
            if (unresolved && entries?.[unresolved]) {
              setPurchase({ id: unresolved, status: statuses?.[unresolved] ?? 'unknown', entry: entries[unresolved] })
            }
            setPlan(current)
          } catch { setStorageError(true) }
        }
        setData(previous => ({
          ...value,
          orders: value.orders?.map(order => {
            const prior = previous?.orders?.find(row => row.id === order.id)
            if (prior?.status === 'cancelled' && ['waiting', 'prepared', 'unknown', 'cancel_requested'].includes(order.status)) {
              return prior
            }
            return order
          }),
        }))
        setOverviewError('')
        setError('')
      }, (cause: unknown) => {
        if (!active || request !== revision.current) return
        const err = cause as { status?: number; httpStatus?: number; code?: string } | undefined
        const status = err?.status ?? err?.httpStatus
        // #6: Never overwrite `data.enabled = false` on transient catalog/network errors.
        if (status === 401 || err?.code === 'unauthenticated') {
          setOverviewError(copy(['登录状态已失效，请重新登录后再查看充值通道。', 'Session expired. Sign in again to load recharge options.']))
        } else if (status === 429 || err?.code === 'rate_limited') {
          setOverviewError(copy(['请求过于频繁，请稍后点击重试刷新充值档位。', 'Too many requests. Retry in a moment.']))
        } else {
          setOverviewError(copy(['充值通道暂时连接异常（非支付关闭），请点击重试或查询原订单。', 'Could not reach the recharge catalog. Retry or check existing orders.']))
        }
      })
    }
    const resume = () => {
      if (document.visibilityState === 'visible' && !pendingOrder.current && !running.current && Date.now() - lastCheck >= 5000) load()
    }
    load()
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      active = false
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [overview, scope, reloadNonce, copy])

  useEffect(() => {
    if (!didRestore || !data || (!plan && !initialSku) || restoredSelection.current) return
    restoredSelection.current = true
    const chosen = (data.catalog?.length ? data.catalog : catalog)?.find(offer => plan ? offer.skuVersion === plan.skuVersion : offer.sku === initialSku)
    if (chosen) {
      setSelected(chosen)
      if (plan) setQuantity(plan.quantity)
      else if (initialQuantity && Number.isInteger(initialQuantity) && initialQuantity >= 1 && initialQuantity <= 20) setQuantity(initialQuantity)
    }
  }, [catalog, data, initialSku, initialQuantity, plan, didRestore])

  const run = useCallback(async (action: () => Promise<void>) => {
    if (running.current) return
    ++revision.current
    running.current = true
    setBusy(true)
    setError('')
    try { await action() }
    catch (err) {
      if (!mounted.current) return
      if (err instanceof TestRechargeStorageError) {
        setError(err.message)
        notify(err.message, 'warning')
        return
      }
      const message = '支付宝请求未确认。请查询原订单，或稍后重试同一档位。'
      setError(message)
      notify(label(message), 'warning')
    }
    finally { running.current = false; setBusy(false) }
  }, [])

  const unresolvedRef = useRef<string | undefined>(undefined)
  const [paymentToVerify, setPaymentToVerify] = useState<string>()
  const statusOf = useCallback((id: string) => reconcileStatus(
    observations[id],
    data?.orders?.find(row => row.id === id)?.status,
    purchase?.id === id ? purchase.status : undefined,
  ), [observations, data?.orders, purchase])

  const checkOrder = useCallback((id: string, manual = true, cancelling = false) => run(async () => {
    const request = revision.current
    let known = statusOf(id)
    if (cancelling) {
      if (!known || !['waiting', 'prepared', 'unknown'].includes(known)) return
      try {
        const result = cancel ? await cancel(id) : await walletRequest<CancelResponse>({ action: 'now_pay_cancel', id })
        if (!mounted.current || request !== revision.current) return
        if ((!result.id || result.id === id) && ['cancel_requested', 'payment_observed', 'cancelled', 'failed'].includes(result.status)) {
          const status = reconcileStatus(result.status, known, 'cancel_requested') ?? result.status
          known = status
          setObservations(previous => ({ ...previous, [id]: status }))
          setPurchase(previous => previous?.id === id ? { ...previous, status, entry: null } : previous)
          if (status === 'cancelled' && result.status === 'cancelled') {
            setData(previous => previous && {
              ...previous,
              orders: previous.orders?.map(row => row.id === id ? { ...row, status, providerPending: result.providerPending } : row),
            })
            if (data?.reason === 'pending_order' || !data?.enabled) setReloadNonce(n => n + 1)
            notify(copy(['订单已取消，可重新选择套餐。', 'Order cancelled. You can select another pack.']), 'info')
            return
          }
          if (status === 'payment_observed') {
            setPaymentToVerify(id)
            paymentResult(scope, id, status, false)
          }
        }
      } catch { /* Callback can win race */ }
      if (!mounted.current || request !== revision.current) return
    }
    const result = await refresh(id)
    if (!mounted.current || request !== revision.current) return
    if (result.id !== id) throw new Error('Order mismatch')
    const status = reconcileStatus(result.status, known) ?? result.status
    if (status === 'payment_observed' && result.status !== status) return
    if (status === 'payment_observed') {
      const posted = result.grantStatus === 'posted' || (result.grantStatus == null && Number.isFinite(result.balance))
      if (posted) setPaymentToVerify(previous => previous === id ? undefined : previous)
      else setPaymentToVerify(id)
    }
    const observation = { ...result, status }
    const matchedOrder = data?.orders?.find(row => row.id === observation.id)
    if (status === 'cancelled') {
      if (manual) notify(copy(['订单已取消。', 'Order cancelled.']), 'info')
    } else if (status !== 'cancel_requested') {
      paymentResult(scope, id, observation.status, manual, {
        grantStatus: observation.grantStatus ?? matchedOrder?.grantStatus,
        credits: matchedOrder?.offer?.credits ?? (id === unresolvedRef.current ? selected?.credits : null),
        balance: observation.balance ?? null,
      })
    }
    setData(previous => previous && {
      ...previous,
      balance: observation.balance,
      orders: previous.orders?.map(row => row.id === observation.id ? { ...row, status, providerPending: observation.providerPending } : row),
    })
    setObservations(previous => ({ ...previous, [id]: observation.status }))
    setPurchase(previous => previous?.id !== observation.id && observation.id !== unresolvedRef.current ? previous : ({
      id: observation.id,
      status: observation.status,
      entry: status === 'waiting' ? observation.entry === undefined && previous?.id === id ? previous.entry : observation.entry ?? null : null,
    }))
  }), [cancel, copy, data?.orders, data?.enabled, data?.reason, refresh, run, scope, selected?.credits, statusOf])

  const orders = data?.orders?.map(order => ({ ...order, status: statusOf(order.id) ?? order.status }))
  const pending = orders?.find(order => order.status === 'cancel_requested') ??
    orders?.find(order => ['waiting', 'unknown', 'prepared'].includes(order.status))
  const ids = plan?.orderIds ?? []
  const completed = ids.filter(id => statusOf(id) === 'payment_observed').length
  const unresolved = ids.find(id => statusOf(id) !== 'payment_observed')
  unresolvedRef.current = unresolved
  const closed = !!unresolved && statusOf(unresolved) === 'cancelled'
  const failed = !!unresolved && (statusOf(unresolved) === 'failed' || closed)
  const settled = !!plan && (completed === plan.quantity || failed)
  const cancellingId = [unresolved, pending?.id, purchase?.id].find(id => id && statusOf(id) === 'cancel_requested')
  const pendingId = cancellingId ?? paymentToVerify ?? (failed ? pending?.id : unresolved ?? pending?.id ?? (purchase?.status === 'waiting' ? purchase.id : undefined))

  useEffect(() => {
    if (!closed || !plan) return
    let active = true
    void finishPlan(scope, plan).then(() => {
      if (!active) return
      setPlan(readPlan(scope))
      setPurchase(undefined)
      setSelected(undefined)
    }).catch(() => { if (active) setStorageError(true) })
    return () => { active = false }
  }, [closed, plan, scope])

  pendingOrder.current = pendingId
  useEffect(() => {
    if (!didRestore || !data || !pendingId) return
    function checkOnReturn() {
      if (!pendingId || document.visibilityState !== 'visible' || running.current ||
        Date.now() - lastReturnCheck.current < 5000) return
      lastReturnCheck.current = Date.now()
      void checkOrder(pendingId, false)
    }
    checkOnReturn()
    const timer = window.setInterval(checkOnReturn, 6000)
    window.addEventListener('focus', checkOnReturn)
    document.addEventListener('visibilitychange', checkOnReturn)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', checkOnReturn)
      document.removeEventListener('visibilitychange', checkOnReturn)
    }
  }, [pendingId, checkOrder, didRestore, Boolean(data)])

  const expiry = purchase?.entry?.expiresAtBeijing
  const expiresAt = expiry ? Date.parse(expiry.replace(' ', 'T') + '+08:00') : 0
  const [, setExpired] = useState(0)
  useEffect(() => {
    const delay = expiresAt - Date.now()
    if (!(delay > 0 && delay < 2147483647)) return
    const timer = window.setTimeout(() => setExpired(expiresAt), delay + 1)
    return () => window.clearTimeout(timer)
  }, [expiresAt])

  if (!didRestore || (!data && !overviewError)) return <p role="status">{label('正在加载充值档位…')}</p>

  const offers = data?.catalog?.length ? data.catalog : catalog
  const isTesterMode = Boolean(onTestRecharge && data?.reason === 'tester')

  if (!offers?.length) {
    if (overviewError) {
      return (
        <section className="wallet-offline-view zv-recharge-v4" aria-label={label('Credits 充值')}>
          <p role="alert">{overviewError}</p>
          <Button type="primary" icon={<RefreshCw size={14} />} onClick={() => { setOverviewError(''); setReloadNonce(n => n + 1) }}>
            {copy(['重试加载充值通道', 'Retry loading catalog'])}
          </Button>
        </section>
      )
    }
    return fallback
  }

  const paid = orders?.some(order => order.status === 'payment_observed') || purchase?.status === 'payment_observed'
  const cancellationNotice = copy(['取消请求已记录，支付渠道仍待确认。', 'Cancellation requested. Awaiting payment provider confirmation.'])
  const entry = purchase && (!plan || purchase.id === unresolved) && (!pending || pending.offer?.skuVersion === selected?.skuVersion) && statusOf(purchase.id) === 'waiting' && !failed ? purchase.entry : null

  const count = quantity !== null && Number.isInteger(quantity) && quantity >= 1 && quantity <= 20 ? quantity : 0
  const resumable = pending && pending.offer?.skuVersion === selected?.skuVersion
  const canBuySelected = Boolean(!cancellingId && !storageError && !failed && selected && count > completed && data?.enabled && data?.purchaseApproved &&
    (data.repeatPurchases ? (!pending || resumable) : selected.skuVersion === data.purchaseSkuVersion && !paid && count === 1))
  const cancelButton = (id: string) => (open || cancel) && ['waiting', 'prepared', 'unknown'].includes(statusOf(id) ?? '') &&
    <Button disabled={busy} onClick={() => void checkOrder(id, true, true)}>{copy(['取消订单', 'Cancel order'])}</Button>

  return (
    <section className="wallet-offline-view zv-recharge-v4" aria-label={label('Credits 充值')}>
      {memberCard && (
        <div className="zv-recharge-hero">
          <ZsMemberCard {...memberCard} compact />
          <div className="zv-recharge-hero-copy">
            <span className="zv-recharge-pill"><ShieldCheck size={14} aria-hidden="true" />{copy(['ZS Plan 同源官方充值', 'Official ZS Plan Top-up'])}</span>
            <h3>{copy(['按需充值 Credits，全套 10 大模块通用', 'Top up Credits on demand across all 10 modules'])}</h3>
            <p>{copy(['无自动续费，支持单次选择 1–20 份，支付宝官方收银台确认付款后实时入账并同步卡面余额。', 'No auto-renewal. Choose 1–20 packs and pay securely via Alipay for instant balance sync.'])}</p>
            <ul className="zv-recharge-perks">
              <li><CircleCheck size={14} aria-hidden="true" />{copy(['Web 与 Windows 双端余额实时共享', 'Synced across Web & Windows'])}</li>
              <li><CircleCheck size={14} aria-hidden="true" />{copy(['全功能按实际任务用量透明扣减', 'Transparent pay-as-you-go billing'])}</li>
            </ul>
          </div>
        </div>
      )}

      {overviewError && (
        <div className="zv-toolbar" role="alert" style={{ marginBottom: 12 }}>
          <span>{overviewError}</span>
          <Button size="small" icon={<RefreshCw size={13} />} onClick={() => { setOverviewError(''); setReloadNonce(n => n + 1) }}>
            {copy(['重试加载通道', 'Retry'])}
          </Button>
        </div>
      )}
      {isTesterMode && (
        <div className="zv-toolbar" role="status" style={{ marginBottom: 12 }}>
          <Tag color="blue">{copy(['内测模拟充值模式 · 不产生真实扣款，充值后自动发放 Credits 与转盘抽奖券', 'Tester simulated recharge · No real charge'])}</Tag>
        </div>
      )}
      {!selected && !overviewError && error && <p role="alert">{label(error as Parameters<typeof label>[0])}</p>}

      <div className="wallet-products zv-recharge-grid">
        {offers.map(offer => {
          const meta = creditPackMeta[offer.sku]
          const featured = Boolean(meta?.featured)
          const locked = Boolean(plan) && plan?.skuVersion !== offer.skuVersion
          return (
            <ActionButton
              className={`credit-pack zv-pack-card zv-glass-sweep${featured ? ' featured' : ''}`}
              key={offer.skuVersion}
              disabled={busy || locked}
              onClick={() => {
                setSelected(offer)
                setQuantity(plan?.quantity ?? 1)
                if (!plan) setPurchase(undefined)
              }}
              aria-label={label('选择 {sku}').replace('{sku}', offer.sku)}
            >
              <PackMotion sku={offer.sku} featured={featured} />
              <div className="zv-pack-card-head">
                <span className="zv-pack-name">{meta ? copy(meta.name) : offer.sku}</span>
                {meta?.tag && <span className="zv-pack-tag">{copy(meta.tag)}</span>}
              </div>
              <span className="zv-pack-price">{money.format(offer.amountMinor / 100)}</span>
              <strong className="zv-pack-credits">{creditsLabel(offer.credits)} <small>Credits</small></strong>
              <div className="zv-pack-entitlements">
                <span><CircleCheck size={13} aria-hidden="true" />{copy(['全套 10 大模块通用', 'All 10 modules'])}</span>
                <span><CircleCheck size={13} aria-hidden="true" />{copy(['双端实时同步', 'Web & Windows sync'])}</span>
              </div>
              <span className={`zv-pack-cta${featured ? ' primary' : ''}`}>
                {isTesterMode ? copy(['模拟充值测试', 'Simulate top-up']) : copy(['立即选择', 'Select pack'])}
              </span>
            </ActionButton>
          )
        })}
      </div>

      {selected && (
        <Modal
          centered
          open
          title={isTesterMode ? copy(['内测模拟充值', 'Simulated Top-up']) : label('确认充值')}
          footer={null}
          onCancel={() => {
            if (!busy) {
              setSelected(undefined)
              if (settled && plan) void run(async () => { await finishPlan(scope, plan); setPlan(readPlan(scope)); setPurchase(undefined) })
            }
          }}
        >
          <div className="zv-checkout">
            {!isTesterMode && (
              <>
                <label htmlFor="zsverse-pack-quantity">{label('购买数量（份）')}</label>
                <InputNumber
                  id="zsverse-pack-quantity"
                  min={1}
                  max={20}
                  precision={0}
                  value={quantity}
                  disabled={Boolean(plan)}
                  onChange={setQuantity}
                />
              </>
            )}
            <dl>
              <div><dt>{label('应付金额')}</dt><dd>{count ? money.format(selected.amountMinor * (isTesterMode ? 1 : count) / 100) : '—'}</dd></div>
              <div><dt>{label('充值额度')}</dt><dd>{count ? `${creditsLabel(selected.credits * (isTesterMode ? 1 : count))} Credits` : '—'}</dd></div>
            </dl>
            {!isTesterMode && !count && <p role="status">{label('请输入 1–20 之间的整数。')}</p>}
            {!isTesterMode && count > 1 && <p>{label('每份单独在支付宝付款。已确认 {paid}/{total} 份。').replace('{paid}', String(completed)).replace('{total}', String(count))}</p>}
            {cancellingId && (
              <>
                <p role="status">{cancellationNotice}</p>
                <Button disabled={busy} onClick={() => void checkOrder(cancellingId)}>{label('查询付款结果')}</Button>
              </>
            )}

            {!entry && !cancellingId && (
              isTesterMode && onTestRecharge ? (
                <Button
                  type="primary"
                  loading={busy}
                  onClick={() => void run(async () => {
                    const skuVersion = selected.skuVersion
                    const idempotencyKey = getOrCreateTestRechargeKey(scope, skuVersion)
                    let result: TestRechargeResult
                    try {
                      result = await onTestRecharge(skuVersion, idempotencyKey)
                      clearTestRechargeKey(scope, skuVersion)
                    } catch (err) {
                      const status = (err as { status?: number; httpStatus?: number })?.status ?? (err as { httpStatus?: number })?.httpStatus
                      // Preserve exact same idempotencyKey on unknown/network/timeout/5xx errors so retry never double-credits.
                      if (status === 400 || status === 403 || status === 404 || status === 422) {
                        clearTestRechargeKey(scope, skuVersion)
                      }
                      throw err
                    }
                    notify(
                      copy([
                        `模拟充值成功：+${creditsLabel(result.credits)} Credits${result.tickets ? `，获赠 ${result.tickets} 张转盘抽奖券` : ''}`,
                        `Simulated top-up complete: +${creditsLabel(result.credits)} Credits${result.tickets ? `, ${result.tickets} ticket(s)` : ''}`,
                      ]),
                      'success',
                    )
                    window.dispatchEvent(new Event('zs-wallet-changed'))
                    setSelected(undefined)
                    setReloadNonce(n => n + 1)
                  })}
                >
                  {copy(['确认模拟充值（加 Credits 与抽奖券）', 'Simulate recharge (Add Credits & tickets)'])}
                </Button>
              ) : canBuySelected && data ? (
                <Button
                  type="primary"
                  className="zs-pay-sweep"
                  loading={busy}
                  onClick={event => {
                    const work = run(async () => {
                      let id: string | undefined
                      let part: Installment | undefined
                      if (data.repeatPurchases) {
                        const index = unresolved ? ids.indexOf(unresolved) : ids.length
                        const reserved = await reservePart(scope, plan, selected.skuVersion, count, index, resumable ? pending.id : undefined)
                        if (!mounted.current) return
                        setPlan(reserved)
                        id = reserved.orderIds[index]
                        if (data.batch !== undefined) part = { id: reserved.orderIds[0]!, number: index + 1, quantity: count }
                      }
                      const order = part ? await create(selected.skuVersion, id, part) : id ? await create(selected.skuVersion, id) : await create(selected.skuVersion)
                      if (!mounted.current) return
                      if (id && order.id !== id) throw new Error('Order mismatch')
                      setPurchase(order)
                      if (order.status === 'waiting' && order.entry) {
                        notify(copy(['付款入口已创建，请在支付宝确认付款。', 'Payment link ready. Confirm payment in Alipay.']), 'info')
                      } else {
                        paymentResult(scope, order.id, order.status, true, { credits: selected.credits })
                      }
                      const latest = await overview()
                      if (!mounted.current) return
                      const recorded = latest.orders?.find(item => item.id === order.id)
                      if (recorded && (recorded.status !== order.status || recorded.status === 'payment_observed')) {
                        setObservations(previous => ({ ...previous, [order.id]: recorded.status }))
                        setPurchase(previous => previous?.id === order.id ? { ...previous, status: recorded.status } : previous)
                        paymentResult(scope, order.id, recorded.status, false, { grantStatus: recorded.grantStatus, credits: selected.credits, balance: latest.balance ?? null })
                      }
                      setData(latest)
                    })
                    checkoutSweep(event.currentTarget, work)
                  }}
                >
                  {unresolved || resumable || (!data.repeatPurchases && data.orders?.length)
                    ? label('恢复原支付宝付款入口')
                    : count > 1
                      ? label('创建第 {n} 份付款入口').replace('{n}', String(completed + 1))
                      : label('确认创建支付宝付款入口')}
                </Button>
              ) : overviewError ? (
                <div className="zv-toolbar">
                  <p role="alert" style={{ margin: 0 }}>{overviewError}</p>
                  <Button size="small" icon={<RefreshCw size={13} />} onClick={() => { setOverviewError(''); setReloadNonce(n => n + 1) }}>
                    {copy(['重试加载通道', 'Retry'])}
                  </Button>
                </div>
              ) : (
                <p role="status">
                  {storageError
                    ? label('无法读取待确认订单，请检查浏览器存储。')
                    : failed
                      ? label('此订单未成功。关闭后可重新选择套餐。')
                      : (settled || (!data?.repeatPurchases && purchase?.status === 'payment_observed'))
                        ? label('全部订单已确认付款。')
                        : pending && data?.repeatPurchases
                          ? label('请先确认原有订单的支付结果。')
                          : data?.reason === 'role_restricted'
                            ? copy(['当前账号角色不支持真实支付充值。', 'Real payments are restricted for this account role.'])
                            : label('当前购买未开放。')}
                </p>
              )
            )}

            {error && <p role="alert">{label(error as Parameters<typeof label>[0])}</p>}
            {data?.batch === undefined && plan && !unresolved && !settled && (
              <Button disabled={busy} onClick={() => void run(async () => {
                await finishPlan(scope, plan)
                setPlan(readPlan(scope))
                setSelected(undefined)
                setPurchase(undefined)
              })}>
                {label('结束剩余购买')}
              </Button>
            )}

            {entry && (
              <div className="zv-checkout-link">
                {expiresAt > Date.now() ? (
                  <>
                    <div className="zs-payment-qr" role="img" aria-label={copy(['支付宝付款二维码', 'Alipay payment QR code'])}>
                      <QRCode type="svg" size={216} color="#101820" bgColor="#ffffff" value={entry.qr} />
                    </div>
                    {open && (
                      <ActionButton disabled={busy} onClick={() => {
                        if (expiresAt > Date.now()) void run(() => open(entry.qr))
                        else void checkOrder(purchase!.id)
                      }}>
                        {label('在系统浏览器打开支付宝')}
                      </ActionButton>
                    )}
                    {!open && (
                      <ActionLink href={entry.qr} target="_blank" rel="noopener noreferrer" onClick={event => {
                        if (expiresAt <= Date.now()) { event.preventDefault(); void checkOrder(purchase!.id) }
                      }}>
                        {label('打开支付宝购买页')}
                      </ActionLink>
                    )}
                    <p>{label('入口有效期至 {time}（北京时间）。').replace('{time}', entry.expiresAtBeijing)}</p>
                  </>
                ) : (
                  <p role="status">{label('支付宝付款入口已过期，请查询原订单。')}</p>
                )}
                <Button disabled={busy} onClick={() => void checkOrder(purchase!.id)}>{label('查询付款结果')}</Button>
              </div>
            )}
            {purchase && cancelButton(purchase.id)}
          </div>
        </Modal>
      )}

      <div className="zv-recharge-orders">
        <h4>{label('充值记录')}</h4>
        {orders?.length ? (
          <ul className="zv-recharge-order-list">
            {orders.map(order => (
              <li key={order.id}>
                <div className="zv-recharge-order-meta">
                  <span>
                    {order.offer ? creditsLabel(order.offer.credits) : '—'} Credits · {order.status === 'cancel_requested'
                      ? cancellationNotice
                      : order.status === 'cancelled'
                        ? order.providerPending
                          ? copy(['请勿使用旧付款链接。如已付款，请查询到账结果。', 'Do not use the old payment link. If already paid, check the result.'])
                          : copy(['已取消', 'Cancelled'])
                        : label(orderStates[order.status] ?? '待查询')}
                  </span>
                  <Tag color={order.status === 'payment_observed' ? 'success' : order.status === 'cancelled' ? 'default' : order.status === 'failed' ? 'error' : 'processing'}>
                    {order.status === 'cancelled'
                      ? copy(['已取消', 'Cancelled'])
                      : order.status === 'payment_observed'
                        ? copy(['付款已确认', 'Paid'])
                        : order.status === 'failed'
                          ? copy(['失败', 'Failed'])
                          : copy(['待确认', 'Pending'])}
                  </Tag>
                </div>
                {cancelButton(order.id)}
                <ActionButton className="zv-recharge-refresh-btn" disabled={busy} onClick={() => void checkOrder(order.id)}>
                  <RefreshCw size={13} aria-hidden="true" />
                  {label('查询此订单并刷新余额')}
                </ActionButton>
              </li>
            ))}
          </ul>
        ) : (
          <p className="zv-recharge-empty">{label('暂无充值记录。')}</p>
        )}
      </div>
    </section>
  )
}
