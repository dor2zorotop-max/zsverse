import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { CreditsPanel } from './CreditsPanel'
import { checkedSnapshot, wheelBackground, type Snapshot } from './wallet'
import { pendingRequestKey } from './pendingRequest'
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
let state: Snapshot
beforeEach(() => {
 vi.resetAllMocks(); localStorage.clear()
 state = { status: 'connected_test', testMode: true, email: 'tester@example.test', requestScope: 'a'.repeat(64), credits: { available: 0, frozen: 0, consumed: 0, expiringSoon: 0, expiringAt: null }, subscription: { status: 'none' }, catalog: { products: [{ skuVersion: 'test-pack', kind: 'credit_pack', name: '测试包', amountMinor: 100, currency: 'CNY', credits: 100, bonusCredits: 20, validityDays: 90, rules: '测试，不可提现' }], pricing: [{ operation: 'image_generation', version: 'test-v1', reserve: 10, successCharge: 8 }] }, ledger: { entries: [] }, orders: { entries: [] }, tasks: { entries: [] }, lottery: { available: true, campaign: { code: 'test-v1', startsAt: '2026-10-01', endsAt: '2026-12-01', rules: { drawsPerAccount: 3, description: '免费测试' } }, drawsRemaining: 3, prizes: [{ code: 'p1', name: '10 Credits', credits: 10, weight: 100 }] }, lotteryHistory: { entries: [] } }
 vi.mocked(invoke).mockImplementation(async (command, args) => {
  if (command === 'billing_status') return { status: 'connected_test', testMode: true }
  if (command === 'billing_snapshot') return structuredClone(state)
  if (command === 'billing_disconnect') return null
  if (command === 'billing_wallet_request') {
   const input = (args as Record<string, unknown> | undefined)?.input as { action: string; id?: string; key?: string }
   if (input.action === 'order') { const o = { id: 'order-1', skuVersion: 'test-pack', status: 'awaiting_payment', amountMinor: 100, currency: 'CNY', credits: 100, bonusCredits: 20, createdAt: '2026-10-28' }; state.orders.entries = [o]; return o }
   if (input.action === 'pay') { state.orders.entries[0]!.status = 'paid'; state.credits.available = 120; return state.orders.entries[0] }
   if (input.action === 'draw') { const d = { id: 'draw-1', prizeName: '10 Credits', credits: 10, status: 'awarded', rewardStatus: 'posted', createdAt: '2026-10-28', expiresAt: '2026-11-27' }; state.lotteryHistory.entries = [d]; state.lottery.drawsRemaining = 2; state.credits.available += 10; return d }
   if (input.action === 'task') { const t = { id: 'task-1', operation: 'image_generation', status: 'pending_reconciliation', ruleVersion: 'test-v1', reserved: 10, settled: 0 }; state.tasks.entries = [t]; state.credits.available -= 10; state.credits.frozen = 10; return t }
   if (input.action === 'task_status') return state.tasks.entries.find(t => t.id === input.id)
  }
  throw new Error(`unexpected test command ${command}`)
 })
})
async function enter() { render(<CreditsPanel/>); await screen.findByText('已连接：tester@example.test') }
function actions() { return vi.mocked(invoke).mock.calls.filter(c => c[0] === 'billing_wallet_request').map(c => (c[1] as Record<string, unknown> | undefined)?.input) }
it('client mock IPC flow creates unpaid order, settles only server reply, draws server result and shows pending AI hold', async () => {
 await enter(); fireEvent.click(screen.getByRole('button', { name: '充值与订阅' }))
 fireEvent.click(screen.getByRole('button', { name: '选择 测试包' })); fireEvent.click(screen.getByRole('button', { name: '确认创建测试订单' })); await screen.findByText(/测试订单 order-1，尚未支付/)
 expect(actions()).toEqual([{ action: 'order', sku: 'test-pack', key: expect.any(String), method:'mock_wechat' }]); expect(state.credits.available).toBe(0)
 fireEvent.click(screen.getByRole('button', { name: '执行测试支付' })); await screen.findByText('测试支付已入账'); expect(actions()[1]).toEqual({ action: 'pay', id: 'order-1' })
 fireEvent.click(screen.getByRole('button', { name: '钱包' })); expect(await screen.findByText('120.0')).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button', { name: '抽奖活动' })); expect(within(screen.getByRole('table')).getByText('100%')).toBeInTheDocument(); fireEvent.click(screen.getByRole('button', { name: '抽奖' })); await screen.findByText(/10 Credits · 10.0 Credits/, {}, {timeout:4000})
 expect(actions()[2]).toEqual({ action: 'draw', key: expect.any(String) }); expect(actions()[2]).not.toHaveProperty('prize')
 fireEvent.click(screen.getByRole('button', { name: 'AI 测试任务' })); expect(screen.getByText(/预计冻结 10 Credits · 成功结算 8/)).toBeInTheDocument()
 fireEvent.change(screen.getByLabelText('模拟任务结果'), { target: { value: 'unknown' } }); fireEvent.click(screen.getByRole('button', { name: '创建 Mock AI 任务' })); await screen.findByText('待核对（额度仍冻结）')
 expect(actions()[3]).toEqual({ action: 'task', operation: 'image_generation', key: expect.any(String), outcome: 'unknown' }); expect(screen.queryByText('已释放额度')).not.toBeInTheDocument(); expect(actions()).toHaveLength(4)
})
it('payment notifies the account header to reload its authoritative balance', async () => {
 const changed=vi.fn();window.addEventListener('billing-task-changed',changed)
 try {
  await enter();fireEvent.click(screen.getByRole('button',{name:'充值与订阅'}));fireEvent.click(screen.getByRole('button',{name:'选择 测试包'}));fireEvent.click(screen.getByRole('button',{name:'确认创建测试订单'}));
  const pay=await screen.findByRole('button',{name:'执行测试支付'});await waitFor(()=>expect(pay).not.toBeDisabled());changed.mockClear();fireEvent.click(pay)
  await screen.findByText('测试支付已入账');await waitFor(()=>expect(changed).toHaveBeenCalled())
  expect(state.credits.available).toBe(120)
 } finally {window.removeEventListener('billing-task-changed',changed)}
})
it('uncertain order creation retains idempotency key and does not retry itself', async () => {
 const original = vi.mocked(invoke).getMockImplementation()!
 vi.mocked(invoke).mockImplementation(async (c, a) => { if (c === 'billing_wallet_request') throw { detail: '超时，结果未确认' }; return original(c, a) })
 await enter(); fireEvent.click(screen.getByRole('button', { name: '充值与订阅' })); fireEvent.click(screen.getByRole('button', { name: '选择 测试包' })); fireEvent.click(screen.getByRole('button', { name: '确认创建测试订单' })); await screen.findByRole('alert'); expect(actions()).toHaveLength(1)
 fireEvent.click(screen.getByRole('button', { name: '选择 测试包' })); fireEvent.click(screen.getByRole('button', { name: '确认创建测试订单' })); await waitFor(() => expect(actions()).toHaveLength(2)); expect(actions()[1]).toEqual(actions()[0])
})
it('restarting wallet after lost task response reuses persisted request ID without automatic submission', async () => {
 const original = vi.mocked(invoke).getMockImplementation()!
 vi.mocked(invoke).mockImplementation(async (c, a) => { if (c === 'billing_wallet_request') throw { detail: '响应丢失' }; return original(c, a) })
 const first = render(<CreditsPanel/>); await screen.findByText('已连接：tester@example.test')
 fireEvent.click(screen.getByRole('button', {name:'AI 测试任务'})); fireEvent.click(screen.getByRole('button', {name:'创建 Mock AI 任务'})); await screen.findByRole('alert')
 const originalRequest = actions()[0]; first.unmount()
 await enter(); expect(actions()).toHaveLength(1)
 fireEvent.click(screen.getByRole('button', {name:'AI 测试任务'})); fireEvent.click(screen.getByRole('button', {name:'创建 Mock AI 任务'})); await screen.findByRole('alert')
 expect(actions()[1]).toEqual(originalRequest)
 expect(pendingRequestKey('b'.repeat(64),'task-image_generation-success')).not.toBe((originalRequest as {key:string}).key)
})
it('unavailable request storage fails before IPC instead of risking duplicate task after restart', async () => {
 await enter(); const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('storage denied') })
 try {
  fireEvent.click(screen.getByRole('button', {name:'AI 测试任务'})); fireEvent.click(screen.getByRole('button', {name:'创建 Mock AI 任务'}))
  expect(await screen.findByRole('alert')).toHaveTextContent('本次未提交'); expect(actions()).toHaveLength(0)
 } finally { storage.mockRestore() }
})
it('repeated click while pending dispatches once and failed payment never invents balance', async () => {
 state.orders.entries = [{ id: 'o', skuVersion: 'test-pack', status: 'awaiting_payment', amountMinor: 100, currency: 'CNY', credits: 100, bonusCredits: 0, createdAt: '2026-10-28' }]
 const original = vi.mocked(invoke).getMockImplementation()!; let reject!: (e: unknown) => void
 vi.mocked(invoke).mockImplementation((c, a) => c === 'billing_wallet_request' ? new Promise((_r, j) => { reject = j }) : original(c, a))
 await enter(); fireEvent.click(screen.getByRole('button', { name: '订单' })); const pay = screen.getByRole('button', { name: '执行测试支付' }); fireEvent.click(pay); fireEvent.click(pay); expect(actions()).toHaveLength(1)
 await act(async () => reject(new Error('支付失败'))); await screen.findByRole('alert'); expect(state.credits.available).toBe(0); expect(screen.queryByRole('cell', { name: /测试支付已入账/ })).not.toBeInTheDocument(); expect(state.orders.entries[0]!.status).toBe('awaiting_payment')
})
it('ledger pagination uses backend offsets and retains reconciliation status and references', async () => {
 state.ledger.entries = Array.from({ length: 20 }, (_, i) => ({ id: `l${i}`, taskId: `t${i}`, kind: 'reserve', operation: 'vision', status: 'pending_reconciliation', deltaAvailable: -10, deltaFrozen: 10, deltaConsumed: 0, createdAt: '2026-10-28' }))
 const original = vi.mocked(invoke).getMockImplementation()!
 vi.mocked(invoke).mockImplementation(async (c, a) => c === 'billing_wallet_request' ? { entries: [] } : original(c, a))
 await enter(); fireEvent.click(screen.getByRole('button', { name: 'Credits 流水' })); expect(screen.getAllByText(/待核对（额度仍冻结）/)).toHaveLength(20); fireEvent.click(screen.getByRole('button', { name: '下一页流水' })); await screen.findByText('暂无流水'); expect(actions()[0]).toEqual({ action: 'ledger', offset: 20 })
})
it('logout and expired session erase previous wallet data', async () => {
 state.credits.available = 1999; await enter(); expect(screen.getByText('1,999.0')).toBeInTheDocument(); fireEvent.click(screen.getByRole('button', { name: '退出测试账户' })); await screen.findByText('计费服务尚未配置。'); expect(screen.queryByText('1,999.0')).not.toBeInTheDocument(); expect(screen.queryByText('已连接：tester@example.test')).not.toBeInTheDocument()
})
it('invalid snapshot and negative balance fail closed', () => {
 expect(() => checkedSnapshot({ ...state, testMode: false })).toThrow(); expect(() => checkedSnapshot({ ...state, credits: { ...state.credits, available: -1 } })).toThrow()
})
it('wheel segment proportions follow server weights without choosing a winner', () => {
 expect(wheelBackground([1, 3])).toBe('conic-gradient(#d1eae4 0% 25%,#f5dfac 25% 100%)')
 expect(wheelBackground([])).toBe('#e2e8e6')
 expect(wheelBackground([-1, 2])).toBe('#e2e8e6')
})
it('expired session clears account balance and task details on rejected request', async () => {
 state.credits.available = 1999
 const original = vi.mocked(invoke).getMockImplementation()!
 vi.mocked(invoke).mockImplementation(async (c, a) => { if (c === 'billing_wallet_request') throw { httpStatus: 401, detail: '登录已失效' }; return original(c, a) })
 await enter(); fireEvent.click(screen.getByRole('button', { name: '抽奖活动' })); fireEvent.click(screen.getByRole('button', { name: '抽奖' }))
 await screen.findByText('计费服务尚未配置。'); expect(screen.queryByText('1,999.0')).not.toBeInTheDocument(); expect(actions()).toHaveLength(1)
})
it('finished task details show actual settlement without exposing payload', async () => {
 state.tasks.entries = [{ id: 'task-1', operation: 'vision', status: 'refunded', ruleVersion: 'v1', reserved: 10, settled: 0, errorCode: 'mock_failure' }]
 await enter(); fireEvent.click(screen.getByRole('button', { name: 'AI 测试任务' })); fireEvent.click(screen.getByRole('button', { name: '任务详情' })); const panel = await screen.findByRole('complementary', { name: '任务详情' }); expect(within(panel).getByText('已释放额度')).toBeInTheDocument(); expect(within(panel).getByText(/实际结算 0/)).toBeInTheDocument()
})

it('insufficient credits refreshes authoritative balance, never retries, and offers recharge',async()=>{
 const original=vi.mocked(invoke).getMockImplementation()!
 vi.mocked(invoke).mockImplementation(async(c,a)=>{if(c==='billing_wallet_request')throw {http_status:402,detail:'Credits 不足'};return original(c,a)})
 await enter();fireEvent.click(screen.getByRole('button',{name:'AI 测试任务'}));expect(screen.getByText(/还差 10 Credits/)).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'创建 Mock AI 任务'}));await screen.findByText('额度不足，本次未创建任务或扣费。请充值后主动重新提交。');expect(actions()).toHaveLength(1);expect(state.credits.available).toBe(0)
 fireEvent.click(screen.getByRole('button',{name:'前往充值补充额度'}));expect(screen.getByText('确认创建测试订单')).toBeDisabled();expect(actions()).toHaveLength(1)
})
it('prompt reaches IPC and simulated image displays with original SVG download',async()=>{
 state.credits.available=100
 const original=vi.mocked(invoke).getMockImplementation()!
 vi.mocked(invoke).mockImplementation(async(c,a)=>{if(c==='billing_export_mock_image')return {path:'isolated/mock.svg',bytes:80,sha256:'fixture'};if(c==='billing_wallet_request'&&(a as {input:{action:string}}).input.action==='task')return {id:'image-1',operation:'image_generation',status:'succeeded',ruleVersion:'v1',reserved:10,settled:10,result:{simulated:true,text:'固定验收图',imageSvg:'<svg xmlns="http://www.w3.org/2000/svg" width="768" height="1024"/>'}};return original(c,a)})
 await enter();fireEvent.click(screen.getByRole('button',{name:'AI 测试任务'}));fireEvent.change(screen.getByLabelText('测试提示词'),{target:{value:'模拟帆布包图片'}});fireEvent.click(screen.getByRole('button',{name:'创建 Mock AI 任务'}));await screen.findByText('固定验收图');expect(actions()[0]).toMatchObject({action:'task',prompt:'模拟帆布包图片'});expect(screen.getByRole('img',{name:/Mock 静态验收图片/})).toHaveAttribute('src',expect.stringContaining('data:image/svg+xml'));fireEvent.click(screen.getByRole('button',{name:'下载模拟原始 SVG'}));await screen.findByText(/已保存模拟原图：isolated/);expect(invoke).toHaveBeenCalledWith('billing_export_mock_image',{id:'image-1'});expect(actions()).toHaveLength(1)
})

it('restart restores wheel orientation from persisted server prize, without another draw',async()=>{
 state.lottery.prizes=[{code:'a',name:'A',credits:10,weight:75},{code:'b',name:'B',credits:20,weight:25}]
 state.lotteryHistory.entries=[{id:'old',prizeCode:'b',prizeName:'B',credits:20,status:'awarded',rewardStatus:'posted',createdAt:'2026-10-29',expiresAt:'2026-11-28'}]
 await enter();fireEvent.click(screen.getByRole('button',{name:'抽奖活动'}));expect(screen.getByRole('region',{name:'Credits 幸运转盘'}).querySelector('.zv-wheel-disc')).toHaveStyle({transform:'rotate(1485deg)'});expect(actions()).toHaveLength(0)
})

it('production rendering excludes task simulator even with connected sandbox response', async()=>{
 vi.stubEnv('DEV', false)
 try{await enter();expect(screen.queryByRole('button',{name:'AI 测试任务'})).not.toBeInTheDocument();expect(screen.queryByLabelText('模拟任务结果')).not.toBeInTheDocument();expect(screen.getByText('测试环境 · 不涉及真实资金')).toBeInTheDocument()}
 finally{vi.unstubAllEnvs()}
})

it('forbidden action preserves the authenticated wallet and never retries', async () => {
 const original = vi.mocked(invoke).getMockImplementation()!
 vi.mocked(invoke).mockImplementation(async (c, a) => {
  if (c === 'billing_wallet_request') throw { httpStatus: 403, detail: '当前账户没有执行此操作的权限' }
  return original(c, a)
 })
 await enter()
 fireEvent.click(screen.getByRole('button', { name: '充值与订阅' }))
 fireEvent.click(screen.getByRole('button', { name: '选择 测试包' }))
 fireEvent.click(screen.getByRole('button', { name: '确认创建测试订单' }))
 await screen.findByText('当前账户没有执行此操作的权限')
 expect(screen.getByRole('button', { name: '退出测试账户' })).toBeInTheDocument()
 expect(screen.queryByRole('button', { name: '连接测试账户' })).not.toBeInTheDocument()
 expect(actions()).toHaveLength(1)
 expect(invoke).not.toHaveBeenCalledWith('billing_disconnect')
})

it('desktop lottery syncs pointer on cross-device refresh, blocks stale tickets when post-draw refresh fails, and resets wheel on disconnect', async () => {
 state.lottery.prizes = [{ code: 'a', name: 'A', credits: 10, weight: 75 }, { code: 'b', name: 'B', credits: 20, weight: 25 }]
 state.lottery.drawsRemaining = 4
 state.lotteryHistory.entries = [{ id: 'old-b', prizeCode: 'b', prizeName: 'B', credits: 20, status: 'awarded', rewardStatus: 'posted', createdAt: '2026-10-29', expiresAt: '2026-11-28' }]
 await enter()
 fireEvent.click(screen.getByRole('button', { name: '抽奖活动' }))
 const disc = () => screen.getByRole('region', { name: 'Credits 幸运转盘' }).querySelector('.zv-wheel-disc')!
 // 1. Cold open restores 'b' (1485deg)
 expect(disc()).toHaveStyle({ transform: 'rotate(1485deg)' })

 // 2. Cross-device draw occurred on Web ('a') -> clicking 刷新钱包 updates pointer immediately to 'a' (1665deg) without spinning
 state.lotteryHistory.entries = [
  { id: 'web-a', prizeCode: 'a', prizeName: 'A', credits: 10, status: 'awarded', rewardStatus: 'posted', createdAt: '2026-10-30', expiresAt: '2026-11-29' },
  ...state.lotteryHistory.entries,
 ]
 fireEvent.click(screen.getByRole('button', { name: '刷新钱包' }))
 await waitFor(() => expect(disc()).toHaveStyle({ transform: 'rotate(1665deg)' }))
 expect(disc()).not.toHaveClass('spinning')

 // 3. On-page draw succeeds ('b'), but follow-up billing_snapshot refresh fails -> keeps won result & angle, shows wallet-refresh-pending (NO generic failure error), and blocks drawing on stale tickets!
 const original = vi.mocked(invoke).mockImplementationOnce
 const baseImpl = vi.mocked(invoke).getMockImplementation()!
 let failSnapshot = true
 vi.mocked(invoke).mockImplementation(async (c, a) => {
  if (c === 'billing_wallet_request' && (a as { input?: { action?: string } })?.input?.action === 'draw') {
   return { id: 'desk-b', prizeCode: 'b', prizeName: 'B', credits: 20, status: 'awarded', rewardStatus: 'posted', createdAt: '2026-10-31', expiresAt: '2026-11-30' }
  }
  if (c === 'billing_snapshot' && failSnapshot) {
   throw { httpStatus: 503, detail: '钱包快照暂不可用' }
  }
  if (c === 'billing_disconnect' || c === 'billing_connect_test') {
   return { ok: true }
  }
  return baseImpl(c, a)
 })
 void original
 fireEvent.click(screen.getByRole('button', { name: '抽奖' }))
 await screen.findByText(/本次抽奖已成功，但钱包余额与剩余抽奖券待刷新/)
 fireEvent.transitionEnd(disc())
 expect(screen.queryByText(/计费请求失败/)).not.toBeInTheDocument()
 expect(screen.getByRole('button', { name: '抽奖' })).toBeDisabled()
 // Recover once refresh succeeds with updated ticket count (3) and history
 failSnapshot = false
 state.lottery.drawsRemaining = 3
 state.lotteryHistory.entries = [
  { id: 'desk-b', prizeCode: 'b', prizeName: 'B', credits: 20, status: 'awarded', rewardStatus: 'posted', createdAt: '2026-10-31', expiresAt: '2026-11-30' },
  ...state.lotteryHistory.entries,
 ]
 fireEvent.click(screen.getAllByRole('button', { name: '刷新钱包' })[0]!)
 await waitFor(() => expect(screen.queryByText(/本次抽奖已成功，但钱包余额与剩余抽奖券待刷新/)).not.toBeInTheDocument())
 expect(screen.getByRole('button', { name: '抽奖' })).not.toBeDisabled()

 // 4. Disconnect & reconnect to zero-history account -> explicitly resets wheel to 0deg
 fireEvent.click(screen.getByRole('button', { name: '退出测试账户' }))
 await screen.findByRole('button', { name: '连接测试账户' })
 state.requestScope = 'zero-history-scope'
 state.lotteryHistory.entries = []
 fireEvent.change(screen.getByLabelText('测试账户邮箱'), { target: { value: 'zero@example.test' } })
 fireEvent.change(screen.getByLabelText('测试账户密码'), { target: { value: '123456789012' } })
 fireEvent.click(screen.getByRole('button', { name: '连接测试账户' }))
 await screen.findByText('已连接：tester@example.test')
 fireEvent.click(screen.getByRole('button', { name: '抽奖活动' }))
 expect(disc()).toHaveStyle({ transform: 'rotate(0deg)' })
})
