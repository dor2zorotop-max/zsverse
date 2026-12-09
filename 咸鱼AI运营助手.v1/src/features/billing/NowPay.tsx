import { useCallback, useEffect, useRef, useState } from 'react'
import { creditsLabel } from './Presentation'
import { Modal } from 'antd'

type Offer = { sku: string; skuVersion: string; amountMinor: number; credits: number }
type Order = { id: string; status: string; createdAt: string; offer: Offer | null }
type Overview = { enabled: boolean; balance?: number | null; catalog?: Offer[]; orders?: Order[]; purchaseSkuVersion?: string; purchaseApproved?: boolean }
type Entry = { url: string; qr: string; expiresAtBeijing: string }
type Purchase = { id: string; status: string; entry: Entry | null }
type Observation = { id: string; status: string; balance: number | null }

const money = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })
const orderStates: Record<string, string> = { prepared: '准备中', waiting: '等待付款', payment_observed: '支付宝已确认付款', unknown: '待查询', failed: '未成功' }

export function NowPay({ overview, create, refresh, open, fallback }: {
  overview: () => Promise<Overview>
  create: (skuVersion: string) => Promise<Purchase>
  refresh: (id: string) => Promise<Observation>
  open?: (url: string) => Promise<void>
  fallback: React.ReactNode
}) {
  const [data, setData] = useState<Overview>()
  const [purchase, setPurchase] = useState<Purchase>()
  const [selected, setSelected] = useState<Offer>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const running = useRef(false)
  const lastReturnCheck = useRef(0)
  useEffect(() => {
    let active = true
    void overview().then(value => { if (active) setData(value) }, () => { if (active) setData({ enabled: false }) })
    return () => { active = false }
  }, [overview])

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
    setPurchase(previous => previous?.id === observation.id ? { ...previous, status: observation.status } : previous)
  }), [refresh, run])

  const pendingId = data?.orders?.find(order => ['waiting', 'unknown'].includes(order.status))?.id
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
  if (!data.enabled) return fallback
  const paid = data.orders?.some(order => order.status === 'payment_observed') || purchase?.status === 'payment_observed'
  const entry = paid ? null : purchase?.entry
  const expiresAt = entry ? Date.parse(entry.expiresAtBeijing.replace(' ', 'T') + '+08:00') : 0

  const canBuySelected = Boolean(selected && selected.skuVersion === data.purchaseSkuVersion && data.purchaseApproved && !paid)
  return <section className="wallet-offline-view" aria-label="Credits 充值">
    {error && <p role="alert">{error}</p>}
    <div className="wallet-products">
      {data.catalog?.map(offer => <button className="credit-pack" key={offer.skuVersion} disabled={busy} onClick={()=>setSelected(offer)} aria-label={`选择 ${offer.sku}`}>
        <strong>{creditsLabel(offer.credits)} <small>Credits</small></strong>
        <span>{money.format(offer.amountMinor / 100)}</span>
      </button>)}
    </div>
    {selected && <Modal centered open title="确认充值" footer={null} onCancel={()=>setSelected(undefined)}>
      <dl><dt>应付金额</dt><dd>{money.format(selected.amountMinor / 100)}</dd><dt>充值额度</dt><dd>{creditsLabel(selected.credits)} Credits</dd></dl>
      {canBuySelected
        ? <><p>付款将在支付宝托管页由你确认。</p>
        <button disabled={busy || paid} onClick={() => void run(async () => {
          setPurchase(await create(selected.skuVersion))
          setSelected(undefined)
          setData(await overview())
        })}>{data.orders?.length ? '恢复原支付宝付款入口' : '确认创建支付宝付款入口'}</button></>
        : <p role="status">此档位暂不可购买。</p>}
    </Modal>}
    {entry && <div>
      {expiresAt > Date.now() ? <>
        {open && <button disabled={busy} onClick={() => void run(() => open(entry.qr))}>在系统浏览器打开支付宝</button>}
        {!open && <a href={entry.qr} target="_blank" rel="noopener noreferrer">打开支付宝购买页</a>}
        <p>入口有效期至 {entry.expiresAtBeijing}（北京时间）。返回后将查询原订单及托管余额。</p>
      </> : <p role="status">支付宝付款入口已过期，请查询原订单。</p>}
    </div>}
    <h4>充值记录</h4>
    {data.orders?.length ? <ul>{data.orders.map(order => <li key={order.id}>
      {order.offer ? creditsLabel(order.offer.credits) : '—'} Credits · {orderStates[order.status] ?? '待查询'}{' '}
      <button disabled={busy} onClick={() => void checkOrder(order.id)}>查询此订单并刷新余额</button>
    </li>)}</ul> : <p>暂无充值记录。</p>}
  </section>
}
