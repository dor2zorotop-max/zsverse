import {render,screen} from '@testing-library/react'
import {it,expect,vi} from 'vitest'
import {invoke} from '@tauri-apps/api/core'
import MvpApp from './MvpApp'
vi.mock('../appMode',()=>({PERSONAL_API:false,MODE_LABEL:'发行候选',APP_VERSION:'v1.14.1-precloud-release'}))
vi.mock('@tauri-apps/api/event',()=>({listen:vi.fn(async()=>()=>{})}))
vi.mock('@tauri-apps/api/core',async()=>({...await vi.importActual('@tauri-apps/api/core'),invoke:vi.fn(async(c:string)=>{
 if(c==='billing_status')return {status:'not_configured',balance:null,paymentsEnabled:false,testMode:false}
 if(['list_images','mvp_list_discovery_selections'].includes(c))return []
 throw Error('Unexpected IPC '+c)
})}))
it('requires a real session before entering the consumer workspace',async()=>{
 render(<MvpApp/>)
 expect(await screen.findByRole('heading',{name:'登录账户'})).toBeInTheDocument()
 expect(screen.getByLabelText('登录邮箱')).toBeInTheDocument()
 expect(screen.getByRole('button',{name:'账户设置'})).toBeDisabled()
 expect(screen.queryByRole('button',{name:'总览'})).not.toBeInTheDocument()
 expect(screen.getByRole('button',{name:'Credits 钱包'})).toBeDisabled()
 expect(screen.queryByLabelText('创作主题')).not.toBeInTheDocument()
 expect(screen.queryByLabelText('创作服务')).not.toBeInTheDocument()
 expect(screen.queryByLabelText('API 密钥')).not.toBeInTheDocument()
 expect(screen.queryByLabelText('隔离测试后端')).not.toBeInTheDocument()
 expect(vi.mocked(invoke).mock.calls.every(([c])=>!['mvp_status','mvp_generate','billing_connect_test','billing_wallet_request'].includes(c))).toBe(true)
})
