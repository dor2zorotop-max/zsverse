import {fireEvent,render,screen,waitFor} from '@testing-library/react'
import {beforeEach,expect,it,vi} from 'vitest'
import {invoke} from '@tauri-apps/api/core'
import {CreditsPanel} from './CreditsPanel'
import {checkedSnapshot, type Snapshot} from './wallet'
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}))
const wallet: Snapshot={status:'connected_cloud',testMode:false,email:'a@example.test',requestScope:'cloud-a',credits:{available:20,frozen:3,consumed:7,expiringSoon:0,expiringAt:null},subscription:{status:'none'},catalog:{products:[],pricing:[]},ledger:{entries:[]},orders:{entries:[]},tasks:{entries:[]},lottery:{available:false},lotteryHistory:{entries:[]}}
beforeEach(()=>vi.resetAllMocks())
it('cloud login sends credentials without a client origin, balance, role or user ID and displays server balance',async()=>{
 vi.mocked(invoke).mockImplementation(async c=>c==='billing_status'?{status:'not_configured',balance:null,paymentsEnabled:false,testMode:false,cloudConfigured:true}:c==='billing_snapshot'?structuredClone(wallet):{})
 render(<CreditsPanel/>);
 fireEvent.change(await screen.findByLabelText('账户邮箱'),{target:{value:'a@example.test'}})
 fireEvent.change(screen.getByLabelText('账户密码'),{target:{value:'synthetic-password'}})
 fireEvent.click(screen.getByRole('button',{name:'登录账户'}))
 await screen.findByText('已连接：a@example.test')
 expect(invoke).toHaveBeenCalledWith('billing_connect_cloud',{email:'a@example.test',password:'synthetic-password',register:false})
 expect(screen.getByText('20')).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'充值与订阅'}))
 expect(screen.getByText('正式购买暂未开放，不会创建模拟支付订单。')).toBeInTheDocument()
 expect(screen.queryByRole('button',{name:'执行测试支付'})).not.toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'退出登录'}))
 await waitFor(()=>expect(screen.queryByText('20')).not.toBeInTheDocument())
 expect(invoke).toHaveBeenCalledWith('billing_disconnect')
})
it('rejects cloud snapshots carrying test-mode flags or invalid balances',()=>{
 expect(checkedSnapshot(wallet).credits.available).toBe(20)
 expect(()=>checkedSnapshot({...wallet,testMode:true})).toThrow()
 expect(()=>checkedSnapshot({...wallet,credits:{...wallet.credits,available:-1}})).toThrow()
})
