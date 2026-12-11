import {fireEvent,render,screen,waitFor} from '@testing-library/react'
import {beforeEach,expect,it,vi} from 'vitest'
import {invoke} from '@tauri-apps/api/core'
import {AccountEntry} from './AccountEntry'
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}))
beforeEach(()=>{vi.resetAllMocks();localStorage.setItem('studio-language','zh-CN')})
it('keeps phone login and registration discoverable when the SMS API is unavailable',async()=>{
 vi.mocked(invoke).mockImplementation(async(command)=>{
  if(command==='billing_phone')throw {httpStatus:404}
  return {status:'not_configured',cloudConfigured:true,testMode:false}
 })
 render(<AccountEntry wallet={null} openWallet={vi.fn()}/>)
 fireEvent.click(screen.getByRole('button',{name:'登录或注册'}))
 fireEvent.click(await screen.findByRole('button',{name:'手机验证码'}))
 expect(await screen.findByText('短信服务尚未启用，请使用邮箱。')).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'手机注册'}))
 expect(screen.getByText('手机号注册',{selector:'h2'})).toBeInTheDocument()
 expect(screen.queryByText('获取验证码')).not.toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'邮箱注册'}))
 expect(screen.getByRole('button',{name:'注册并登录'})).toBeInTheDocument()
})
it('header opens login and registration with password visibility and no client balance authority',async()=>{
 vi.mocked(invoke).mockResolvedValue({status:'not_configured',cloudConfigured:true,testMode:false})
 render(<AccountEntry wallet={null} openWallet={vi.fn()}/>);
 fireEvent.click(screen.getByRole('button',{name:'登录或注册'}));
 fireEvent.change(await screen.findByLabelText('登录邮箱'),{target:{value:'Seller@example.test'}})
 fireEvent.change(screen.getByLabelText('登录密码'),{target:{value:'synthetic-password'}})
 fireEvent.click(screen.getByRole('button',{name:'没有账户，去注册'}));
 fireEvent.click(screen.getByRole('button',{name:'注册并登录'}));
 await waitFor(()=>expect(invoke).toHaveBeenCalledWith('billing_connect_cloud',{email:'seller@example.test',password:'synthetic-password',register:true,rememberMe:false}))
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
