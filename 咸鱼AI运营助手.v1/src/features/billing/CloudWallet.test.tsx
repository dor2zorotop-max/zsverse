import {fireEvent,render,screen,waitFor} from '@testing-library/react'
import {beforeEach,expect,it,vi} from 'vitest'
import {invoke} from '@tauri-apps/api/core'
import {CreditsPanel} from './CreditsPanel'
import {checkedSnapshot, type Snapshot} from './wallet'
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}))
const wallet: Snapshot={status:'connected_cloud',testMode:false,email:'a@example.test',requestScope:'cloud-a',credits:{available:20,frozen:3,consumed:7,expiringSoon:0,expiringAt:null},subscription:{status:'none'},catalog:{products:[],pricing:[]},ledger:{entries:[]},orders:{entries:[]},tasks:{entries:[]},lottery:{available:false},lotteryHistory:{entries:[]}}
beforeEach(()=>vi.resetAllMocks())
it('cloud login sends credentials without a client origin, balance, role or user ID and displays server balance',async()=>{
 vi.mocked(invoke).mockImplementation(async c=>c==='billing_status'?{status:'not_configured',balance:null,paymentsEnabled:false,testMode:false,cloudConfigured:true}:c==='billing_snapshot'?structuredClone(wallet):c==='billing_wallet_request'?{entries:[],total:0,enabled:false,catalog:[]}:{} )
 render(<CreditsPanel/>);
 fireEvent.change(await screen.findByLabelText('账户邮箱'),{target:{value:'a@example.test'}})
 fireEvent.change(screen.getByLabelText('账户密码'),{target:{value:'synthetic-password'}})
 fireEvent.click(screen.getByRole('button',{name:'登录账户'}))
 await screen.findByRole('region',{name:'Credits 钱包'})
 expect(invoke).toHaveBeenCalledWith('billing_connect_cloud',{email:'a@example.test',password:'synthetic-password',register:false})
 expect(screen.getByText('可用 Credits').parentElement).toHaveTextContent('20.0')
 expect(screen.getByText('预占冻结中').parentElement).toHaveTextContent('3.0')
 expect(screen.queryByText(/已连接：a@example.test/)).not.toBeInTheDocument()
 expect(screen.getByText('Credits 资产总览')).toBeInTheDocument()
 expect(screen.getByRole('radio',{name:'余额',checked:true})).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'立即充值'}))
 expect(screen.getByRole('radio',{name:'充值',checked:true})).toBeInTheDocument()
 await waitFor(()=>expect(invoke).toHaveBeenCalledWith('billing_wallet_request',{input:{action:'now_pay_overview'}}))
 expect(screen.queryByRole('button',{name:'执行测试支付'})).not.toBeInTheDocument()
 fireEvent.click(screen.getByRole('radio',{name:'订单'}))
 await waitFor(()=>expect(invoke).toHaveBeenCalledWith('billing_wallet_request',{input:{action:'orders',offset:0}}))
 fireEvent.click(screen.getByRole('radio',{name:'使用记录'}))
 await screen.findByRole('button',{name:/查\s*询/})
 expect(invoke).toHaveBeenCalledWith('billing_wallet_request',{input:expect.objectContaining({action:'records',section:'tasks'})})
 fireEvent.click(screen.getByRole('radio',{name:'抽奖活动'}))
 expect(await screen.findByRole('heading',{name:'抽奖活动'})).toBeInTheDocument()
})
it('rejects cloud snapshots carrying test-mode flags or invalid balances',()=>{
 expect(checkedSnapshot(wallet).credits.available).toBe(20)
 expect(()=>checkedSnapshot({...wallet,testMode:true})).toThrow()
 expect(()=>checkedSnapshot({...wallet,credits:{...wallet.credits,available:-1}})).toThrow()
})
