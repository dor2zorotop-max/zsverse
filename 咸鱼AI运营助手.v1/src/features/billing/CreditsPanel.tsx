import { ActionButton, GlassTabs } from '../../components/GlassControls'
import { Settlement } from './TaskAmounts'
import {label as uiLabel, useSiteLanguage} from '../../web/siteLocale'
import { RefreshCw } from 'lucide-react'
import { OperationsPanel } from './OperationsPanel'
import { MetricCard, creditsLabel, productLabel } from './Presentation'
import { RecordExplorer } from './RecordExplorer'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { consumedCredits, availableCredits, checkedSnapshot, dateLabel, extractZsCard, operationLabel, statusLabel, walletRequest, type Snapshot, type Entry, type Order, type Task, type Draw, type Product, type ZsCardInfo } from './wallet'
import { ZsMemberCard } from '../../components/ZsMemberCard'
import './wallet.css'
import { RechargeView, OrdersView, LedgerView, TaskRecords } from './CommercialViews'
import { wheelTarget } from './wheelGeometry'
import { CreditsWheel } from './CreditsWheel'
import { useTranslation } from 'react-i18next'
import { pendingRequestKey, confirmPendingRequest } from './pendingRequest'
import { NowPay, type Installment, approvedCreditsCatalog } from './NowPay'
import { drawResult } from './billingEvents'
import { BillingView, type BillingApi } from '../../web/Billing'
import { openUrl } from '@tauri-apps/plugin-opener'

const nowPayOverview = <T,>() => walletRequest<T>({ action: 'now_pay_overview' })
const nowPayCreate = <T,>(skuVersion: string, orderId?: string, batch?: Installment) => walletRequest<T>({ action: 'now_pay_create', sku_version: skuVersion, order_id: orderId, batch })
const nowPayRefresh = <T,>(id: string) => walletRequest<T>({ action: 'now_pay_refresh', id })
const nowPayOpen = (url: string) => invoke<void>('billing_open_nowpay', { url })

const walletTabs = ['钱包', '充值与订阅', '订阅记录', '订单', '抽奖活动', 'AI 使用记录', '消费记录', 'Credits 流水']
const diagnosticsEnabled = () => import.meta.env.DEV

const cloudPages = {
 '钱包': 'wallet',
 '充值与订阅': 'recharge',
 '订单': 'orders',
 '消费记录': 'usage',
 '抽奖活动': 'lottery',
} as const

function desktopBilling(recharge: () => void): BillingApi {
 return {
  records: query => walletRequest({ action: 'records', section: 'tasks', ...query }),
  orders: offset => walletRequest({ action: 'orders', offset }),
  order: id => walletRequest({ action: 'order_status', id }),
  cancelOrder: id => walletRequest({ action: 'cancel_order', id }),
  task: id => walletRequest({ action: 'task_status', id }),
  draw: key => walletRequest({ action: 'draw', key }),
  testRecharge: (sku, key) => walletRequest({ action: 'test_recharge', sku_version: sku, key }),
  nowPayOverview, nowPayCreate, nowPayRefresh,
  nowPayCancel: id => walletRequest({ action: 'now_pay_cancel', id }),
  openPayment: nowPayOpen,
  guide: () => openUrl('https://zhishuverse.cn/docs/?chapter=credits'),
  recharge,
 }
}

function OfflineCommercialCenter({ state, testMode, tab, setTab, children }: { state: 'unconfigured' | 'error' | 'connected'; testMode: boolean; tab: string; setTab: (value: string) => void; children?: ReactNode }) {
 const unavailable = state === 'error' ? '计费服务状态不可用，暂不能查询账户数据。' : '计费服务尚未配置。'
 return <div className="wallet-offline-center">
  <div className="wallet-offline-banner" role={state === 'error' ? 'alert' : 'status'}><div><strong>{unavailable}</strong><p>{uiLabel("尚未接入账户服务")}</p><p>{testMode ? '连接隔离测试后端后，页面会显示服务端确认的余额、订单和任务记录。' : '账户服务开放后，可在这里查看余额、订阅和使用记录。当前购买功能暂未开放。'}</p></div><span className="wallet-pill">{testMode ? '测试模式' : uiLabel("未连接")}</span></div>
  <nav className="wallet-tabs" aria-label="钱包功能">{(testMode && diagnosticsEnabled() ? [...walletTabs, 'AI 测试任务'] : walletTabs).map(item => <ActionButton key={item} aria-pressed={tab === item} onClick={() => setTab(item)}>{item}</ActionButton>)}</nav>
  {tab === '钱包' && <div className="wallet-offline-view"><div className="wallet-summary">{['可用 Credits', '冻结 Credits', '累计消耗', '即将到期'].map(label => <div key={label}><small>{label}</small><strong>—</strong><span>{uiLabel("暂不可查询")}</span></div>)}</div><div className="wallet-empty-grid"><article><h3>当前订阅</h3><p>尚未连接账户服务，订阅状态不可查询。</p></article><article><h3>{uiLabel("最近充值订单")}</h3><p>连接后显示订单号、支付状态和 Credits 发放状态。</p></article><article><h3>{uiLabel("AI 使用摘要")}</h3><p>连接后显示任务状态和实际结算 Credits。</p></article></div><div className="wallet-quick-actions"><ActionButton disabled>{uiLabel("充值暂未开放")}</ActionButton><ActionButton disabled>{uiLabel("兑换码暂未开放")}</ActionButton><ActionButton disabled>{uiLabel("续费暂未开放")}</ActionButton><ActionButton onClick={() => setTab('充值与订阅')}>查看充值与订阅</ActionButton><ActionButton onClick={() => setTab('AI 使用记录')}>查看 AI 使用记录</ActionButton><ActionButton onClick={() => setTab('Credits 流水')}>查看 Credits 流水</ActionButton></div></div>}
  {tab === '充值与订阅' && <div className="wallet-offline-view"><div className="wallet-section-title"><div><h3>账户充值与会员订阅</h3><p>套餐由服务端定价配置提供，当前尚未连接。</p></div><span className="wallet-pill">暂未开通</span></div><div className="wallet-products"><article><h3>{uiLabel("套餐尚未加载")}</h3><strong>—</strong><p className="wallet-muted">套餐开放后显示价格、到账额度和有效期。</p><ActionButton disabled>{uiLabel("充值暂未开放")}</ActionButton></article><article><h3>订阅尚未加载</h3><strong>—</strong><p className="wallet-muted">订阅权益和有效期需服务端确认。</p><ActionButton disabled>{uiLabel("续费暂未开放")}</ActionButton></article></div><p className="wallet-callout">购买暂未开放，当前不会创建订单或扣款。</p></div>}
  {tab === '订阅记录' && <div className="wallet-offline-view"><div className="wallet-section-title"><div><h3>订阅记录</h3><p>没有可查询的订阅记录。</p></div><span className="wallet-pill">空状态</span></div><div className="wallet-empty-state"><strong>暂无订阅记录</strong><p>连接账户服务后显示套餐、周期、有效期和订单关联信息。</p></div></div>}
  {tab === '订单' && <div className="wallet-offline-view"><div className="wallet-section-title"><div><h3>{uiLabel("充值订单")}</h3><p>没有可查询的订单。</p></div><span className="wallet-pill">空状态</span></div><div className="wallet-empty-state"><strong>{uiLabel("暂无订单")}</strong><p>连接账户后，可查看订单进度与到账情况。</p></div></div>}
  {tab === '抽奖活动' && <div className="wallet-offline-view"><div className="wallet-section-title"><div><h3>充值抽奖</h3><p>活动资格、奖品和结果均由服务端确定。</p></div><span className="wallet-pill">{uiLabel("未连接")}</span></div><div className="wallet-callout"><strong>活动尚未加载</strong><p>连接账户后，可查看活动规则、参与资格和奖品。</p></div><ActionButton disabled>{uiLabel("抽奖暂不可用")}</ActionButton><div className="wallet-empty-state"><strong>{uiLabel("暂无活动数据")}</strong><p>活动开放后显示中奖概率、参与次数和奖励记录。</p></div></div>}
  {tab === 'AI 使用记录' && <div className="wallet-offline-view"><div className="wallet-section-title"><div><h3>{uiLabel("AI 使用记录")}</h3><p>{uiLabel("查看任务进度、结果和 Credits 结算。")}</p></div><span className="wallet-pill">空状态</span></div><div className="wallet-empty-state"><strong>{uiLabel("暂无 AI 使用记录")}</strong><p>连接后显示任务时间、业务类型、状态和关联编号。</p></div></div>}
  {(tab === '消费记录' || tab === 'Credits 流水') && <div className="wallet-offline-view"><div className="wallet-section-title"><div><h3>{tab}</h3><p>账本记录由服务端追加保存，当前无法查询。</p></div><span className="wallet-pill">空状态</span></div><div className="wallet-empty-state"><strong>{uiLabel("暂无可查询记录")}</strong><p>连接账户后，可查询每一笔额度变化。</p></div></div>}
  {testMode && diagnosticsEnabled() && tab === 'AI 测试任务' && <div className="wallet-offline-view"><div className="wallet-section-title"><div><h3>AI 测试任务</h3><p>Mock Provider 只在隔离测试后端可用时启用。</p></div><span className="wallet-pill">{uiLabel("受保护")}</span></div><div className="wallet-empty-state"><strong>测试任务服务未连接</strong><p>不会在客户端本地伪造任务完成、扣费或退款状态。</p><ActionButton disabled>创建 Mock AI 任务</ActionButton></div></div>}
  {children}
 </div>
}

export function CreditsPanel() {
 const { copy } = useSiteLanguage()
 const { t } = useTranslation('studio')
 const tx = (copy: string) => t(copy, { defaultValue: copy, keySeparator: false, nsSeparator: false })
 useEffect(()=>{const open=(event:Event)=>{const tab=(event as CustomEvent<string>).detail||sessionStorage.getItem('wallet-open-tab');if(tab&&walletTabs.includes(tab))setTab(tab);sessionStorage.removeItem('wallet-open-tab')};open(new Event('wallet-open-tab'));window.addEventListener('wallet-open-tab',open);return()=>window.removeEventListener('wallet-open-tab',open)},[])
 const [state, setState] = useState<'loading' | 'unconfigured' | 'error' | 'connected'>('loading')
 const [testMode, setTestMode] = useState(false)
 const [cloudConfigured, setCloudConfigured] = useState(false)
 const [data, setData] = useState<Snapshot | null>(null)
 const [profileInfo, setProfileInfo] = useState<{ displayName: string; email: string; zsCard?: ZsCardInfo | null }>({ displayName: '', email: '' })
 useEffect(() => {
  const onProfile = (event: Event) => {
   const detail = (event as CustomEvent<{ displayName?: string; email?: string; zsCard?: ZsCardInfo | null }>).detail
   if (detail) setProfileInfo({ displayName: detail.displayName || '', email: detail.email || '', zsCard: detail.zsCard ?? null })
  }
  window.addEventListener('zs-profile-synced', onProfile)
  return () => window.removeEventListener('zs-profile-synced', onProfile)
 }, [])
 const [tab, setTab] = useState('钱包')
 const cloudApi = useMemo(() => desktopBilling(() => setTab('充值与订阅')), [])
 const [email, setEmail] = useState('')
 const [password, setPassword] = useState('')
 const [baseUrl, setBaseUrl] = useState('http://127.0.0.1:8787')
 const [register, setRegister] = useState(false)
 const [busy, setBusy] = useState(false)
 const [error, setError] = useState('')
 const [notice, setNotice] = useState('')
 const [offset, setOffset] = useState(0)
 const [entries, setEntries] = useState<Entry[]>([])
 const [orders, setOrders] = useState<Order[]>([])
 const [orderOffset, setOrderOffset] = useState(0)
 const [selected, setSelected] = useState<Task | null>(null)
 const [rotation, setRotation] = useState(0)
 const [spinning, setSpinning] = useState(false)
 const spinningRef = useRef(false)
 const setSpinState = (next: boolean) => { spinningRef.current = next; setSpinning(next) }
 useEffect(() => { if (!spinning) return; const timer = window.setTimeout(() => setSpinState(false), 2300); return () => window.clearTimeout(timer) }, [spinning])
 const [draw, setDraw] = useState<Draw | null>(null)
 const [walletSyncPending, setWalletSyncPending] = useState(false)
 const [operation, setOperation] = useState('image_generation')
 const [outcome, setOutcome] = useState('success')
 const [prompt,setPrompt]=useState('')
 const running = useRef(false)
 const mounted = useRef(true)
 const lastScopeRef = useRef('')
 const lastServerKeyRef = useRef('')
 const pendingDrawKeyRef = useRef('')
 const restoredRotation = (s: Snapshot) => {
  const latest = s.lotteryHistory.entries[0]
  const code = latest?.prizeCode
  const prizes = s.lottery.prizes || []
  return code && prizes.some(p => p.code === code) ? wheelTarget(prizes, code, 0) : 0
 }
 const snapshotLotteryKey = (s: Snapshot, latestOverride?: Pick<Draw, 'id' | 'prizeCode'> | null) => {
  const latest = latestOverride ?? s.lotteryHistory.entries[0]
  const prizesSig = (s.lottery.prizes || []).map(p => `${p.code}:${p.weight}`).join(',')
  return `${s.requestScope}|${latest?.id ?? ''}|${latest?.prizeCode ?? ''}|${prizesSig}`
 }
 const resetWheelState = () => {
  lastScopeRef.current = ''
  lastServerKeyRef.current = ''
  pendingDrawKeyRef.current = ''
  setDraw(null)
  setWalletSyncPending(false)
  setSpinState(false)
  setRotation(0)
 }
 const apply = (s: Snapshot) => {
  const serverKey = snapshotLotteryKey(s)
  if (!data || lastScopeRef.current !== s.requestScope) {
   lastScopeRef.current = s.requestScope
   lastServerKeyRef.current = serverKey
   pendingDrawKeyRef.current = ''
   setDraw(null)
   setSpinState(false)
   setRotation(restoredRotation(s))
  } else if (serverKey !== lastServerKeyRef.current) {
   if (pendingDrawKeyRef.current && serverKey === pendingDrawKeyRef.current) {
    lastServerKeyRef.current = serverKey
    pendingDrawKeyRef.current = ''
   } else if (!spinningRef.current) {
    lastServerKeyRef.current = serverKey
    pendingDrawKeyRef.current = ''
    setDraw(null)
    setRotation(restoredRotation(s))
   }
  }
  setWalletSyncPending(false)
  setData(s); setEntries(s.ledger.entries); setOrders(s.orders.entries); setOffset(0); setOrderOffset(0); setState('connected')
 }
 useEffect(() => {
  if (!data || spinning) return
  const serverKey = snapshotLotteryKey(data)
  if (lastScopeRef.current === data.requestScope && serverKey !== lastServerKeyRef.current) {
   if (pendingDrawKeyRef.current && serverKey === pendingDrawKeyRef.current) {
    lastServerKeyRef.current = serverKey
    pendingDrawKeyRef.current = ''
   } else {
    lastServerKeyRef.current = serverKey
    pendingDrawKeyRef.current = ''
    setDraw(null)
    setRotation(restoredRotation(data))
   }
  }
 }, [data, spinning])
 const revision = useRef(0)
 const refresh = async () => {
  const current = ++revision.current
  const s = checkedSnapshot(await invoke('billing_snapshot'))
  if (mounted.current && current === revision.current) apply(s)
 }
 useEffect(()=>{
  if (!data || data.testMode) return
  const confirmed = () => {
   void refresh().catch(()=>{if (mounted.current) setError(uiLabel('额度待刷新'))})
  }
  window.addEventListener('zs-wallet-changed',confirmed)
  return ()=>window.removeEventListener('zs-wallet-changed',confirmed)
 },[data, tab])
 useEffect(() => {
  mounted.current = true; let active = true
  void invoke<{ status: string; balance: unknown; paymentsEnabled: boolean; testMode?: boolean; cloudConfigured?: boolean }>('billing_status').then(async s => {
   if (!active) return
   setTestMode(s.testMode === true)
   setCloudConfigured(s.cloudConfigured === true)
   if ((s.status === 'connected_test' && s.testMode === true) || (s.status === 'connected_cloud' && s.testMode === false)) { const snapshot = checkedSnapshot(await invoke('billing_snapshot')); if (active) apply(snapshot) }
   else if (s.status === 'not_configured' && s.balance === null && s.paymentsEnabled === false) setState('unconfigured')
   else setState('error')
  }).catch(() => { if (active) setState('error') })
  return () => { active = false; mounted.current = false }
 }, [])
 const run = async (action: () => Promise<void>) => {
  if (running.current) return
  running.current = true; setBusy(true); setError(''); setNotice('')
  try { await action() } catch (e) {
   if (mounted.current) { const v = e as { detail?: string; message?: string; httpStatus?: number; http_status?: number }; const status=v?.httpStatus??v?.http_status; setError(v?.detail || v?.message || '计费请求失败，结果未确认，请查询原记录。'); if(status === 402) { await refresh(); setNotice('额度不足，本次未创建任务或扣费。请充值后主动重新提交。') } if (status === 401) { setData(null); setState('unconfigured'); setSelected(null); resetWheelState(); window.dispatchEvent(new Event('billing-identity-changed')) } }
  } finally { running.current = false; if (mounted.current) setBusy(false); window.dispatchEvent(new Event('billing-task-changed')) }
 }
 const queryOrder = async (id: string) => {
  const next = await walletRequest<Order>({ action: 'order_status', id })
  if (next.id !== id) throw new Error('订单状态未能确认，请刷新订单列表。')
  if (mounted.current) setOrders(previous => previous.map(order => order.id === id ? next : order))
 }
 const key = (name: string) => pendingRequestKey(data?.requestScope || '', name)
 const confirmed = (name: string) => confirmPendingRequest(data?.requestScope || '', name)
 const connect = () => run(async () => {
  setData(null); setSelected(null); resetWheelState()
  try { await invoke(cloudConfigured ? 'billing_connect_cloud' : 'billing_connect_test', cloudConfigured ? { email, password, register } : { baseUrl, email, password, register }); setPassword(''); if(cloudConfigured)setTestMode(false); await refresh() } finally { window.dispatchEvent(new Event('billing-task-changed')); window.dispatchEvent(new Event('billing-identity-changed')) }
 })
 const disconnect = () => run(async () => { setData(null); setSelected(null); resetWheelState(); setState('unconfigured'); try { await invoke('billing_disconnect') } finally { window.dispatchEvent(new Event('billing-task-changed')); window.dispatchEvent(new Event('billing-identity-changed')) } })
 const createOrder = (p: Product, method: string) => run(async () => {
  const order = await walletRequest<Order>({ action: 'order', sku: p.skuVersion, key: key(`${p.skuVersion}-${method}`), method })
  confirmed(`${p.skuVersion}-${method}`); await refresh(); setTab('订单'); setNotice(`已创建测试订单 ${order.id}，尚未支付。`)
 })
 const pay = (order: Order) => run(async () => { const next = await walletRequest<Order>({ action: 'pay', id: order.id }); await refresh(); setNotice(statusLabel(next.status)) })
 const drawOnce = () => run(async () => {
  if (walletSyncPending) return
  const result = await walletRequest<Draw>({ action: 'draw', key: key('draw') })
  if (!mounted.current || !data) return
  confirmed('draw')
  drawResult(data.requestScope, result)
  const prizes = data.lottery.prizes || []
  const code = result.prizeCode || prizes.find(p => p.name === result.prizeName)?.code
  pendingDrawKeyRef.current = snapshotLotteryKey(data, { id: result.id, prizeCode: code })
  if (code && prizes.some(prize=>prize.code===code)) {
   setRotation(prev => wheelTarget(prizes, code, prev))
   setSpinState(!window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  }
  setDraw(result)
  try {
   await refresh()
   if (mounted.current) setWalletSyncPending(false)
  } catch {
   if (mounted.current) setWalletSyncPending(true)
  }
 })
 const startTask = () => run(async () => {
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(prompt)))).map(b=>b.toString(16).padStart(2,'0')).join('')
  const name = `task-${operation}-${outcome}-${digest}`
  const task = await walletRequest<Task>({ action: 'task', operation, outcome, ...(prompt?{prompt}:{}), key: key(name) }); confirmed(name); setSelected(task); await refresh()
 })
 const pageLedger = (next: number) => run(async () => { const value = await walletRequest<{ entries: Entry[] }>({ action: 'ledger', offset: next }); setEntries(value.entries); setOffset(next) })
 const pageOrders = (next: number) => run(async () => { const value = await walletRequest<{ entries: Order[] }>({ action: 'orders', offset: next }); setOrders(value.entries); setOrderOffset(next) })
 const inspectTask = (id: string) => run(async () => { setSelected(await walletRequest<Task>({ action: 'task_status', id })); await refresh() })
 useEffect(()=>{
  if(!selected || !['reserved','submitted','cancel_requested'].includes(selected.status)) return
  let active=true, attempts=0, timer:number
  const poll=async()=>{try{const next=await walletRequest<Task>({action:'task_status',id:selected.id}); if(!active)return; setSelected(next); if(!['reserved','submitted','cancel_requested'].includes(next.status)){await refresh();return} }catch{if(active)setError('任务状态暂不可用，请手动刷新原任务，不要重复提交。');return} if(active&&++attempts<30)timer=window.setTimeout(()=>void poll(),1000)}
  timer=window.setTimeout(()=>void poll(),1000);return()=>{active=false;window.clearTimeout(timer)}
 // Refresh only the selected immutable task ID; changes cancel the previous poll.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[selected?.id,selected?.status,data?.requestScope])
 const sandboxCommerce=!!(data?.testMode||data?.commerceSandbox)
 if (data?.status === 'connected_cloud' && !sandboxCommerce && tab !== '运营管理') {
  const page = cloudPages[tab as keyof typeof cloudPages] ?? 'usage'
  const profile = profileInfo.email === data.email ? profileInfo : undefined
  return <section className="desktop-credits zv-stack" aria-label={uiLabel('Credits 钱包')}>
   <GlassTabs aria-label={uiLabel('Credits 钱包')} value={page === 'usage' ? '消费记录' : tab}
    onValueChange={setTab}
    options={[
     { value: '钱包', label: copy(['余额', 'Balance']) },
     { value: '充值与订阅', label: copy(['充值', 'Top up']) },
     { value: '订单', label: copy(['订单', 'Orders']) },
     { value: '消费记录', label: copy(['使用记录', 'Usage']) },
     { value: '抽奖活动', label: copy(['抽奖活动', 'Rewards']) },
     ...(data.role === 'admin' ? [{ value: '运营管理', label: copy(['运营管理','Operations']) }] : []),
    ]} />
   <BillingView key={data.requestScope + page} page={page} api={cloudApi}
    displayName={data.displayName || profile?.displayName} userCard={profile?.zsCard}
    data={{ value: { ...data, userId: data.requestScope }, busy, error, reload: () => run(refresh) }} />
  </section>
 }
 const tabs = [...(sandboxCommerce || testMode ? walletTabs : ['钱包', '充值与订阅', '订单', '消费记录', '抽奖活动']), ...(testMode && diagnosticsEnabled() ? ['AI 测试任务'] : []), ...(data?.role === 'admin' ? ['运营管理'] : [])]
 const price = data?.catalog.pricing.find(p => p.operation === operation)
 return <section className="credits-product-panel wallet" aria-label={data?.status==='connected_cloud'?uiLabel("Credits 钱包"):tx("订阅与 AI 额度")}>
  <header className="wallet-heading"><div>{data?.status!=='connected_cloud'&&<h2>{tx("订阅与 AI 额度")}</h2>}{testMode && <p className="wallet-badge">测试环境 · 不涉及真实资金</p>}</div>{data && <div><ActionButton aria-label="刷新钱包" title="刷新钱包" disabled={busy} onClick={() => void run(refresh)}><RefreshCw size={16}/></ActionButton>{data.testMode&&<ActionButton disabled={busy} onClick={() => void disconnect()}>退出测试账户</ActionButton>}</div>}</header>
  {state === 'loading' && <p role="status">{tx("正在检查计费服务…")}</p>}
  {!data && state !== 'loading' && <OfflineCommercialCenter state={state} testMode={testMode} tab={tab} setTab={setTab}>
   {(testMode || cloudConfigured) && <form className="wallet-login" onSubmit={e => { e.preventDefault(); void connect() }}>
    <p>{cloudConfigured ? "登录云端账户，余额和消费记录由服务端核验。无需配置模型密钥。" : "仅连接本机隔离测试后端。注册后需由测试管理员授权，不能自行获取测试充值权限。"}</p>
    {!cloudConfigured && <label>测试后端地址<input value={baseUrl} onChange={e => setBaseUrl(e.target.value)} disabled={busy}/></label>}
    <label>{cloudConfigured ? uiLabel("账户邮箱") : "测试账户邮箱"}<input type="email" value={email} onChange={e => setEmail(e.target.value)} disabled={busy}/></label>
    <label>{cloudConfigured ? "账户密码" : "测试账户密码"}<input type="password" autoComplete="off" value={password} onChange={e => setPassword(e.target.value)} disabled={busy}/></label>
    <label><input type="checkbox" checked={register} onChange={e => setRegister(e.target.checked)} disabled={busy}/>{cloudConfigured ? "注册新账户" : "首次注册测试账户"}</label>
    <ActionButton disabled={busy || !email || password.length < 12}>{cloudConfigured ? (register ? "注册并登录" : "登录账户") : "连接测试账户"}</ActionButton>
   </form>}
  </OfflineCommercialCenter>}
  {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
  {data && <>
   {sandboxCommerce&&<p className="wallet-badge">测试环境 - 模拟充值 - 不产生真实付款</p>}
   {data.testMode&&<div className="wallet-connection"><span className="wallet-connection-dot" />已连接：{data.email}</div>}<nav className="wallet-tabs" aria-label="钱包功能">{tabs.map(t => <ActionButton key={t} aria-pressed={tab === t} disabled={busy} onClick={() => setTab(t)}>{sandboxCommerce||data.testMode?t:t==='充值与订阅'?'充值':t==='消费记录'?uiLabel("使用记录"):t}</ActionButton>)}</nav>
   {tab === '运营管理' && data?.role === 'admin' && <OperationsPanel/>}
   {tab === '钱包' && data.hostedCredits && <>
    <div style={{ marginBottom: 18 }}>
     <ZsMemberCard
      card={extractZsCard(data) ?? (profileInfo.email === data.email ? profileInfo.zsCard : null)}
      nickname={data.displayName || (profileInfo.email === data.email ? profileInfo.displayName : '')}
      account={data.email}
      balance={availableCredits(data)}
      compact
     />
    </div>
    <div className="wallet-summary">
     <MetricCard label="可用 Credits" value={availableCredits(data)} primary/>
     <MetricCard label="已消费 Credits" value={consumedCredits(data)}/>
     <MetricCard label="累计充值到账" value={data.hostedCredits.recharged}/>
    </div>
    {(data.welcomeCredits??0)>0 && <p>{uiLabel("赠送额度")} {creditsLabel(data.welcomeCredits!)} Credits</p>}
    {data.hostedCredits.available===null && <p role="status">{uiLabel("支付宝付费额度待刷新")}</p>}
    <ActionButton onClick={() => setTab('充值与订阅')}>充值</ActionButton>
    <TaskRecords tasks={data.tasks.entries.slice(0,5)} inspect={id=>void inspectTask(id)}/>
   </>}
   {tab === '钱包' && !data.hostedCredits && <>
    <div className="wallet-summary">{[['可用 Credits', data.credits.available, 'wallet-card-primary'], ['冻结 Credits', data.credits.frozen, ''], ['已消费 Credits', data.credits.consumed, ''], ['30 天内到期', data.credits.expiringSoon, '']].map(([label, n, className]) => <MetricCard key={label} label={String(label)} value={Number(n)} primary={!!className}/>)}</div>
    <p>总 Credits（可用 + 冻结）：{data.credits.total??data.credits.available+data.credits.frozen} · 累计充值到账：{data.credits.recharged??'待服务端确认'}</p><p>最近到期：{dateLabel(data.credits.expiringAt)}</p><p>累计任务 {data.overview?.total??'—'} · 今日消费 {data.overview?.todayConsumed??'—'} Credits</p>
    {(data.welcomeCredits??0)>0 && <p>{uiLabel("赠送额度")} {creditsLabel(data.welcomeCredits!)} Credits</p>}
    <h3>当前订阅</h3><p>{statusLabel(data.subscription.status)} · {productLabel(data.subscription.planVersion, data.catalog.products)}</p><p>生效 {dateLabel(data.subscription.startsAt)} / 到期 {dateLabel(data.subscription.endsAt)}</p>
    <p className="wallet-muted">订阅额度按订单发放；到期不自动扣款。</p>
    <h3>{uiLabel("最近订单")}</h3>{data.orders.entries.slice(0,3).map(o=><p key={o.id}>{productLabel(o.skuVersion, data.catalog.products)} · {statusLabel(o.status)}</p>)}<ActionButton onClick={()=>setTab('充值与订阅')}>充值与订阅套餐</ActionButton><ActionButton onClick={()=>setTab('抽奖活动')}>查看抽奖资格</ActionButton><ActionButton onClick={()=>setTab('AI 使用记录')}>查看 AI 使用记录</ActionButton><ActionButton onClick={()=>setTab('Credits 流水')}>查看 Credits 流水</ActionButton><h3>近期消费摘要</h3><p>{uiLabel("最近")} {data.ledger.entries.length} 条流水，已结算消耗 {data.ledger.entries.reduce((n, e) => n + e.deltaConsumed, 0)} Credits。完整明细见消费记录。</p>
   </>}
   {tab === '充值与订阅' && !sandboxCommerce && <NowPay scope={data.requestScope} key={data.requestScope} overview={nowPayOverview} create={nowPayCreate} refresh={nowPayRefresh} onTestRecharge={async (skuVersion, idempotencyKey) => { const res = await walletRequest<{ simulated: true; credits: number; tickets: number; orderId: string }>({ action: 'test_recharge', sku_version: skuVersion, key: idempotencyKey }); await refresh(); return res }} open={nowPayOpen} catalog={approvedCreditsCatalog(data.catalog)} memberCard={{ card: extractZsCard(data) ?? (profileInfo.email === data.email ? profileInfo.zsCard : null), nickname: data.displayName || (profileInfo.email === data.email ? profileInfo.displayName : ''), account: data.email, balance: availableCredits(data) }} fallback={<p>{uiLabel("暂无充值档位。")}</p>}/>}
   {tab === '充值与订阅' && sandboxCommerce && <><div className="wallet-summary"><div><small>{uiLabel("可用 Credits")}</small><strong>{data.credits.available}</strong></div><div><small>{uiLabel("累计消费")}</small><strong>{data.credits.consumed}</strong></div><div><small>{uiLabel("任务次数")}</small><strong>{data.overview?.total??'—'}</strong></div></div><RechargeView threshold={data.lottery.campaign?.rules.rechargeThresholdMinor} products={data.catalog.products} busy={busy} create={(p,method)=>void createOrder(p,method)}/></>}
   {tab === '订阅记录' && <><div className="wallet-section-title"><div><h3>订阅记录</h3><p>订阅额度和购买额度在账本中分别记录。</p></div><span className="wallet-pill">服务端确认</span></div><div className="wallet-subscription-card"><div><small>当前订阅</small><strong>{statusLabel(data.subscription.status)}</strong></div><div><small>套餐</small><strong>{productLabel(data.subscription.planVersion, data.catalog.products)}</strong></div><div><small>有效期</small><strong>{dateLabel(data.subscription.endsAt)}</strong></div></div><div className="commerce-table-wrap"><table><thead><tr><th>套餐</th><th>{uiLabel("状态")}</th><th>周期</th><th>{uiLabel("关联订单")}</th></tr></thead><tbody>{data.subscriptions?.entries.map(v=><tr key={v.id}><td>{productLabel(v.planVersion, data.catalog.products)}</td><td>{statusLabel(v.status)}</td><td>{dateLabel(v.startsAt)} — {dateLabel(v.endsAt)}</td><td>{v.orderId || '旧记录未关联'}</td></tr>)}</tbody></table></div></>}
   {tab === '订单' && <>
    <OrdersView
      refund={!sandboxCommerce ? undefined : order => void run(async () => {
        await walletRequest({action:'refund_order',id:order.id})
        await refresh()
        setNotice('退款申请已由服务端处理，请查看订单状态。')
      })}
      orders={orders} products={data.catalog.products} busy={busy}
      pay={sandboxCommerce ? order => void pay(order) : undefined}
      cancel={order => void run(async () => {
        try {
          await walletRequest({action:'cancel_order',id:order.id})
        } finally {
          await queryOrder(order.id)
        }
      })}
      query={order => void run(() => queryOrder(order.id))}
    />
    <ActionButton disabled={busy || orderOffset===0} onClick={()=>void pageOrders(orderOffset-20)}>{uiLabel("上一页订单")}</ActionButton>
    <ActionButton disabled={busy || orders.length<20} onClick={()=>void pageOrders(orderOffset+20)}>{uiLabel("下一页订单")}</ActionButton>
   </>}
   {(tab === '消费记录' || tab === 'Credits 流水') && <><h3>{tab}</h3><RecordExplorer key={tab} section={tab==='消费记录'?'consumption':'ledger'} inspect={id=>void inspectTask(id)}><h4>近期流水</h4><LedgerView entries={entries} consumption={tab==='消费记录'} inspect={id=>void inspectTask(id)}/><ActionButton disabled={busy||offset===0} onClick={()=>void pageLedger(offset-20)}>{uiLabel("上一页流水")}</ActionButton><ActionButton disabled={busy||entries.length<20} onClick={()=>void pageLedger(offset+20)}>{uiLabel("下一页流水")}</ActionButton></RecordExplorer></>}
   {tab === 'AI 使用记录' && <><RecordExplorer section="tasks" inspect={id=>void inspectTask(id)}><TaskRecords tasks={data.tasks.entries} inspect={id=>void inspectTask(id)}/></RecordExplorer></>}
   {tab === '抽奖活动' && <>{walletSyncPending && <div className="wallet-callout" role="alert"><strong>钱包待刷新</strong><p>本次抽奖已成功，但钱包余额与剩余抽奖券待刷新；为避免按过期票数继续抽奖，请先刷新钱包同步最新票数与记录。</p><ActionButton disabled={busy} onClick={() => void run(refresh)}>刷新钱包</ActionButton></div>}<CreditsWheel lottery={data.lottery} history={data.lotteryHistory.entries} draw={draw} busy={busy || walletSyncPending} rotation={rotation}
     spinning={spinning} onStop={()=>setSpinState(false)} onDraw={sandboxCommerce || data.lottery.available ? ()=>void drawOnce() : undefined}/></>}
   {testMode && diagnosticsEnabled() && tab === 'AI 测试任务' && <><h3>Credits 与 Mock AI 任务联调</h3><p>不会生成真实图片、调用真实供应商或改变现有 AI 生图工作台。</p><label>测试任务类型<select value={operation} disabled={busy} onChange={e => setOperation(e.target.value)}>{data.catalog.pricing.map(p => <option value={p.operation} key={p.operation}>{operationLabel(p.operation)}</option>)}</select></label><label>{uiLabel("测试提示词")}<textarea maxLength={2000} value={prompt} onChange={e=>setPrompt(e.target.value)} placeholder="例如：帮我写一段闲鱼商品文案，或生成一个帆布包展示图（本页使用固定模拟素材）"/></label><label>模拟任务结果<select disabled={busy} value={outcome} onChange={e => setOutcome(e.target.value)}><option value="success">{uiLabel("成功")}</option><option value="failure">明确失败</option><option value="timeout">超时</option><option value="unknown">结果不明</option></select></label><p>预计冻结 {price?.reserve ?? uiLabel("未知")} Credits · 成功结算 {price?.successCharge ?? uiLabel("未知")} Credits · 规则 {price?.version}</p>{price && data.credits.available<price.reserve && <div className="wallet-callout" role="status"><strong>Credits 不足</strong><p>可用 {data.credits.available}，本次需冻结 {price.reserve}，还差 {price.reserve-data.credits.available} Credits。不会自动充值、重试或扣费。</p><ActionButton onClick={()=>setTab('充值与订阅')}>{uiLabel("前往充值补充额度")}</ActionButton></div>}<ActionButton disabled={busy || !price} onClick={() => void startTask()}>创建 Mock AI 任务</ActionButton>{data.tasks.entries.map(t => <article key={t.id}><p>{operationLabel(t.operation)} · {statusLabel(t.status)} · 冻结预估 {t.reserved} / 实际结算 {t.settled}</p><small>{t.id}</small><ActionButton disabled={busy} onClick={() => void inspectTask(t.id)}>{uiLabel("任务详情")}</ActionButton>{['reserved', 'submitted', 'cancel_requested'].includes(t.status) && <ActionButton disabled={busy} onClick={() => void run(async () => { setSelected(await walletRequest<Task>({ action: 'cancel', id: t.id })); await refresh() })}>请求取消测试任务</ActionButton>}</article>)}</>}
   {selected && <aside className="wallet-record" aria-label={uiLabel("任务详情")}><h3>{operationLabel(selected.operation)}</h3><p>{statusLabel(selected.status)}</p><Settlement task={selected} showSettled/><p>规则 {selected.ruleVersion}</p><p>完成时间 {dateLabel(selected.endedAt)} · 执行次数 {selected.attempts ?? '—'}</p><p>{selected.result?.text || (selected.result ? (selected.result.simulated ? 'Mock 测试结果已持久化' : '任务结果已持久化') : '尚无结果')}</p>{selected.result?.simulated && selected.result?.imageSvg && <div><img className="wallet-mock-image" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(selected.result.imageSvg)}`} alt="Mock 静态验收图片，非真实 AI 生成"/><ActionButton disabled={busy} onClick={()=>void run(async()=>{const result=await invoke<{path:string;bytes:number;sha256:string}>('billing_export_mock_image',{id:selected.id});setNotice(`已保存模拟原图：${result.path} · ${result.bytes} 字节 · SHA256 ${result.sha256}`)})}>下载模拟原始 SVG</ActionButton></div>}<p>模型：{selected.result?.model||'UNKNOWN'} · 输入 Token：{selected.result?.usage?.input_tokens??selected.result?.usage?.prompt_tokens??'UNKNOWN'} · 输出 Token：{selected.result?.usage?.output_tokens??selected.result?.usage?.completion_tokens??'UNKNOWN'}</p><p>供应商费用：{selected.result?.supplierCost??'UNKNOWN'}（与账户 Credits 分开记录）</p><p>供应商请求标识：{selected.result?.requestId||'UNKNOWN'}</p><small>{selected.id} · {selected.errorCode || '无错误记录'}</small><ActionButton disabled={busy} onClick={() => void inspectTask(selected.id)}>刷新任务状态</ActionButton><ActionButton onClick={() => setSelected(null)}>{uiLabel("关闭详情")}</ActionButton></aside>}
  </>}

  {!data || data.testMode ? <p className="wallet-note">{tx(testMode ? "服务尚处于本机验收阶段。套餐、支付和活动均为隔离测试规则，正式购买暂未开放。" : "账户服务与购买功能尚未开放。套餐、价格和活动规则将在开放前公布。")}</p> : null}
 </section>
}
