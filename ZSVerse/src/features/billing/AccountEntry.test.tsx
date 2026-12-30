import {fireEvent,render,screen,waitFor} from '@testing-library/react'
import {beforeEach,expect,it,vi} from 'vitest'
import {invoke} from '@tauri-apps/api/core'
import {AccountEntry} from './AccountEntry'
import type {Snapshot} from './wallet'
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}))
beforeEach(()=>{vi.resetAllMocks();localStorage.setItem('studio-language','zh-CN')})
it('connects a tester through native login and reloads the connected identity', async () => {
 let connected = false
 vi.mocked(invoke).mockImplementation(async command => {
  if (command === 'billing_admin_test_login') connected = true
  if (command === 'billing_account_request') return {id:'tester', displayName:'管理员内测', email:'test@internal.invalid'}
  return {status:connected ? 'connected_cloud' : 'not_configured', cloudConfigured:true, testMode:false}
 })
 const authenticated = vi.fn()
 render(<AccountEntry wallet={null} openWallet={vi.fn()} requireLogin onAuthenticated={authenticated} />)
 fireEvent.click(await screen.findByRole('button', {name:'管理员内测'}))
 fireEvent.change(screen.getByLabelText('内测码'), {target:{value:'fixture-code'}})
 fireEvent.click(screen.getByRole('checkbox'))
 fireEvent.click(screen.getByRole('button', {name:'登录测试账户'}))
 await waitFor(() => expect(authenticated).toHaveBeenLastCalledWith(true))
 expect(invoke).toHaveBeenCalledWith('billing_admin_test_login', {code:'fixture-code', rememberMe:true})
 expect(invoke).not.toHaveBeenCalledWith('billing_connect_cloud', expect.anything())
 expect(JSON.stringify(localStorage)).not.toContain('fixture-code')
})
it('removes phone SMS login and exposes admin testing alongside email registration (#1)',async()=>{
 vi.mocked(invoke).mockImplementation(async()=>{
  return {status:'not_configured',cloudConfigured:true,testMode:false}
 })
 render(<AccountEntry wallet={null} openWallet={vi.fn()}/>)
 fireEvent.click(screen.getByRole('button',{name:'登录或注册'}))
 expect(screen.queryByRole('button',{name:'手机验证码'})).not.toBeInTheDocument()
 fireEvent.click(await screen.findByRole('button',{name:'管理员内测'}))
 expect(screen.getByLabelText('内测码')).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'返回普通登录'}))
 fireEvent.click(screen.getByRole('button',{name:'没有账户，去注册'}))
 expect(screen.getByRole('button',{name:'注册并登录'})).toBeInTheDocument()
})
it('header opens login and registration with password visibility and no client balance authority',async()=>{
 vi.mocked(invoke).mockImplementation(async(name,args)=>{
  if(name==='billing_email' && (args as {input:{action:string}}).input.action==='registration_policy')return {enabled:false}
  return {status:'not_configured',cloudConfigured:true,testMode:false}
 })
 render(<AccountEntry wallet={null} openWallet={vi.fn()}/>);
 fireEvent.click(screen.getByRole('button',{name:'登录或注册'}));
 fireEvent.change(await screen.findByLabelText('登录邮箱'),{target:{value:'Seller@example.test'}})
 fireEvent.change(screen.getByLabelText('登录密码'),{target:{value:'synthetic-password'}})
 fireEvent.click(screen.getByRole('button',{name:'没有账户，去注册'}));
 fireEvent.change(screen.getByLabelText('昵称'),{target:{value:'星河掌柜'}});
 fireEvent.click(screen.getByRole('button',{name:'注册并登录'}));
 await waitFor(()=>expect(invoke).toHaveBeenCalledWith('billing_connect_cloud',{email:'seller@example.test',password:'synthetic-password',register:true,displayName:'星河掌柜',rememberMe:false,receipt:undefined}))
 expect(invoke).toHaveBeenCalledWith('billing_email',{input:{action:'registration_policy'}})
})
it('opens the desktop wallet once from the signed-in UUID and hides another wallet',async()=>{
 const email='seller@example.test'
 vi.mocked(invoke).mockImplementation(async(name,args)=>{
  if(name==='billing_status')return {status:'connected_cloud',cloudConfigured:true,testMode:false}
  if(name==='billing_account_request' && (args as {input:{action:string}}).input.action==='profile')
   return {id:'a',email,role:'user',displayName:'Seller',mustChangePassword:false}
  return {}
 })
 const openWallet=vi.fn()
 const wallet={userId:'a',email,testMode:false,credits:{available:37}} as unknown as Snapshot
 const view=render(<AccountEntry wallet={wallet} openWallet={openWallet}/>)
 fireEvent.click(await screen.findByRole('button',{name:'37 Credits'}))
 expect(screen.getAllByText(/37 Credits/)).toHaveLength(1)
 expect(openWallet).toHaveBeenCalledExactlyOnceWith('钱包')
 const stale={...wallet,userId:'b'}
 view.rerender(<AccountEntry wallet={stale} openWallet={openWallet}/>)
 expect(screen.queryByText(/37 Credits/)).toBeNull()
 expect(screen.getByRole('button',{name:'额度待刷新'})).toBeVisible()
})
it('temporary account must change password and never receives a fabricated balance',async()=>{
 vi.mocked(invoke).mockImplementation(async(name,args)=>name==='billing_status'?{status:'connected_cloud',cloudConfigured:true,testMode:false}:(args as {input:{action:string}})?.input.action==='profile'?{id:'a',email:'a@example.test',role:'user',displayName:'',mustChangePassword:true}:{ok:true})
 render(<AccountEntry wallet={null} openWallet={vi.fn()}/>);
 await screen.findByText('请先修改临时密码');expect(screen.queryByText(/\d+ Credits/)).not.toBeInTheDocument()
 fireEvent.change(screen.getByLabelText('当前或临时密码'),{target:{value:'temporary-password'}})
 fireEvent.change(screen.getByLabelText('新密码'),{target:{value:'new-secure-password'}})
 fireEvent.change(screen.getByLabelText('确认新密码'),{target:{value:'mismatched'}})
 fireEvent.click(screen.getByRole('button',{name:'修改密码并重新登录'}));await screen.findByText('两次新密码不一致。')
 expect(invoke).not.toHaveBeenCalledWith('billing_account_request',{input:{action:'change_password',current_password:'temporary-password',new_password:'new-secure-password'}})
 fireEvent.change(screen.getByLabelText('确认新密码'),{target:{value:'new-secure-password'}})
 fireEvent.click(screen.getByRole('button',{name:'修改密码并重新登录'}));await waitFor(()=>expect(invoke).toHaveBeenCalledWith('billing_account_request',{input:{action:'change_password',current_password:'temporary-password',new_password:'new-secure-password'}}))
})


it('disconnects once through the account menu and removes the previous balance',async()=>{
 let connected=true
 vi.mocked(invoke).mockImplementation(async(name,args)=>{
  if(name==='billing_disconnect'){connected=false;return}
  if(name==='billing_status')return {status:connected?'connected_cloud':'not_configured',cloudConfigured:true,testMode:false}
  if(name==='billing_account_request' && (args as {input:{action:string}}).input.action==='profile' && connected)
   return {id:'a',email:'seller@example.test',role:'user',displayName:'Seller',mustChangePassword:false}
  return {}
 })
 const wallet={userId:'a',testMode:false,credits:{available:37}} as unknown as Snapshot
 render(<AccountEntry wallet={wallet} openWallet={vi.fn()}/>)
 await screen.findByRole('button',{name:'37 Credits'})
 fireEvent.click(screen.getByRole('button',{name:'个人账户'}))
 fireEvent.click(await screen.findByText('退出登录'))
 await screen.findByRole('button',{name:'登录或注册'})
 expect(screen.queryByText(/37 Credits/)).toBeNull()
 expect(vi.mocked(invoke).mock.calls.filter(([command])=>command==='billing_disconnect')).toHaveLength(1)
})


it('retries desktop email status without sending a code',async()=>{
 const actions:string[]=[]
 vi.mocked(invoke).mockImplementation(async(command,args)=>{
  if(command==='billing_email'){
   actions.push((args as {input:{action:string}}).input.action)
   if(actions.length===1)throw {httpStatus:503}
   return {enabled:true,zh:true}
  }
  return {status:'not_configured',cloudConfigured:true,testMode:false}
 })
 render(<AccountEntry wallet={null} openWallet={vi.fn()}/>)
 fireEvent.click(screen.getByRole('button',{name:'登录或注册'}))
 fireEvent.change(await screen.findByLabelText('登录邮箱'),{target:{value:'qa@example.test'}})
 fireEvent.click(await screen.findByText('邮件服务状态加载失败，点击重试'))
 await screen.findByText('通过邮箱找回密码')
 expect(actions).toEqual(['status','status'])
})
