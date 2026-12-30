import {beforeEach,expect,it,vi} from 'vitest'
import {fireEvent,render,screen,waitFor} from '@testing-library/react'
import {invoke} from '@tauri-apps/api/core'
import {quoteFields} from '../../test/quote'
import {configurePlatformTransport} from './api'
import type {Snapshot,Task} from '../billing/wallet'
import Analysis from './Analysis'

vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}))
type Input=Record<string,unknown>
let owner:string
let requests:Input[]
let tasks:Task[]
let history:Task[]|undefined
let fail:string
let reads:Input[]
const wallet=vi.fn(async()=>{
  if(fail==='wallet')throw new Error('timeout')
  return {requestScope:owner} as Snapshot
})
const cancel=vi.fn(async(id:string)=>{
  tasks[0]!.status='cancelled'
  return {...tasks[0]!,id}
})
const quote=()=>({...quoteFields(20),quoteId:crypto.randomUUID(),operation:'text_chat',
  availableCredits:100,source:'ledger',enabled:true,reserve:20,ruleVersion:'fixture'})
beforeEach(()=>{
  vi.clearAllMocks()
  localStorage.clear()
  owner='A'
  fail=''
  tasks=[]
  history=undefined
  requests=[]
  reads=[]
  configurePlatformTransport({
    wallet,cancel,requestScope:async()=>owner,open:async()=>{},
    request:async<T,>(input:Input)=>{
      if(input.action==='analyses'){
        if(!input.key)return {entries:history??[...tasks]} as T
        reads.push(input)
        if(fail==='offline')throw new Error('offline')
        return {entries:[...tasks]} as T
      }
      requests.push(input)
      if(input.quoteOnly)return quote() as T
      if(fail==='stale')throw {status:409,code:'quote_stale'}
      if(fail==='reject')throw {httpStatus:402,code:'BILLING_REJECTED'}
      if(fail==='lost')throw new Error('lost')
      tasks=[{id:'original',status:'submitted',reserved:20,settled:0} as Task]
      return tasks[0] as T
    }
  })
})
const start=()=>screen.getByRole('button',{name:'开始分析'})
async function authorize(){
  await waitFor(()=>expect(screen.getByRole('checkbox')).toBeEnabled())
  expect(requests).toHaveLength(0)
  expect(start()).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox'))
  await waitFor(()=>expect(start()).toBeEnabled())
}
it.each(['demand','topics','keywords','advice','title','tags'])('quotes and creates one %s task through Web after consent',async kind=>{
  render(<Analysis target="fixture" kinds={[kind]}/>)
  await authorize()
  const before=wallet.mock.calls.length
  fireEvent.click(start())
  fireEvent.click(start())
  const button=await screen.findByText('请求取消')
  expect(requests).toHaveLength(2)
  const input={action:'analyze',target:'fixture',kind,consent:true,key:expect.any(String)}
  expect(requests[0]).toEqual({...input,quoteOnly:true})
  expect(requests[1]).toEqual({...input,key:requests[0]!.key,quoteId:expect.any(String)})
  expect(wallet.mock.calls.length).toBeGreaterThan(before)
  fireEvent.click(button)
  await waitFor(()=>expect(cancel).toHaveBeenCalledWith('original'))
  await waitFor(()=>expect(wallet.mock.calls.length).toBeGreaterThan(before+1))
  expect(invoke).not.toHaveBeenCalled()
})
it('blocks a failed wallet and requests fresh confirmation on a stale quote',async()=>{
  fail='wallet'
  render(<Analysis target="fixture"/>)
  await screen.findByText(/钱包暂不可用/)
  expect(screen.getByRole('checkbox')).toBeDisabled()
  fail='stale'
  fireEvent.click(screen.getByText('刷新状态与原任务'))
  await authorize()
  fireEvent.click(start())
  await screen.findByText(/报价已更新/)
  await waitFor(()=>expect(start()).toBeEnabled())
  expect(requests.map(i=>!!i.quoteOnly)).toEqual([true,false,true])
  expect(requests[0]!.key).not.toEqual(requests[2]!.key)
})
it('recovers the original request only for its owner after a lost reply and reopen',async()=>{
  fail='lost'
  const first=render(<Analysis target="fixture"/>)
  await authorize()
  fireEvent.click(start())
  await screen.findByText('按原请求查询')
  first.unmount()
  owner='B'
  const second=render(<Analysis target="fixture"/>)
  await waitFor(()=>expect(screen.getByRole('checkbox')).toBeEnabled())
  expect(screen.queryByText('按原请求查询')).toBeNull()
  second.unmount()
  owner='A'
  fail='wallet'
  tasks=[{id:'original',status:'submitted',reserved:20,settled:0} as Task]
  render(<Analysis target="fixture"/>)
  const recover=await screen.findByText('按原请求查询')
  const calls=wallet.mock.calls.length
  fireEvent.click(recover)
  await waitFor(()=>expect(reads).toEqual([{action:'analyses',target:'fixture',key:requests[1]!.key}]))
  await waitFor(()=>expect(screen.queryByText('按原请求查询')).toBeNull())
  expect(wallet).toHaveBeenCalledTimes(calls)
  expect(requests).toHaveLength(2)
})
it('keeps a missing request pending and never creates via recovery',async()=>{
  fail='lost'
  render(<Analysis target="fixture"/>)
  await authorize()
  fireEvent.click(start())
  fireEvent.click(await screen.findByText('按原请求查询'))
  await screen.findByText(/暂未查到原任务/)
  expect(start()).toBeDisabled()
  expect(requests).toHaveLength(2)
  expect(reads).toEqual([{action:'analyses',target:'fixture',key:requests[1]!.key}])
})
it('requires consent again after an expired quote and an empty keyed lookup',async()=>{
  const key=crypto.randomUUID()
  const intent={key,target:'fixture',kind:'demand',expiresAt:'2001-01-01T00:00:00Z'}
  localStorage.setItem(JSON.stringify(['zs-analysis','A','fixture']),JSON.stringify(intent))
  render(<Analysis target="fixture"/>)
  fireEvent.click(await screen.findByText('按原请求查询'))
  await screen.findByText(/原报价已过期/)
  expect(reads).toEqual([{action:'analyses',target:'fixture',key}])
  await authorize()
  expect(requests).toHaveLength(1)
  expect(requests[0]!.key).not.toBe(key)
})
it('clears a definitively refused request',async()=>{
  fail='reject'
  render(<Analysis target="fixture"/>)
  await authorize()
  fireEvent.click(start())
  await screen.findByText(/账户服务未就绪/)
  expect(screen.queryByText('按原请求查询')).toBeNull()
  expect(localStorage.getItem(JSON.stringify(['zs-analysis','A','fixture']))).toBeNull()
})

const storageKey=JSON.stringify(['zs-analysis','A','fixture'])
const task=(id:string,status:string)=>({id,status,reserved:20,settled:0,ruleVersion:'fixture'} as Task)
const refresh=()=>fireEvent.click(screen.getByText('刷新状态与原任务'))

it('pins the 21st pending analysis through refresh and reopen, until its exact terminal result',async()=>{
  const key=crypto.randomUUID()
  const intent={key,target:'fixture',kind:'demand',expiresAt:'2001-01-01T00:00:00Z'}
  localStorage.setItem(storageKey,JSON.stringify(intent))
  history=Array.from({length:20},(_,i)=>task('recent-'+i,'succeeded'))
  tasks=[task('original','pending_reconciliation')]
  const first=render(<Analysis target="fixture"/>)
  fireEvent.click(await screen.findByText('按原请求查询'))
  await waitFor(()=>expect(screen.getAllByRole('article')).toHaveLength(21))
  expect(screen.getByText(/original/)).toBeVisible()
  const saved=JSON.stringify({...intent,taskId:'original'})
  expect(localStorage.getItem(storageKey)).toBe(saved)
  refresh()
  await waitFor(()=>expect(reads).toHaveLength(2))
  expect(screen.getAllByRole('article')).toHaveLength(21)
  expect(screen.getByRole('checkbox')).toBeDisabled()
  first.unmount()
  render(<Analysis target="fixture"/>)
  await screen.findByText(/待核对（额度仍冻结）/)
  expect(screen.getAllByRole('article')).toHaveLength(21)
  expect(start()).toBeDisabled()
  tasks=[task('original','refunded')]
  refresh()
  await screen.findByText('已释放额度')
  expect(localStorage.getItem(storageKey)).toBeNull()
  expect(reads).toEqual(Array(4).fill({action:'analyses',target:'fixture',key}))
  await authorize()
  expect(requests[0]!.key).not.toBe(key)
})

it('retains an acknowledged submission outside the list only for the same owner and target',async()=>{
  history=[]
  const first=render(<Analysis target="fixture"/>)
  await authorize()
  fireEvent.click(start())
  await screen.findByText('请求取消')
  const saved=JSON.parse(localStorage.getItem(storageKey)!)
  expect(saved).toMatchObject({taskId:'original',key:requests[1]!.key})
  first.unmount()
  for(const [account,target] of [['B','fixture'],['A','another']] as const){
    owner=account
    const different=render(<Analysis target={target}/>)
    await waitFor(()=>expect(screen.getByRole('checkbox')).toBeEnabled())
    expect(screen.queryByText(/任务 original/)).toBeNull()
    expect(reads).toHaveLength(0)
    different.unmount()
  }
  render(<Analysis target="fixture"/>)
  await screen.findByText('请求取消')
  expect(reads).toEqual([{action:'analyses',target:'fixture',key:saved.key}])
  expect(start()).toBeDisabled()
  expect(requests).toHaveLength(2)
})

it.each(['offline','missing','wrong-id'])('keeps a confirmed key after expiry and a %s lookup',async failure=>{
  const intent={key:crypto.randomUUID(),target:'fixture',kind:'demand',taskId:'original',expiresAt:'2001-01-01T00:00:00Z'}
  localStorage.setItem(storageKey,JSON.stringify(intent))
  history=[]
  fail=failure
  if(failure==='wrong-id')tasks=[task('unrelated','succeeded')]
  render(<Analysis target="fixture"/>)
  await screen.findByText(/offline|未能确认原任务状态/)
  expect(screen.getByText(/任务 original/)).toBeVisible()
  expect(screen.queryByText(/unrelated/)).toBeNull()
  expect(screen.getByRole('checkbox')).toBeDisabled()
  expect(start()).toBeDisabled()
  expect(localStorage.getItem(storageKey)).toBe(JSON.stringify(intent))
  fail=''
  tasks=[task('original','cancelled')]
  refresh()
  await screen.findByText('已取消')
  expect(localStorage.getItem(storageKey)).toBeNull()
  expect(requests).toHaveLength(0)
})
