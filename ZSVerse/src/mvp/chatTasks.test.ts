import {expect,it,vi} from 'vitest'
import {invoke} from '@tauri-apps/api/core'
import {sendChat,stopChat,type ChatSend,type ImageConversation} from './imageChat'
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}))
const input=(sessionId:string):ChatSend=>({sessionId,text:'hello',intent:'chat',imageIds:[],constraints:''})
const result=(id:string):ImageConversation=>({id,title:'',updatedAt:'',messages:[]})
it('late cancel acknowledgement cannot release a new task after completion wins',async()=>{
 let finish!:(v:ImageConversation)=>void,ack!:()=>void
 vi.mocked(invoke).mockImplementation(cmd=>cmd==='image_chat_cancel'?new Promise<void>(r=>{ack=r}):new Promise<ImageConversation>(r=>{finish=r}))
 const first=sendChat(input('race'));const stopping=stopChat('race')
 finish(result('race'));await first
 const second=sendChat(input('race'));const finishSecond=finish
 ack();await stopping
 await expect(sendChat(input('race'))).rejects.toMatchObject({code:'MVP_GENERATION_BUSY'})
 finishSecond(result('race'));await second
})
it.each(['VISION_TIMEOUT','VISION_NETWORK','VISION_HTTP_ERROR'])('reject %s releases only the failed session and permits resend',async code=>{
 let otherFinish!:(v:ImageConversation)=>void
 vi.mocked(invoke).mockImplementation((_cmd,args)=>{
  const i=(args as {input:ChatSend}).input
  return i.sessionId==='other'?new Promise<ImageConversation>(r=>{otherFinish=r}):Promise.reject({code})
 })
 const other=sendChat(input('other'));await expect(sendChat(input('failed'))).rejects.toMatchObject({code})
 await expect(sendChat(input('other'))).rejects.toMatchObject({code:'MVP_GENERATION_BUSY'})
 vi.mocked(invoke).mockResolvedValue(result('failed'));await sendChat(input('failed'))
 otherFinish(result('other'));await other
})
