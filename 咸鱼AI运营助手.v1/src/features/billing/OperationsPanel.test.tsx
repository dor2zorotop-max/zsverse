import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { OperationsPanel } from './OperationsPanel'
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}))
beforeEach(()=>vi.clearAllMocks())
it('requires reauthentication and confirmation, sends server configuration and audit reason',async()=>{
 vi.mocked(invoke).mockImplementation(async(_cmd,args)=>{const input=(args as {input:{action:string}}).input;return input.action==='reauth'?{token:'synthetic-reauth'}:input.action==='change'?{saved:true}:{models:[{operation:'image_generation',model:'gpt-image-2',enabled:true,estimate_micros:10000,task_max_micros:40000,price_version:'fixture-v1',evidence:'local fixture'}]}})
 render(<OperationsPanel/>);fireEvent.click(await screen.findByRole('button',{name:'修改配置'}))
 expect(screen.getByRole('button',{name:'确认保存配置'})).toBeDisabled()
 fireEvent.change(screen.getByLabelText('管理员再次验证'),{target:{value:'synthetic-password'}})
 fireEvent.click(screen.getByRole('button',{name:'验证管理权限'}));await screen.findByText('管理授权有效期5分钟')
 fireEvent.change(screen.getByLabelText('estimateMicros'),{target:{value:'12000'}})
 fireEvent.change(screen.getByLabelText('变更依据'),{target:{value:'isolated test configuration'}})
 fireEvent.click(screen.getByLabelText('已核对修改，将保存审计记录'));fireEvent.click(screen.getByRole('button',{name:'确认保存配置'}))
 await waitFor(()=>expect(invoke).toHaveBeenCalledWith('billing_admin_request',{input:expect.objectContaining({action:'change',kind:'model',id:'image_generation',reauth:'synthetic-reauth',reason:'isolated test configuration',value:expect.objectContaining({estimateMicros:12000})})}))
 expect(screen.getByLabelText('管理员再次验证')).toHaveValue('')
})
it('shows denied server errors without pretending configuration saved',async()=>{
 vi.mocked(invoke).mockRejectedValue(new Error('permission denied'));render(<OperationsPanel/>);expect(await screen.findByRole('alert')).toHaveTextContent('permission denied');expect(screen.queryByRole('button',{name:'修改配置'})).not.toBeInTheDocument()
})
it('creates a new pricing version and keeps unknown costs distinct from test revenue',async()=>{
 vi.mocked(invoke).mockImplementation(async(_cmd,args)=>{const input=(args as {input:{action:string}}).input;return input.action==='reauth'?{token:'synthetic-reauth'}:input.action==='change'?{saved:true}:{pricing:[{version:'historic-v1',operation:'text_chat',reserve:10,success_charge:8}],finance:{liveCalls:0,liveCallsWithUnknownCost:0,testOrderAmountMinor:1000}}})
 render(<OperationsPanel/>);await screen.findByLabelText('财务概览')
 expect(screen.getByText(/真实收入与毛利尚不可核算/)).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'功能计价'}));fireEvent.click(screen.getByRole('button',{name:'修改配置'}))
 fireEvent.change(screen.getByLabelText('管理员再次验证'),{target:{value:'synthetic-password'}})
 fireEvent.click(screen.getByRole('button',{name:'验证管理权限'}));await screen.findByText('管理授权有效期5分钟')
 fireEvent.change(screen.getByLabelText('newVersion'),{target:{value:'new-v2'}})
 fireEvent.change(screen.getByLabelText('reserve'),{target:{value:'12'}})
 fireEvent.change(screen.getByLabelText('变更依据'),{target:{value:'isolated pricing test'}})
 fireEvent.click(screen.getByLabelText('已核对修改，将保存审计记录'));fireEvent.click(screen.getByRole('button',{name:'确认保存配置'}))
 await waitFor(()=>expect(invoke).toHaveBeenCalledWith('billing_admin_request',{input:expect.objectContaining({action:'change',kind:'pricing',id:'historic-v1',value:{newVersion:'new-v2',reserve:12,successCharge:8}})}))
})
