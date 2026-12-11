import { useCallback, useEffect, useRef, useState } from 'react'
import { readPlan, reservePart, finishPlan, planKey, type CheckoutPlan } from './checkoutPlan'
import { label, useSiteLanguage } from '../../web/siteLocale'
import { creditsLabel } from './Presentation'
import type { Snapshot } from './wallet'
import { Button, InputNumber, Modal } from 'antd'
import './credits-checkout.css'

type Offer = { sku: string; skuVersion: string; amountMinor: number; credits: number }
type Order = { id: string; status: string; createdAt: string; offer: Offer | null }
export type Installment = {id:string; number:number; quantity:number}
type Overview = {batch?:(CheckoutPlan & {statuses?: Record<string,string>; entries?: Record<string,Entry>})|null; enabled: boolean; balance?: number | null; catalog?: Offer[]; orders?: Order[]; purchaseSkuVersion?: string; purchaseApproved?: boolean; repeatPurchases?: boolean }
type Entry = { url: string; qr: string; expiresAtBeijing: string }
type Purchase = { id: string; status: string; entry: Entry | null }
type Observation = { id: string; status: string; balance: number | null; entry?: Entry | null }

export function approvedCreditsCatalog(catalog: Snapshot['catalog']): Offer[] {
  return (catalog.version ? catalog.products : []).flatMap(product =>
    product.kind === 'credit_pack' && product.sku && product.currency === 'CNY' ? [{
      sku: product.sku, skuVersion: product.skuVersion, amountMinor: product.amountMinor, credits: product.credits,
    }] : [])
}

const orderStates: Record<string, Parameters<typeof label>[0]> = { prepared: '准备中', waiting: '等待付款', payment_observed: '支付宝已确认付款', unknown: '待查询', failed: '未成功' }

export function NowPay({ overview, create, refresh, open, fallback, catalog, initialSku, initialQuantity, scope }: {
  scope: string
  overview: () => Promise<Overview>
  create: (skuVersion: string, orderId?: string, batch?: Installment) => Promise<Purchase>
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
  const { language } = useSiteLanguage()
  const money = new Intl.NumberFormat(language, { style: 'currency', currency: 'CNY' })
  const [plan, setPlan] = useState<CheckoutPlan | null>(null)
  const [storageError, setStorageError] = useState(false)
  const [observations, setObservations] = useState<Record<string, string>>({})
  const [didRestore, setDidRestore] = useState(false)
  useEffect(() => {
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
    return () => window.removeEventListener('storage', changed)
  }, [scope])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Parameters<typeof label>[0] | ''>('')
  const running = useRef(false)
  const lastReturnCheck = useRef(0)
  const restoredSelection = useRef(false)
  useEffect(() => {
    let active = true
    let sequence = 0
    let lastCheck = 0
    const load = () => {
      const request = ++sequence
      lastCheck = Date.now()
      void overview().then(value => { if (active && request === sequence) {
      if (value.batch) {
        try {
          const {statuses, entries, ...cloud}=value.batch
          const saved=readPlan(scope)
          // A timed-out next installment can be present on this device before the server receives it.
          const ahead=saved && saved.skuVersion===cloud.skuVersion && saved.quantity===cloud.quantity &&
            saved.orderIds.length===cloud.orderIds.length+1 && cloud.orderIds.every((id,index)=>saved.orderIds[index]===id)
          const current=ahead ? saved : cloud
          if (JSON.stringify(saved)!==JSON.stringify(current)) {
            localStorage.setItem(planKey(scope),JSON.stringify(current))
            restoredSelection.current=false
            setPurchase(undefined)
          }
          if (statuses) setObservations(previous=>({...previous,...statuses}))
          const unresolved = cloud.orderIds.find(id => statuses?.[id] !== 'payment_observed')
          if (unresolved && entries?.[unresolved]) {
            setPurchase({id:unresolved,status:statuses?.[unresolved] ?? 'unknown',entry:entries[unresolved]})
          }
          setPlan(current)
        } catch {setStorageError(true)}
      }
      setData(value)
    } }, () => { if (active && request === sequence) setData({ enabled: false }) })
    }
    const resume = () => {
      if (document.visibilityState==='visible' && !running.current && Date.now()-lastCheck>=5000) load()
    }
    load()
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange',resume)
    return () => {
      active = false
      window.removeEventListener('focus',resume)
      document.removeEventListener('visibilitychange',resume)
    }
  }, [overview,scope])
  useEffect(()=>{
    if (!didRestore || !data || (!plan && !initialSku) || restoredSelection.current) return
    restoredSelection.current = true
    const selected = (data.catalog?.length ? data.catalog : catalog)?.find(offer=>plan ? offer.skuVersion===plan.skuVersion : offer.sku===initialSku)
    if (selected) {
      setSelected(selected)
      if (plan) setQuantity(plan.quantity)
      else if(initialQuantity && Number.isInteger(initialQuantity) && initialQuantity >= 1 && initialQuantity <= 20) setQuantity(initialQuantity)
    }
  },[catalog,data,initialSku,initialQuantity,plan,didRestore])

  const run = useCallback(async (action: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try { await action() }
    catch { setError('支付宝请求未确认。请查询原订单，或稍后重试同一档位。') }
    finally { running.current = false; setBusy(false) }
  }, [])

  const unresolvedRef = useRef<string | undefined>(undefined)
  const checkOrder = useCallback((id: string) => run(async () => {
    const observation = await refresh(id)
    if (observation.id !== id) throw new Error('Order mismatch')
    setData(previous => previous && { ...previous, balance: observation.balance,
      orders: previous.orders?.map(row => row.id === observation.id ? { ...row, status: observation.status } : row) })
    setObservations(previous => ({...previous, [id]: observation.status}))
    setPurchase(previous => previous?.id !== observation.id && observation.id !== unresolvedRef.current ? previous : ({
      id: observation.id,
      status: observation.status,
      entry: observation.entry ?? (previous?.id === observation.id ? previous.entry : null),
    }))
  }), [refresh, run])

  const pending = data?.orders?.find(order => ['waiting', 'unknown', 'prepared'].includes(order.status))
  const statusOf = (id: string) => {
    const states = [observations[id], data?.orders?.find(order => order.id === id)?.status,
      purchase?.id === id ? purchase.status : undefined]
    return states.includes('payment_observed') ? 'payment_observed' : states.find(Boolean)
  }
  const ids = plan?.orderIds ?? []
  const completed = ids.filter(id => statusOf(id) === 'payment_observed').length
  const unresolved = ids.find(id => statusOf(id) !== 'payment_observed')
  unresolvedRef.current = unresolved
  const failed = !!unresolved && statusOf(unresolved) === 'failed'
  const settled = !!plan && (completed === plan.quantity || failed)
  const pendingId = failed ? pending?.id : unresolved ?? pending?.id
  useEffect(() => {
    if (!didRestore || !data || !pendingId) return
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
  }, [pendingId, checkOrder, didRestore, Boolean(data)])

  if (!data || !didRestore) return <p role="status">{label('正在加载充值档位…')}</p>
  const offers = data.catalog?.length ? data.catalog : catalog
  if (!offers?.length) return fallback
  const paid = data.orders?.some(order => order.status === 'payment_observed') || purchase?.status === 'payment_observed'
  const entry = purchase && (!plan || purchase.id===unresolved) && (!pending || pending.offer?.skuVersion === selected?.skuVersion) && statusOf(purchase.id) !== 'payment_observed' && !failed ? purchase.entry : null
  const expiresAt = entry ? Date.parse(entry.expiresAtBeijing.replace(' ', 'T') + '+08:00') : 0

  const count = quantity !== null && Number.isInteger(quantity) && quantity >= 1 && quantity <= 20 ? quantity : 0
  const resumable = pending && pending.offer?.skuVersion === selected?.skuVersion
  const canBuySelected = Boolean(!storageError && !failed && selected && count > completed && data.enabled && data.purchaseApproved &&
    (data.repeatPurchases ? (!pending || resumable) : selected.skuVersion === data.purchaseSkuVersion && !paid && count === 1))
  return <section className="wallet-offline-view" aria-label={label('Credits 充值')}>
    {!selected && error && <p role="alert">{label(error)}</p>}
    <div className="wallet-products">
      {offers.map(offer => <button className="credit-pack" key={offer.skuVersion} disabled={busy || (Boolean(plan) && plan?.skuVersion !== offer.skuVersion)} onClick={()=>{
        setSelected(offer); setQuantity(plan?.quantity ?? 1); if (!plan) setPurchase(undefined)
      }} aria-label={label('选择 {sku}').replace('{sku}',offer.sku)}>
        <strong>{creditsLabel(offer.credits)} <small>Credits</small></strong>
        <span>{money.format(offer.amountMinor / 100)}</span>
      </button>)}
    </div>
    {selected && <Modal centered open title={label('确认充值')} footer={null} onCancel={()=>{if(!busy) {
      setSelected(undefined)
      if (settled && plan) void run(async () => { await finishPlan(scope,plan); setPlan(readPlan(scope)); setPurchase(undefined) })
    }}}>
      <div className="zv-checkout">
        <label htmlFor="zsverse-pack-quantity">{label('购买数量（份）')}</label>
        <InputNumber id="zsverse-pack-quantity" min={1} max={20} precision={0} value={quantity} disabled={Boolean(plan)}
          onChange={setQuantity}/>
        <dl><div><dt>{label('应付金额')}</dt><dd>{count ? money.format(selected.amountMinor * count / 100) : '—'}</dd></div>
          <div><dt>{label('充值额度')}</dt><dd>{count ? `${creditsLabel(selected.credits * count)} Credits` : '—'}</dd></div></dl>
        {!count && <p role="status">{label('请输入 1–20 之间的整数。')}</p>}
        {count>1 && <p>{label('每份单独在支付宝付款。已确认 {paid}/{total} 份。').replace('{paid}',String(completed)).replace('{total}',String(count))}</p>}
      {!entry && (canBuySelected
        ? <Button type="primary" loading={busy} onClick={() => {
          void run(async () => {
            let id: string | undefined
            let part: Installment | undefined
            if (data.repeatPurchases) {
              const index = unresolved ? ids.indexOf(unresolved) : ids.length
              const reserved = await reservePart(scope,plan,selected.skuVersion,count,index,resumable ? pending.id : undefined)
              setPlan(reserved)
              id = reserved.orderIds[index]
              if (data.batch !== undefined) part = {id:reserved.orderIds[0]!,number:index+1,quantity:count}
            }
            const order = part ? await create(selected.skuVersion,id,part) : id ? await create(selected.skuVersion,id) : await create(selected.skuVersion)
            if (id && order.id !== id) throw new Error('Order mismatch')
            setPurchase(order)
            setData(await overview())
          })
        }}>{unresolved || resumable || (!data.repeatPurchases && data.orders?.length) ? label('恢复原支付宝付款入口') : count > 1 ? label('创建第 {n} 份付款入口').replace('{n}',String(completed+1)) : label('确认创建支付宝付款入口')}</Button>
        : <p role="status">{storageError ? label('无法读取待确认订单，请检查浏览器存储。') : failed ? label('此订单未成功。关闭后可重新选择套餐。') : (settled || (!data.repeatPurchases && purchase?.status === 'payment_observed')) ? label('全部订单已确认付款。') : pending && data.repeatPurchases ? label('请先确认原有订单的支付结果。') : label('当前购买未开放。')}</p>)}
      {error && <p role="alert">{label(error)}</p>}
      {data.batch === undefined && plan && !unresolved && !settled && <Button disabled={busy} onClick={()=>void run(async () => {
        await finishPlan(scope,plan)
        setPlan(readPlan(scope)); setSelected(undefined); setPurchase(undefined)
      })}>{label('结束剩余购买')}</Button>}
      {entry && <div className="zv-checkout-link">
      {expiresAt > Date.now() ? <>
        {open && <button disabled={busy} onClick={() => void run(() => open(entry.qr))}>{label('在系统浏览器打开支付宝')}</button>}
        {!open && <a href={entry.qr} target="_blank" rel="noopener noreferrer">{label('打开支付宝购买页')}</a>}
        <p>{label('入口有效期至 {time}（北京时间）。').replace('{time}',entry.expiresAtBeijing)}</p>
      </> : <p role="status">{label('支付宝付款入口已过期，请查询原订单。')}</p>}
        <Button disabled={busy} onClick={()=>void checkOrder(purchase!.id)}>{label('查询付款结果')}</Button>
      </div>}
      </div>
    </Modal>}
    <h4>{label('充值记录')}</h4>
    {data.orders?.length ? <ul>{data.orders.map(order => <li key={order.id}>
      {order.offer ? creditsLabel(order.offer.credits) : '—'} Credits · {label(orderStates[order.status] ?? '待查询')}{' '}
      <button disabled={busy} onClick={() => void checkOrder(order.id)}>{label('查询此订单并刷新余额')}</button>
    </li>)}</ul> : <p>{label('暂无充值记录。')}</p>}
  </section>
}
