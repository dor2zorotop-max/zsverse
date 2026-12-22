import { act, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { WorkbenchBilling, useWorkbenchBilling } from './WorkbenchBilling'
import type { Snapshot } from './wallet'
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}))
it('no account snapshot never invents available or estimated credits',()=>{
 render(<WorkbenchBilling snapshot={null} operation="copywriting"/>);expect(screen.queryByText(/Credits/)).not.toBeInTheDocument()
})
it('insufficient credits uses server quote and does not create or recharge anything',()=>{
 vi.mocked(invoke).mockClear();const snapshot={credits:{available:3},catalog:{pricing:[{operation:'image_generation',reserve:10,successCharge:8}]}} as Snapshot
 render(<WorkbenchBilling snapshot={snapshot} operation="image_generation"/>);expect(screen.getByText(/可用 3 Credits.*预计冻结 10.*成功结算 8/)).toBeInTheDocument();expect(screen.getByText(/额度不足/)).toBeInTheDocument();expect(invoke).not.toHaveBeenCalled()
})
it('disconnected backend does not load a fake snapshot',async()=>{
 vi.mocked(invoke).mockClear();vi.mocked(invoke).mockResolvedValue({status:'not_configured',testMode:true})
 function Harness(){const s=useWorkbenchBilling('test');return <div>{s?'connected':'unconfigured'}</div>}
 render(<Harness/>);await screen.findByText('unconfigured');expect(invoke).toHaveBeenCalledWith('billing_status');expect(invoke).not.toHaveBeenCalledWith('billing_snapshot')
})


it('keeps the latest desktop balance through late responses, failure and focus recovery',async()=>{
 const entries={entries:[]}
 const snapshot=(available:number)=>({
  email:'fixture@example.test',status:'connected_cloud',testMode:false,
  credits:{available,frozen:0,consumed:0,expiringSoon:0},
  subscription:{},catalog:{products:[],pricing:[]},ledger:entries,orders:entries,
  tasks:entries,lottery:{},lotteryHistory:entries
 })
 let resolveOld!:(value:unknown)=>void
 const delayed=new Promise(resolve=>{resolveOld=resolve})
 let calls=0
 vi.mocked(invoke).mockImplementation(async command=>{
  if(command==='billing_status')return {status:'connected_cloud',testMode:false}
  if(command!=='billing_snapshot')throw Error('Unexpected call')
  calls++
  if(calls===1)return delayed
  if(calls===3)throw Error('offline')
  return snapshot(68)
 })
 function Balance(){
  const wallet=useWorkbenchBilling('workspace')
  return <div>{wallet?.credits.available??'unavailable'}</div>
 }
 const view=render(<Balance/>)
 await act(async()=>{window.dispatchEvent(new Event('billing-task-changed'))})
 await screen.findByText('68')
 await act(async()=>{resolveOld(snapshot(71))})
 expect(screen.getByText('68')).toBeInTheDocument()
 await act(async()=>{window.dispatchEvent(new Event('focus'))})
 await screen.findByText('unavailable')
 await act(async()=>{window.dispatchEvent(new Event('focus'))})
 await screen.findByText('68')
 view.unmount()
 await act(async()=>{window.dispatchEvent(new Event('focus'))})
 expect(calls).toBe(4)
})
