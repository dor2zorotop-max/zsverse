import {label as uiLabel} from './siteLocale'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Input, Modal, Select, Tag } from 'antd'
import { consumedCredits, availableCredits, dateLabel, operationLabel, statusLabel, type Draw, type Order, type Task } from '../features/billing/wallet'
import { accountApi, http, post } from './api'
import { NowPay, type Installment, approvedCreditsCatalog } from '../features/billing/NowPay'
import { creditsLabel } from '../features/billing/Presentation'
import { CreditsWheel } from '../features/billing/CreditsWheel'
import { wheelTarget } from '../features/billing/wheelGeometry'
import { confirmPendingRequest, pendingRequestKey } from '../features/billing/pendingRequest'
import { EmptyData, LoadState, Panel, RefreshButton, useData, useOperation } from './shared'

type RecordPage = {entries: Task[]; total: number}
const money = new Intl.NumberFormat('zh-CN',{style:'currency',currency:'CNY'})
const nowPayOverview = <T,>() => http<T>('/v1/payments/nowpay')
const nowPayCreate = <T,>(skuVersion: string, orderId?: string, batch?: Installment) => post<T>('/v1/payments/nowpay', { skuVersion, orderId, batch })
const nowPayRefresh = <T,>(id: string) => post<T>(`/v1/payments/nowpay/${encodeURIComponent(id)}/refresh`, {})

function Metric({title, value, credits = false}: {title:string; value:number | null; credits?:boolean}) {
  return <div className="zv-metric"><span>{title}</span><strong>{value === null ? uiLabel('待刷新') : credits ? creditsLabel(value) : value.toLocaleString('zh-CN')}</strong></div>
}

function Records({inspect}: {inspect: (id:string)=>void}) {
  const [filter, setFilter] = useState({from:'',to:'',q:'',kind:''})
  const [query, setQuery] = useState({...filter,offset:0})
  const load = useCallback(()=> {
    const p = new URLSearchParams({section:'tasks',from:query.from,to:query.to,q:query.q,kind:query.kind,offset:String(query.offset)})
    return http<RecordPage>(`/v1/records?${p}`)
  },[query])
  const data = useData(load)
  return <div className="wallet">
    <form className="zv-fields" onSubmit={event=>{event.preventDefault();setQuery({...filter,offset:0})}}>
      <label>{uiLabel("开始日期")}<Input type="date" value={filter.from} onChange={e=>setFilter({...filter,from:e.target.value})}/></label>
      <label>{uiLabel("结束日期")}<Input type="date" min={filter.from} value={filter.to} onChange={e=>setFilter({...filter,to:e.target.value})}/></label>
      <label>{uiLabel("业务类型")}<Select value={filter.kind} options={['','copywriting','text_chat','image_generation','image_edit','vision'].map(value=>({value,label:value?operationLabel(value):uiLabel("全部")}))} onChange={value=>setFilter({...filter,kind:value})}/></label>
      <label>{uiLabel("任务或订单号")}<Input value={filter.q} maxLength={128} onChange={e=>setFilter({...filter,q:e.target.value})}/></label>
      <div className="zv-align-end"><Button htmlType="submit" type="primary" loading={data.busy}>{uiLabel("查询")}</Button></div>
    </form>
    <LoadState busy={data.busy} error={data.error}>{data.value && !data.busy && <>
      {data.value.entries.length ? <div className="platform-table"><table className="zv-table">
        <thead><tr><th scope="col">{uiLabel("时间")}</th><th scope="col">{uiLabel("功能")}</th><th scope="col">{uiLabel("状态")}</th><th scope="col">{uiLabel("消耗 Credits")}</th><th scope="col">{uiLabel("详情")}</th></tr></thead>
        <tbody>{data.value.entries.map(task=><tr key={task.id}>
          <td>{dateLabel(task.createdAt)}</td><td>{operationLabel(task.operation)}</td>
          <td><Tag>{task.status==='succeeded'||task.status==='settled'?uiLabel("已完成"):statusLabel(task.status)}</Tag></td>
          <td>{creditsLabel(task.settled)}</td><td><Button type="link" onClick={()=>inspect(task.id)}>{uiLabel("查看")}</Button></td>
        </tr>)}</tbody>
      </table></div> : <EmptyData text={uiLabel("暂无使用记录")}/>}
      <div className="zv-toolbar">
        <Button disabled={!query.offset} onClick={()=>setQuery({...query,offset:query.offset-20})}>{uiLabel("上一页")}</Button>
        <span>{uiLabel('第 {page} 页').replace('{page}', String(query.offset/20+1))}</span>
        <Button disabled={query.offset+20>=data.value.total} onClick={()=>setQuery({...query,offset:query.offset+20})}>{uiLabel("下一页")}</Button>
      </div>
    </>}</LoadState>
  </div>
}

function Orders() {
  const [offset,setOffset] = useState(0)
  const [selected,setSelected] = useState<Order>()
  const operation = useOperation()
  const load = useCallback(()=>http<{entries:Order[]}>(`/v1/orders?offset=${offset}`),[offset])
  const data = useData(load)
  return <div className="zv-stack">
    {operation.feedback}
    <LoadState busy={data.busy} error={data.error}>{data.value &&
      (data.value.entries.length ? <div className="platform-table"><table className="zv-table">
        <thead><tr><th scope="col">{uiLabel("订单")}</th><th scope="col">{uiLabel("创建时间")}</th><th scope="col">{uiLabel("金额")}</th><th scope="col">{uiLabel("状态")}</th><th scope="col">{uiLabel("详情")}</th></tr></thead>
        <tbody>{data.value.entries.map(order=><tr key={order.id}>
          <td>{order.productName || order.skuVersion}<small>{order.id}</small></td><td>{dateLabel(order.createdAt)}</td>
          <td>{order.currency==='CNY'?money.format(order.amountMinor/100):`${order.amountMinor} ${order.currency}`}</td>
          <td><Tag>{order.status==='paid'?uiLabel("服务端已入账"):statusLabel(order.status)}</Tag></td>
          <td><Button disabled={operation.busy} onClick={()=>void operation.run(async()=>setSelected(await http<Order>(`/v1/orders/${order.id}`)))}>{uiLabel("查询状态")}</Button></td>
        </tr>)}</tbody>
      </table></div> : <EmptyData text={uiLabel("暂无订单")}/>)}
    </LoadState>
    <div className="zv-toolbar">
      <Button disabled={!offset||data.busy} onClick={()=>setOffset(offset-20)}>{uiLabel("上一页")}</Button>
      <RefreshButton busy={data.busy} onClick={()=>void data.reload()}/>
      <Button disabled={data.busy||(data.value?.entries.length??0)<20} onClick={()=>setOffset(offset+20)}>{uiLabel("下一页")}</Button>
    </div>
    {selected && <dl className="zv-detail">
      <dt>{uiLabel("订单编号")}</dt><dd>{selected.id}</dd>
      <dt>{uiLabel("商品版本")}</dt><dd>{selected.skuVersion}</dd>
      <dt>{uiLabel("订单额度")}</dt><dd>{selected.credits.toLocaleString('zh-CN')} Credits{selected.bonusCredits>0 && ` + ${selected.bonusCredits} 赠送`}</dd>
      <dt>{uiLabel("支付状态")}</dt><dd>{selected.status==='paid'?uiLabel("服务端已入账"):statusLabel(selected.status)}</dd>
      <dt>{uiLabel("额度状态")}</dt><dd>{selected.grantStatus?statusLabel(selected.grantStatus):uiLabel("等待确认")}</dd>
      <dt>{uiLabel("支付时间")}</dt><dd>{dateLabel(selected.paidAt)}</dd><dt>{uiLabel("支付期限")}</dt><dd>{dateLabel(selected.expiresAt)}</dd>
    </dl>}
  </div>
}

type WebWallet = Awaited<ReturnType<typeof accountApi.wallet>>

function WalletLottery({wallet, refresh}: {wallet:WebWallet; refresh:()=>Promise<void>}) {
  const operation = useOperation()
  const [draw, setDraw] = useState<Draw>()
  const [rotation, setRotation] = useState(0)
  const [spinning, setSpinning] = useState(false)
  const active = useRef(false)
  useEffect(()=>{
    if(!spinning)return
    const timer=window.setTimeout(()=>setSpinning(false),2100)
    return ()=>window.clearTimeout(timer)
  },[spinning])
  const drawOnce = () => {
    if(active.current || spinning)return
    active.current=true
    void operation.run(async()=>{
      const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(wallet.userId))
      const scope=Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('')
      const key=pendingRequestKey(scope,'draw')
      const result=await post<Draw>('/v1/lottery/draw',{idempotencyKey:key})
      confirmPendingRequest(scope,'draw')
      setDraw(result)
      const prizes=wallet.lottery.prizes ?? []
      if (prizes.some(prize=>prize.code===result.prizeCode)) {
        setRotation(wheelTarget(prizes,result.prizeCode!,rotation))
        setSpinning(!window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      }
      await refresh()
    }).finally(()=>{active.current=false})
  }
  return <>{operation.feedback}<CreditsWheel lottery={wallet.lottery} history={wallet.lotteryHistory.entries} draw={draw} rotation={rotation}
    busy={operation.busy} spinning={spinning} onStop={()=>setSpinning(false)} onDraw={wallet.commerceSandbox ? drawOnce : undefined}/></>
}

export function Billing({page}: {page:'wallet'|'recharge'|'orders'|'usage'|'lottery'}) {
  const data = useData(accountApi.wallet)
  const operation = useOperation()
  const [detail, setDetail] = useState<Task>()
  const wallet = data.value
  return <div className="zv-stack">
    {operation.feedback}
    {page!=='usage' && <Panel title={{wallet:uiLabel("Credits 账户"),recharge:uiLabel("Credits 充值"),orders:uiLabel("订单中心"),lottery:uiLabel("抽奖活动")}[page]} actions={<RefreshButton busy={data.busy} onClick={()=>void data.reload()}/>}>
      <LoadState busy={data.busy} error={data.error}>
        {page==='orders' && <p className="zv-muted">{uiLabel("智枢万象 ZSVerse")}</p>}
        {wallet?.hostedCredits && page==='wallet' && <div className="zv-stack">
          <div className="zv-metrics">
            <Metric credits title={uiLabel("可用 Credits")} value={availableCredits(wallet)}/>
            <Metric credits title={uiLabel("已消费 Credits")} value={consumedCredits(wallet)}/><Metric credits title={uiLabel("累计充值到账")} value={wallet.hostedCredits.recharged}/>
          </div>
        </div>}
        {wallet && page==='wallet' && (wallet.welcomeCredits ?? 0) > 0 &&
          <p>{uiLabel("赠送额度")} {creditsLabel(wallet.welcomeCredits!)} Credits</p>}
        {wallet?.hostedCredits?.available===null && page==='wallet' &&
          <p role="status">{uiLabel("支付宝付费额度待刷新")}</p>}
        {wallet && !wallet.hostedCredits && page==='wallet' && <div className="zv-metrics">
          <Metric credits title={uiLabel("可用 Credits")} value={wallet.credits.available}/>
          <Metric credits title={uiLabel("累计消耗")} value={wallet.credits.consumed}/>
          <Metric credits title={uiLabel("累计充值到账")} value={wallet.credits.recharged ?? null}/>
        </div>}
        {wallet && page==='wallet' && <a href="#recharge">{uiLabel("查看充值档位")}</a>}
        {wallet && page==='recharge' && <NowPay scope={wallet.userId} key={wallet.userId} overview={nowPayOverview} create={nowPayCreate} refresh={nowPayRefresh} catalog={approvedCreditsCatalog(wallet.catalog)} initialQuantity={Number(new URLSearchParams(location.search).get('quantity'))} initialSku={new URLSearchParams(location.search).get('pack') ?? undefined} fallback={<EmptyData text={uiLabel("暂无充值档位")}/>}/>}
        {wallet && page==='lottery' && <WalletLottery wallet={wallet} refresh={data.reload}/>}
        {page==='orders' && <Orders/>}
      </LoadState>
    </Panel>}
    {page==='orders' && <Panel title={uiLabel("充值订单")}>
      <a href="#recharge">{uiLabel("查看充值记录")}</a>
    </Panel>}
    {(page==='wallet'||page==='usage') && <Panel title={uiLabel("使用记录")}>
      <Records inspect={id=>void operation.run(async()=>setDetail(await http<Task>(`/v1/tasks/${id}`)))}/>
      <Modal centered title={uiLabel("使用详情")} open={!!detail} onCancel={()=>setDetail(undefined)} footer={null}>
        {detail &&
        <dl className="zv-detail">
          <dt>{uiLabel("任务编号")}</dt><dd>{detail.id}</dd><dt>{uiLabel("状态")}</dt><dd>{statusLabel(detail.status)}</dd>
          <dt>{uiLabel("模型")}</dt><dd>{detail.result?.model ?? '未返回'}</dd><dt>{uiLabel("输入 Tokens")}</dt><dd>{detail.result?.usage?.input_tokens ?? detail.result?.usage?.prompt_tokens ?? '未返回'}</dd>
          <dt>{uiLabel("输出 Tokens")}</dt><dd>{detail.result?.usage?.output_tokens ?? detail.result?.usage?.completion_tokens ?? '未返回'}</dd>
          <dt>{uiLabel("已用额度")}</dt><dd>{creditsLabel(detail.settled)} Credits</dd>
        </dl>}
      </Modal>
    </Panel>}
  </div>
}
