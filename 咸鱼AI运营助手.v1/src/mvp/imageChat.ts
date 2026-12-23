import {invoke} from '@tauri-apps/api/core'
import {useSyncExternalStore} from 'react'
import {imagesChanged} from './imageWorkflow'
import {notify} from './toast'
import {libraryError,libraryApi} from './libraryApi'
import {tx} from './locale'
export type ImageMessage={id:string;role:'user'|'assistant';createdAt:string;text:string;status:string;imageIds:string[];selectedImageId?:string|null;intent:string;error?:unknown;context?:string|null;constraints?:string;version?:number;requestId?:string;replyTo?:string;replacesMessageId?:string;requestedCount?:number;requestedAspect?:string;requestedQuality?:'low'|'medium'|'high'}
export type ImageConversation={id:string;title:string;updatedAt:string;messages:ImageMessage[]}
export type ChatSend={quoteId?:string;sessionId:string;text:string;intent:'text'|'local'|'reference'|'edit'|'vision'|'chat';requestId?:string;replacesMessageId?:string;attachmentPaths?:string[];attachmentIds?:string[];pastedImage?:string;vision?:{confirmed:boolean;configToken:string};imageIds:string[];selectedImageId?:string;constraints:string;generation?:Parameters<typeof libraryApi.generateImage>[0]|null}
export type VisionCapability={available:boolean;model:string;endpoint:string;configToken:string}
export const chatApi={
 visionCapability:()=>invoke<VisionCapability>('image_chat_vision_capability'),
 list:(imageStudio=false)=>invoke<ImageConversation[]>('image_chat_list',{imageStudio}),
 create:(imageStudio=false)=>invoke<ImageConversation>('image_chat_create',{imageStudio}),
 rename:(id:string,title:string)=>invoke<void>('image_chat_rename',{id,title}),delete:(id:string)=>invoke<void>('image_chat_delete',{id}),
 cancel:(sessionId:string,requestId:string)=>invoke<void>('image_chat_cancel',{sessionId,requestId}),
 send:({quoteId,...input}:ChatSend)=>invoke<ImageConversation>('image_chat_send',{input,...(quoteId?{quoteId}:{})}),
}
let pending:string[]=[]
const listeners=new Set<()=>void>()
const subscribe=(fn:()=>void)=>{listeners.add(fn);return()=>{listeners.delete(fn)}}
const snapshot=()=>pending
const emit=()=>{for(const f of listeners)f();window.dispatchEvent(new Event('image-chats-changed'))}
export const useChatTasks=()=>useSyncExternalStore(subscribe,snapshot,snapshot)
const activeRequests=new Map<string,{id:string;stop:()=>void;cancelling?:Promise<void>}>()
export async function stopChat(sessionId:string){
 const task=activeRequests.get(sessionId);if(!task)return
 // Coalesce repeated clicks; an old cancel acknowledgement cannot release a new request.
 if(!task.cancelling)task.cancelling=chatApi.cancel(sessionId,task.id).then(()=>{
  if(activeRequests.get(sessionId)===task){activeRequests.delete(sessionId);pending=pending.filter(id=>id!==sessionId);task.stop();emit()}
 }).catch(e=>{task.cancelling=undefined;throw e})
 await task.cancelling
}
export async function sendChat(input:ChatSend){
 if(pending.includes(input.sessionId))throw {code:'MVP_GENERATION_BUSY'}
 const id=crypto.randomUUID();input={...input,requestId:id}
 let stop!:()=>void
 const stopped=new Promise<null>(resolve=>{stop=()=>resolve(null)})
 const task={id,stop};activeRequests.set(input.sessionId,task)
 pending=[...pending,input.sessionId];emit()
 try{
  const chat=await Promise.race([chatApi.send(input),stopped]);if(!chat||activeRequests.get(input.sessionId)!==task)return null
  imagesChanged();const last=chat.messages.at(-1)
  if(last?.status==='error')notify(libraryError(last.error),'error')
  else if(last?.status==='local')notify(tx('图片已保存到对话'))
  else if(last?.status==='success' && last.role==='assistant'){
   if(last.intent==='vision'||last.intent==='chat')notify(tx('回答已保存'))
   else if(last.imageIds.length)notify(tx('图片生成完成'))
   else notify(tx('当前任务状态待确认，请查看原任务。'),'warning')
  }else if(last?.status!=='cancelled')notify(tx('当前任务状态待确认，请查看原任务。'),'warning')
  return chat
 }catch(e){if(activeRequests.get(input.sessionId)===task){notify(libraryError(e),'error');throw e}return null}
 finally{window.dispatchEvent(new Event('billing-task-changed'));if(activeRequests.get(input.sessionId)===task){activeRequests.delete(input.sessionId);pending=pending.filter(id=>id!==input.sessionId);emit()}}
}
// Explicit commands only. Ambiguous prose stays in chat; a mode selector can override.
export function routeMessage(text:string,hasImage:boolean,hasAttachment=false):ChatSend['intent']{
 if(/^(你好|您好|早上好|晚上好|谢谢|hi|hello|thanks)[！!。，,.?？\s]*$/i.test(text.trim()))return 'chat'
 // Classify the requested deliverable before inspecting scene instructions.
 // Prompt-writing requests may quote a complete generation/edit command.
 const clause=text.trim().split(/[，,。.!！?？;；\n]/,1)[0]??''
 const promptWork=/(优化|润色|改写|翻译|解释|修改|完善|编写|写|整理|分析|评估)[^，,。.!！?？;；\n]*(提示词|prompt)|(?:提示词|prompt)\s*[:：]|(?:的|份|段|个)\s*(?:生图)?提示词|(?:建议|推荐)参数|(?:只要|只输出|仅输出).*(?:文字|文本|提示词)|(?:不要|别|不需要)(?:直接)?(?:生成|画)(?:图片|图|照片)|\b(?:write|optimize|improve|rewrite|translate|explain)\b.*\bprompt\b/i.test(clause)
 if(promptWork||/^(?:请问|请|帮我|我想知道|告诉我)?\s*(?:怎么|如何|怎样|能否|是否|how\b)/i.test(clause))return 'chat'
 // No 20-character distance cap: descriptions may precede 写真/肖像/商品图.
 // A first-clause creation command takes priority over edits described in the scene.
 if(/(?:生成|画|绘制|制作|create\b|generate\b|draw\b)[^，,。.!！?？;；\n]*(?:图|照片|写真|肖像|海报|壁纸|image\b|picture\b|photo\b|portrait\b|illustration\b)/i.test(clause)
  || /(?:生成|画|绘制|制作)\s*(?:[一二两三四五六1-6]|几)\s*张/u.test(clause))return hasAttachment?'edit':'text'
 const hypothetical=/(怎么|如何|描述|应该|建议|如果|how|describe)/i.test(text)
 const edit=/(去掉|去除|移除|删除|替换|换掉|修改|改成|改为|换成|换为|编辑|remove|replace|edit|change)/i.test(text)
 if(edit&&!hypothetical&&(/(图|照片|衣|服|裙|包|颜色|背景|人物|女人|男人|姿势|左边|右边|image|photo|color|person)/i.test(text)||hasImage))return 'edit'
 const visual=/(这张|这件|图中|图里|图片|照片|刚才.*(颜色|背景)|识别.*字|再描述.*(背景|光线)|this (image|photo)|in the (image|photo))/i.test(text)
 const visualQuestion=/(?:这张|图中|图里|图片|照片|this (?:image|photo)).*(?:是什么|什么内容|描述|分析|颜色)|(?:描述|分析|看看|识别|describe|analy[sz]e).*(?:这张|图片|照片|image|photo)/i.test(text)
 return hasAttachment||visualQuestion||(hasImage&&visual)?'vision':'chat'
}

// Count pictures, never people/objects inside a picture. Explicit prompt count wins.
export function billableOperation(intent:ChatSend['intent']):string|null {
 return ({chat:'text_chat',text:'image_generation',vision:'vision',edit:'image_edit'} as Record<string,string>)[intent]??null
}

export function imageCount(text:string,fallback=1):number{
 const values=[...text.matchAll(/([+-]?\d+(?:\.\d+)?|[零一二两三四五六七八九十百]+)\s*张/g)].map(m=>{
  const cn:Record<string,number>={零:0,一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10}
  return cn[m[1]!]??Number(m[1])
 })
 const words:Record<string,number>={one:1,two:2,three:3,four:4,five:5,six:6}
 for(const match of text.matchAll(/(?:^|\s)([+-]?\d+(?:\.\d+)?|one|two|three|four|five|six)\s+(?:separate\s+)?(?:images?|pictures?|photos?|portraits?|illustrations?)\b/gi)){
  const word=match[1]!.toLowerCase()
  values.push(words[word]??Number(word))
 }
 const count=values[0]??fallback
 if(!Number.isInteger(count)||count<1||count>6||values.some(v=>v!==count))throw {code:'IMAGE_COUNT_INVALID'}
 return count
}

// An explicit picture ratio wins over the dropdown. Never silently map unsupported ratios.
export function imageAspect(text:string,fallback='1:1'):string{
 const values=[...text.matchAll(/(?:横竖比|宽高比|长宽比|比例|aspect\s*ratio|ratio)\s*[为是=:：]?\s*(\d+)\s*[:：/比]\s*(\d+)|(?<![\d:：])(\d+)\s*[:：]\s*(\d+)(?![\d:：])/gi)].map(m=>`${Number(m[1]??m[3])}:${Number(m[2]??m[4])}`)
 const aspect=values[0]??fallback
 if(!['1:1','3:4','4:3','9:16','16:9'].includes(aspect)||values.some(v=>v!==aspect))throw {code:'IMAGE_ASPECT_INVALID'}
 return aspect
}

export const IMAGE_GENERATION_QUALITY = 'high' as const

export function assistantImageOptions(prompt:string, single:boolean){
 try{
  const count=imageCount(prompt)
  if(count>(single?1:4))return null
  return {count,size:imageSize(imageAspect(prompt))}
 }catch{
  return null
 }
}

export function generationDefaults(chat?:ImageConversation,preferences?:{count:number;aspect:string}|null){
 const last=chat?.messages.filter(m=>m.role==='user'&&m.intent==='text').at(-1)
 const count=last?.requestedCount??preferences?.count??1
 const aspect=last?.requestedAspect??preferences?.aspect??'1:1'
 return {count:Number.isInteger(count)&&count>=1&&count<=6?count:1,aspect:['1:1','3:4','4:3','9:16','16:9'].includes(aspect)?aspect:'1:1'}
}

// Mirrors the backend's validated Images size mapping.
export function imageSize(aspect:string):string {
 const sizes:Record<string,string>={'1:1':'1024x1024','3:4':'1152x1536','4:3':'1536x1152','9:16':'864x1536','16:9':'1536x864'}
 return sizes[aspect]??''
}
