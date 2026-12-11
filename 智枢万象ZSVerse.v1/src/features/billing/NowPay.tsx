import { useCallback, useEffect, useRef, useState } from 'react'
import { creditsLabel } from './Presentation'
import type { Snapshot } from './wallet'
import { Button, InputNumber, Modal } from 'antd'
import './credits-checkout.css'

type Offer = { sku: string; skuVersion: string; amountMinor: number; credits: number }
type Order = { id: string; status: string; createdAt: string; offer: Offer | null }
type Overview = { enabled: boolean; balance?: number | null; catalog?: Offer[]; orders?: Order[]; purchaseSkuVersion?: string; purchaseApproved?: boolean; repeatPurchases?: boolean }
type Entry = { url: string; qr: string; expiresAtBeijing: string }
type Purchase = { id: string; status: string; entry: Entry | null }
type Observation = { id: string; status: string; balance: number | null }

export function approvedCreditsCatalog(catalog: Snapshot['catalog']): Offer[] {
  return (catalog.version ? catalog.products : []).flatMap(product =>
    product.kind === 'credit_pack' && product.sku && product.currency === 'CNY' ? [{
      sku: product.sku, skuVersion: product.skuVersion, amountMinor: product.amountMinor, credits: product.credits,
    }] : [])
}

const money = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })
const orderStates: Record<string, string> = { prepared: '准备中', waiting: '等待付款', payment_observed: '支付宝已确认付款', unknown: '待查询', failed: '未成功' }

export function NowPay({ overview, create, refresh, open, fallback, catalog, initialSku, initialQuantity }: {
  overview: () => Promise<Overview>
  create: (skuVersion: string, orderId?: string) => Promise<Purchase>
  refresh: (id: string) => Promise<Observation>
  open?: (url: string) => Promise<void>
  fallback: React.ReactNode
  catalog?: Offer[]
  initialQuantity?: number
  initialSku?: string
}) {
  const [data, setData] = useState<Overview>()
  const [purchase, setPurchase] = useState<Purchase>()
  const [selected, setSelected] = useState<Offer>()
  const [quantity, setQuantity] = useState<number | null>(1)
  const [completed, setCompleted] = useState(0)
  const [planActive, setPlanActive] = useState(false)
  const requestId = useRef<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const running = useRef(false)
  const lastReturnCheck = useRef(0)
  const restoredSelection = useRef(false)
  useEffect(() => {
    let active = true
    void overview().then(value => { if (active) setData(value) }, () => { if (active) setData({ enabled: false }) })
    return () => { active = false }
  }, [overview])
  useEffect(()=>{
    if (!data || !initialSku || restoredSelection.current) return
    restoredSelection.current = true
    const selected = (data.catalog?.length ? data.catalog : catalog)?.find(offer=>offer.sku===initialSku)
    if (selected) {
      setSelected(selected)
      if(initialQuantity && Number.isInteger(initialQuantity) && initialQuantity >= 1 && initialQuantity <= 20) setQuantity(initialQuantity)
    }
  },[catalog,data,initialSku,initialQuantity])

  const run = useCallback(async (action: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try { await action() }
    catch { setError('支付宝请求未确认。请查询原订单，或稍后重试同一档位。') }
    finally { running.current = false; setBusy(false) }
  }, [])

  const checkOrder = useCallback((id: string) => run(async () => {
    const observation = await refresh(id)
    setData(previous => previous && { ...previous, balance: observation.balance,
      orders: previous.orders?.map(row => row.id === observation.id ? { ...row, status: observation.status } : row) })
    if (purchase?.id === observation.id && purchase.status !== 'payment_observed' && observation.status === 'payment_observed') {
      setCompleted(count => count + 1)
      requestId.current = undefined
    }
    setPurchase(previous => previous?.id === observation.id ? { ...previous, status: observation.status } : previous)
  }), [purchase, refresh, run])

  const pending = data?.orders?.find(order => ['waiting', 'unknown', 'prepared'].includes(order.status))
  const pendingId = pending?.id
  useEffect(() => {
    if (!pendingId) return
    function checkOnReturn() {
      if (!pendingId || document.visibilityState !== 'visible' || running.current ||
          Date.now() - lastReturnCheck.current < 5000) return
      lastReturnCheck.current = Date.now()
      void checkOrder(pendingId)
    }
    checkOnReturn()
    window.addEventListener('focus', checkOnReturn)
    document.addEventListener('visibilitychange', checkOnReturn)
    return () => {
      window.removeEventListener('focus', checkOnReturn)
      document.removeEventListener('visibilitychange', checkOnReturn)
    }
  }, [pendingId, checkOrder])

  if (!data) return <p role="status">正在加载充值档位…</p>
  const offers = data.catalog?.length ? data.catalog : catalog
  if (!offers?.length) return fallback
  const paid = data.orders?.some(order => order.status === 'payment_observed') || purchase?.status === 'payment_observed'
  const entry = purchase?.status === 'payment_observed' ? null : purchase?.entry
  const expiresAt = entry ? Date.parse(entry.expiresAtBeijing.replace(' ', 'T') + '+08:00') : 0

  const count = quantity !== null && Number.isInteger(quantity) && quantity >= 1 && quantity <= 20 ? quantity : 0
  const resumable = pending && pending.offer?.skuVersion === selected?.skuVersion
  const canBuySelected = Boolean(selected && count > completed && data.enabled && data.purchaseApproved &&
    (data.repeatPurchases ? (!pending || resumable) : selected.skuVersion === data.purchaseSkuVersion && !paid && count === 1))
  return <section className="wallet-offline-view" aria-label="Credits 充值">
    {error && <p role="alert">{error}</p>}
    <div className="wallet-products">
      {offers.map(offer => <button className="credit-pack" key={offer.skuVersion} disabled={busy || planActive} onClick={()=>{
        setSelected(offer); setQuantity(1); setCompleted(0); setPurchase(undefined); requestId.current=undefined
      }} aria-label={`选择 ${offer.sku}`}>
        <strong>{creditsLabel(offer.credits)} <small>Credits</small></strong>
        <span>{money.format(offer.amountMinor / 100)}</span>
      </button>)}
    </div>
    {selected && <Modal centered open title="确认充值" footer={null} onCancel={()=>{if(!busy){setSelected(undefined);setPlanActive(false)}}}>
      <div className="zv-checkout">
        <label htmlFor="zsverse-pack-quantity">购买数量（份）</label>
        <InputNumber id="zsverse-pack-quantity" min={1} max={20} precision={0} value={quantity} disabled={planActive}
          onChange={value=>{setQuantity(value);setCompleted(0)}}/>
        <dl><div><dt>应付金额</dt><dd>{count ? money.format(selected.amountMinor * count / 100) : '—'}</dd></div>
          <div><dt>充值额度</dt><dd>{count ? `${creditsLabel(selected.credits * count)} Credits` : '—'}</dd></div></dl>
        {!count && <p role="status">请输入 1–20 之间的整数。</p>}
        {count>1 && <p>每份单独在支付宝付款。已确认 {completed}/{count} 份。</p>}
      {!entry && (canBuySelected
        ? <Button type="primary" loading={busy} onClick={() => {
          setPlanActive(true)
          if (data.repeatPurchases) requestId.current ??= resumable ? pending.id : crypto.randomUUID()
          void run(async () => {
            const order = requestId.current ? await create(selected.skuVersion, requestId.current) : await create(selected.skuVersion)
            setPurchase(order)
            if (order.status === 'payment_observed' && (purchase?.id !== order.id || purchase.status !== 'payment_observed')) {
              setCompleted(value=>value+1)
              requestId.current=undefined
            }
            setData(await overview())
          })
        }}>{resumable || (!data.repeatPurchases && data.orders?.length) ? '恢复原支付宝付款入口' : count > 1 ? `创建第 ${completed+1} 份付款入口` : '确认创建支付宝付款入口'}</Button>
        : <p role="status">{completed > 0 && completed===count ? '全部订单已确认付款。' : pending && data.repeatPurchases ? '请先确认原有订单的支付结果。' : '当前购买未开放。'}</p>)}
      {error && <p role="alert">{error}</p>}
      {entry && <div className="zv-checkout-link">
      {expiresAt > Date.now() ? <>
        {open && <button disabled={busy} onClick={() => void run(() => open(entry.qr))}>在系统浏览器打开支付宝</button>}
        {!open && <a href={entry.qr} target="_blank" rel="noopener noreferrer">打开支付宝购买页</a>}
        <p>入口有效期至 {entry.expiresAtBeijing}（北京时间）。</p>
      </> : <p role="status">支付宝付款入口已过期，请查询原订单。</p>}
        <Button disabled={busy} onClick={()=>void checkOrder(purchase!.id)}>查询付款结果</Button>
      </div>}
      </div>
    </Modal>}
    <h4>充值记录</h4>
    {data.orders?.length ? <ul>{data.orders.map(order => <li key={order.id}>
      {order.offer ? creditsLabel(order.offer.credits) : '—'} Credits · {orderStates[order.status] ?? '待查询'}{' '}
      <button disabled={busy} onClick={() => void checkOrder(order.id)}>查询此订单并刷新余额</button>
    </li>)}</ul> : <p>暂无充值记录。</p>}
  </section>
}
