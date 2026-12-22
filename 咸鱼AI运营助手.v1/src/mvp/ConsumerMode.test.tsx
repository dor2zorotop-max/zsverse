import { quoteFields } from '../test/quote'
import ImageWorkbench from './ImageWorkbench'
import {selectOption} from '../test/selectOption'
import {fireEvent,render,screen,waitFor} from '@testing-library/react'
import {it,expect,vi} from 'vitest'
import {invoke} from '@tauri-apps/api/core'
import MvpApp from './MvpApp'
vi.mock('../appMode',()=>({PERSONAL_API:false,MODE_LABEL:'发行候选',APP_VERSION:'v1.14.1-precloud-release'}))
vi.mock('@tauri-apps/plugin-dialog',()=>({open:vi.fn(async()=> 'D:/test.png')}))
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
 expect(screen.queryByRole('button',{name:'账户设置'})).not.toBeInTheDocument()
 expect(screen.queryByRole('button',{name:'总览'})).not.toBeInTheDocument()
 expect(screen.queryByRole('button',{name:'Credits 钱包'})).not.toBeInTheDocument()
 expect(screen.queryByLabelText('创作主题')).not.toBeInTheDocument()
 expect(screen.queryByLabelText('创作服务')).not.toBeInTheDocument()
 expect(screen.queryByLabelText('API 密钥')).not.toBeInTheDocument()
 expect(screen.queryByLabelText('隔离测试后端')).not.toBeInTheDocument()
 expect(vi.mocked(invoke).mock.calls.every(([c])=>!['mvp_status','mvp_generate','billing_connect_test','billing_wallet_request'].includes(c))).toBe(true)
})


it('isolates consumer Image Studio and forwards generation and edit options',async()=>{
 const send=vi.fn()
 vi.mocked(invoke).mockImplementation(async(command,args)=>{
  switch(command){
   case 'billing_status':return {status:'connected_cloud',testMode:false}
   case 'billing_snapshot':return {status:'connected_cloud',email:'test@example.invalid',requestScope:'q'.repeat(64),testMode:false,
     credits:{available:100,frozen:0,consumed:0,expiringSoon:0},subscription:{status:'none'},catalog:{products:[],pricing:[]},
     tasks:{entries:[]},ledger:{entries:[]},orders:{entries:[]},lottery:{},lotteryHistory:{entries:[]}}
   case 'billing_wallet_request':return {...quoteFields(20),operation:(args as {input:{operation:string}}).input.operation,ruleVersion:'fixture',enabled:true,source:'ledger',availableCredits:100,reserve:20,blockedReason:null}
   case 'image_chat_list':return []
   case 'image_chat_create':return {id:'image-chat:studio:test',messages:[],title:''}
   case 'image_chat_vision_capability':
   case 'mvp_image_capability':return {available:true,channelId:'managed',model:'fixture',configToken:'managed'}
   case 'reference_file_preview':return 'data:image/png;base64,AA=='
   case 'list_images':return []
   case 'image_chat_send':send(args);return null
   default:throw Error(command)
  }
 })
 render(<ImageWorkbench imageStudio onSettings={vi.fn()}/>)
 await screen.findByText('描述你想生成的图片')
 expect(screen.queryByLabelText('历史对话')).toBeNull()
 expect(screen.queryByText('新建聊天')).toBeNull()
 expect(invoke).toHaveBeenCalledWith('image_chat_list',{imageStudio:true})
 await selectOption(screen.getByLabelText('比例'),'3:4')
 await selectOption(screen.getByLabelText('数量'),'2')
 const sendPrompt=async(text:string)=>{
  fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:text}})
  await waitFor(()=>expect(screen.getByRole('button',{name:'发送'})).toBeEnabled(),{timeout:4000})
  fireEvent.click(screen.getByRole('button',{name:'发送'}))
 }
 await sendPrompt('白色背景的茶杯')
 await waitFor(()=>expect(send).toHaveBeenCalledTimes(1))
 expect(invoke).toHaveBeenCalledWith('image_chat_create',{imageStudio:true})
 expect(send.mock.calls[0]?.[0].input).toMatchObject({intent:'text',generation:{options:{aspect:'3:4',quality:'high',count:2}}})
 fireEvent.click(screen.getByRole('button',{name:'上传参考图'}))
 await screen.findByText('图片编辑')
 await sendPrompt('将杯子换成蓝色')
 await waitFor(()=>expect(send).toHaveBeenCalledTimes(2))
 expect(send.mock.calls[1]?.[0].input).toMatchObject({intent:'edit',attachmentPaths:['D:/test.png'],generation:{options:{aspect:'3:4',count:1,edit:true}}})
}, 15000)
