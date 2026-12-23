import { quoteFields } from '../test/quote'
import {act,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import {beforeEach,expect,it,vi} from 'vitest'
import {invoke} from '@tauri-apps/api/core'
import ImageWorkbench from './ImageWorkbench'
import Toast from './ToastViewport'
import {dismissToast} from './toast'
import {selectOption} from '../test/selectOption'
import type {LibraryImage} from './libraryApi'
import type {ChatSend,ImageConversation} from './imageChat'
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}))
vi.mock('@tauri-apps/plugin-dialog',()=>({open:vi.fn(),save:vi.fn()}))
const pickChatAttachments = vi.fn()
const imageFile = (name: string) => ({name, path: 'D:/' + name, contentType: 'image/png', data:btoa(name)})
const textFile = (name: string) => ({name, contentType: 'application/octet-stream', data:btoa('Reference: 1100')})
let images:LibraryImage[],chats:ImageConversation[],sequence:number
const img=(id:string):LibraryImage=>({id,name:`${id}.png`,createdAt:'2026-10-26T00:00:00Z',sizeBytes:100,missing:false,draftIds:[],metadata:{source:'ai',purpose:'reference',prompt:'产品照'}})
function complete(input:ChatSend){if(input.attachmentPaths?.length){input={...input,imageIds:['reference']};if(!images.some(i=>i.id==='reference'))images.push({...img('reference'),metadata:{source:'imported',purpose:'reference',prompt:''}})}const c=chats.find(c=>c.id===input.sessionId)!;const id=`result-${++sequence}`;const resultIds=input.intent==='text'?Array.from({length:input.generation?.options?.count??1},(_,i)=>`${id}-${i}`):input.intent==='edit'?[id]:[];for(const resultId of resultIds)images.push(img(resultId));c.title=c.title||input.text.slice(0,22)||'图片灵感';c.messages.push({id:`u-${sequence}`,role:'user',text:input.text,status:'saved',imageIds:input.imageIds,intent:input.intent,createdAt:'',requestedCount:input.generation?.options?.count,requestedAspect:input.generation?.options?.aspect,requestedQuality:input.generation?.options?.quality},{id:`a-${sequence}`,role:'assistant',text:input.intent==='vision'?'本地 Mock 图片描述':input.intent==='chat'?'你好，这是本地 Mock 聊天回复':'',status:['text','vision','chat','edit'].includes(input.intent)?'success':'local',imageIds:resultIds.length?resultIds:input.intent==='vision'?input.imageIds:[],intent:input.intent,createdAt:''});return structuredClone(c)}
beforeEach(()=>{
 dismissToast()
 vi.clearAllMocks();images=[];chats=[];sequence=0
 pickChatAttachments.mockResolvedValue({files:[{...imageFile('reference.png'), path:'D:\\reference.png'}]})
 vi.mocked(invoke).mockImplementation(async(command,args)=>{const a=args as Record<string,unknown>;switch(command){
 case 'pick_chat_attachments':return pickChatAttachments()
 case 'image_chat_list':return structuredClone(chats)
 case 'image_chat_create':{const c={id:`chat-${++sequence}`,title:'',updatedAt:'',messages:[]};chats.unshift(c);return structuredClone(c)}
 case 'image_chat_send':return complete(a.input as ChatSend)
 case 'image_chat_cancel':return
 case 'image_chat_rename':chats=chats.map(c=>c.id===a.id?{...c,title:a.title as string}:c);return
 case 'image_chat_delete':chats=chats.filter(c=>c.id!==a.id);return
 case 'image_chat_vision_capability':return {available:true,model:'gpt-5.5',endpoint:'https://api.daseinai.xyz/responses',configToken:'vision-current'}
 case 'mvp_image_capability':return {available:true,channelId:'image-channel',model:'gpt-image-2',supportsReferenceInput:false,configToken:'same',config:{protocol:'images'}}
 case 'list_images':return structuredClone(images)
 case 'reference_file_preview':case 'image_preview':return 'data:image/png;base64,AA=='
 case 'import_workflow_images':{const i={...img('reference'),metadata:{source:'imported',purpose:'reference',prompt:''}};images.push(i);return [i]}
 case 'mvp_list_drafts':return [{id:'draft-a',title:'产品介绍'}]
 case 'link_image':images=images.map(i=>i.id===a.assetId?{...i,draftIds:[a.draftId as string]}:i);return
 case 'rename_workflow_image':images=images.map(i=>i.id===a.id?{...i,name:a.name as string}:i);return
 default:throw Error(command)
 }})
})
const calls=(cmd:string)=>vi.mocked(invoke).mock.calls.filter(c=>c[0]===cmd)
async function ready(){const v=render(<><ImageWorkbench onSettings={vi.fn()}/><Toast/></>);await waitFor(()=>expect(screen.queryByText('正在读取…')).not.toBeInTheDocument());return v}
async function send(text:string){await selectOption(screen.getByLabelText('发送方式'),'文字生图');fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:text}});fireEvent.click(screen.getByRole('button',{name:'发送'}))}
it('conversation composer sends text generation up to six without a fee dialog and links auto-saved results; no prompt form or preview AI actions',async()=>{
 await ready();await selectOption(screen.getByLabelText('发送方式'),'文字生图');expect(screen.queryByLabelText('主提示词')).not.toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:'生成选项'}));await selectOption(screen.getByLabelText('数量'),'6');fireEvent.click(screen.getByRole('button',{name:'生成选项'}));
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'白色背景产品照'}});fireEvent.click(screen.getByRole('button',{name:'发送'}));expect(screen.queryByRole('dialog')).not.toBeInTheDocument();await screen.findByText(/已保存 \d+ 张图片/)
 expect(calls('image_chat_send')[0]?.[1]).toMatchObject({input:{text:'白色背景产品照',intent:'text',generation:{options:{count:6,action:'generate_from_prompt',referencePaths:[],referenceIds:[]}}}})
 expect(screen.getAllByRole('button',{name:/查看大图 result/})).toHaveLength(6);fireEvent.click(screen.getAllByRole('button',{name:/查看大图 result/})[0]!);const dialog=await screen.findByRole('dialog');expect(dialog.querySelector('textarea')).not.toBeInTheDocument();await selectOption(within(dialog).getByLabelText('关联到草稿'),'产品介绍');fireEvent.click(within(dialog).getByRole('button',{name:'关联这张图片'}));await waitFor(()=>expect(images[0]?.draftIds).toEqual(['draft-a']))
}, 15_000)
it.each(['vision', 'edit'])('keeps a pasted image available to %s without a file path', async intent => {
  await ready()
  const file = new File(['clipboard-image'], 'paste.png', {type:'image/png'})
  if (!file.arrayBuffer) Object.assign(file, {arrayBuffer: async () => new TextEncoder().encode('clipboard-image').buffer})
  const text = screen.getByLabelText('发送消息')
  fireEvent.paste(text, {clipboardData:{files:[file]}})
  await screen.findByAltText('paste.png')
  const mode = screen.getByLabelText('助手模式')
  fireEvent.change(mode, {target:{value:intent}})
  fireEvent.change(text, {target:{value:'测试图片'}})
  fireEvent.click(screen.getByRole('button', {name:'发送'}))
  await waitFor(() => expect(calls('image_chat_send')).toHaveLength(1))
  expect(calls('image_chat_send')[0]?.[1]).toMatchObject({
    input:{intent,pastedImage:btoa('clipboard-image'),attachmentPaths:[],imageIds:[]},
  })
  expect(calls('upload_chat_attachment')).toHaveLength(0)
})

it('uses a single attachment control and sends the selected document once with an icon-only send button', async () => {
  await ready()
  pickChatAttachments.mockResolvedValueOnce({files:[textFile('QA120-01.txt')]})
  expect(screen.queryByRole('button', {name:/添加文档|上传参考图/})).toBeNull()
  fireEvent.click(screen.getByRole('button', {name:'添加图片或文档'}))
  await screen.findByText('QA120-01.txt')
  expect(calls('pick_chat_attachments')).toHaveLength(1)
  const submit = screen.getByRole('button', {name:'发送'})
  expect(submit.textContent).toBe('')
  fireEvent.change(screen.getByLabelText('发送消息'), {target:{value:'只回复文件里的 Reference 数字'}})
  fireEvent.click(submit)
  await screen.findByText('你好，这是本地 Mock 聊天回复')
  const {input} = calls('image_chat_send')[0]![1] as {input:ChatSend}
  expect(input.intent).toBe('chat')
  expect(input.text).toContain('只回复文件里的 Reference 数字')
  expect(input.text.match(/Reference: 1100/g)).toHaveLength(1)
})
it('reference uploads remain local, can be removed, and persist on a local-only message without a fee or generation request',async()=>{
 await ready();fireEvent.click(screen.getByRole('button',{name:'添加图片或文档'}));await screen.findByAltText('reference.png');expect(calls('import_workflow_images')).toHaveLength(0)
 fireEvent.click(screen.getByRole('button',{name:'移除参考图 reference.png'}));expect(screen.queryByAltText('reference.png')).not.toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:'添加图片或文档'}));await screen.findByAltText('reference.png');fireEvent.click(screen.getByRole('button',{name:'只保存到对话'}));fireEvent.click(screen.getByRole('button',{name:'发送'}));await screen.findByText('图片已存入本地，未发送给模型。')
 expect(calls('image_chat_send')[0]?.[1]).toMatchObject({input:{intent:'local',imageIds:['reference'],generation:null}});expect(calls('mvp_generate_image')).toHaveLength(0)
})
it('explicit text-only opt-in never includes uploaded bytes in the generation payload',async()=>{
 await ready();fireEvent.click(screen.getByRole('button',{name:'添加图片或文档'}));await screen.findByAltText('reference.png');fireEvent.click(screen.getByRole('button',{name:'仅按文字生成'}));await send('自然产品照');await screen.findByText(/已保存 \d+ 张图片/);expect(calls('image_chat_send')[0]?.[1]).toMatchObject({input:{imageIds:['reference'],intent:'text',generation:{options:{referencePaths:[],referenceIds:[]}}}})
})
it('editing dispatches directly for the selected image; switching chats cannot leak selection',async()=>{
 await ready();await send('黑色高跟鞋');await screen.findByText(/已保存 \d+ 张图片/);const first=chats[0]!.id;fireEvent.click(screen.getByRole('button',{name:'以此图继续'}));fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'改成红色，其他不变'}});fireEvent.click(screen.getByRole('button',{name:'发送'}));expect(screen.queryByRole('dialog')).not.toBeInTheDocument();await waitFor(()=>expect(calls('image_chat_send')).toHaveLength(2));expect(calls('image_chat_send')[1]?.[1]).toMatchObject({input:{intent:'edit',selectedImageId:images[0]!.id}})
 fireEvent.click(screen.getByRole('button',{name:'新建聊天'}));await screen.findByText('有什么可以帮你？');expect(screen.getByLabelText('发送消息')).toHaveValue('');await send('另一张风景');await waitFor(()=>expect(calls('image_chat_send')).toHaveLength(3));expect((calls('image_chat_send')[2]![1] as {input:ChatSend}).input).toMatchObject({text:'另一张风景',intent:'text'});expect((calls('image_chat_send')[2]![1] as {input:ChatSend}).input.sessionId).not.toBe(first)
})
it('running tasks survive remount, prevent duplicate requests and leave other conversations usable',async()=>{
 let resolve!:(v:ImageConversation)=>void;const original=vi.mocked(invoke).getMockImplementation()!
 vi.mocked(invoke).mockImplementation((cmd,args)=>cmd==='image_chat_send'?new Promise(r=>{resolve=r}):original(cmd,args))
 const view=await ready();await send('简洁产品照');await waitFor(()=>expect(calls('image_chat_send')).toHaveLength(1));view.unmount();await ready();expect(screen.getByRole('button',{name:'停止'})).toBeEnabled();fireEvent.click(screen.getByRole('button',{name:'新建聊天'}));await waitFor(()=>expect(chats).toHaveLength(2));fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'独立对话'}});expect(screen.getByRole('button',{name:'发送'})).toBeEnabled()
 const input=(calls('image_chat_send')[0]![1] as {input:ChatSend}).input;await act(async()=>resolve(complete(input)));expect(screen.getByLabelText('发送消息')).toHaveValue('独立对话');expect(screen.queryByText('简洁产品照',{selector:'.chat-message p'})).not.toBeInTheDocument()
})
it('renames and confirms deleting a conversation, preserving library images and restoring history on remount',async()=>{
 const view=await ready();await send('可恢复对话');await screen.findByText(/已保存 \d+ 张图片/);fireEvent.click(screen.getByRole('button',{name:'重命名对话 可恢复对话'}));fireEvent.change(screen.getByLabelText('对话名称'),{target:{value:'我的商品图'}});fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'保存'}));await screen.findByRole('button',{name:'我的商品图'});view.unmount();await ready();await screen.findByText(/已保存 \d+ 张图片/);fireEvent.click(screen.getByRole('button',{name:'删除对话 我的商品图'}));expect(calls('image_chat_delete')).toHaveLength(0);expect(screen.getByRole('dialog')).toHaveTextContent('图片库与草稿中的图片保留');fireEvent.click(screen.getByRole('button',{name:'确认删除'}));await waitFor(()=>expect(chats).toHaveLength(0));expect(images).toHaveLength(1)
})
it('shows honest voice fallback, supports Shift+Enter and does not submit during IME composition',async()=>{
 await ready();fireEvent.click(screen.getByRole('button',{name:'语音输入'}));await screen.findByText(/按 Win \+ H 开始 Windows 语音输入/);const input=screen.getByLabelText('发送消息');expect(input).toHaveFocus();fireEvent.change(input,{target:{value:'完整描述'}});fireEvent.keyDown(input,{key:'Enter',shiftKey:true});fireEvent.keyDown(input,{key:'Enter',isComposing:true});expect(screen.queryByRole('dialog')).not.toBeInTheDocument();expect(calls('image_chat_send')).toHaveLength(0)
})
it('referential language requires a separate text-only decision and never silently claims an edit',async()=>{
 await ready();await send('黑色高跟鞋');await screen.findByText(/已保存 \d+ 张图片/);await selectOption(screen.getByLabelText('发送方式'),'文字生图');fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'把刚才的鞋改成红色，其他保持不变'}});fireEvent.click(screen.getByRole('button',{name:'发送'}));expect(screen.queryByRole('dialog')).not.toBeInTheDocument();await screen.findByText('这是原图修改要求，请选择图片编辑模式');expect(calls('image_chat_send')).toHaveLength(1);expect(screen.getByLabelText('发送消息')).toHaveValue('把刚才的鞋改成红色，其他保持不变')
})
it('persisted provider failure stays in its own conversation and releases its task; a new chat remains usable',async()=>{
 const original=vi.mocked(invoke).getMockImplementation()!;vi.mocked(invoke).mockImplementation(async(cmd,args)=>{if(cmd==='image_chat_send'){const input=(args as {input:ChatSend}).input;const c=chats.find(c=>c.id===input.sessionId)!;c.messages.push({id:'failed',role:'assistant',text:'',status:'error',createdAt:'',intent:'text',imageIds:[],error:{code:'IMAGE_REFERENCE_UNVERIFIED'}});return structuredClone(c)}return original(cmd,args)})
 await ready();await send('失败测试');await waitFor(()=>expect(screen.getByRole('log')).toHaveTextContent('当前通道尚不支持参考图生成或修改'));fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'继续操作'}});expect(screen.getByRole('button',{name:'发送'})).toBeEnabled();fireEvent.click(screen.getByRole('button',{name:'新建聊天'}));await screen.findByText('有什么可以帮你？');expect(screen.getByRole('log')).not.toHaveTextContent('当前通道尚不支持参考图生成或修改');expect(images).toHaveLength(0)
})

it('uploads default to vision, never blocks on charges, preserves answers and follows up without image generation',async()=>{
 const view=await ready();fireEvent.click(screen.getByRole('button',{name:'添加图片或文档'}));await screen.findByAltText('reference.png');
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'描述图片中的服装颜色'}});fireEvent.click(screen.getByRole('button',{name:'发送'}));
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument();await screen.findByText('本地 Mock 图片描述');
 expect(calls('image_chat_send')[0]?.[1]).toMatchObject({input:{intent:'vision',attachmentPaths:['D:\\reference.png'],generation:null,vision:{confirmed:true,configToken:'vision-current'}}});
 expect(calls('mvp_generate_image')).toHaveLength(0);view.unmount();await ready();await screen.findByText('本地 Mock 图片描述');
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'再描述背景和光线'}});fireEvent.click(screen.getByRole('button',{name:'发送'}));
 await waitFor(()=>expect(calls('image_chat_send')).toHaveLength(2));expect(calls('image_chat_send')[1]?.[1]).toMatchObject({input:{intent:'vision',imageIds:[],text:'再描述背景和光线',generation:null}});
 expect(calls('import_workflow_images')).toHaveLength(0);
})
it('vision requests survive leaving the page; reject duplicates and release a failed task without leaking to another chat',async()=>{
 let resolve!:(v:ImageConversation)=>void;const original=vi.mocked(invoke).getMockImplementation()!;
 vi.mocked(invoke).mockImplementation((cmd,args)=>cmd==='image_chat_send'?new Promise(r=>{resolve=r}):original(cmd,args));
 const v=await ready();fireEvent.click(screen.getByRole('button',{name:'添加图片或文档'}));await screen.findByAltText('reference.png');fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'描述图片'}});fireEvent.click(screen.getByRole('button',{name:'发送'}));
 await waitFor(()=>expect(calls('image_chat_send')).toHaveLength(1));expect(screen.getByRole('button',{name:'停止'})).toBeEnabled();v.unmount();await ready();expect(screen.getByRole('button',{name:'停止'})).toBeEnabled();
 const first=chats[0]!;fireEvent.click(screen.getByRole('button',{name:'新建聊天'}));await waitFor(()=>expect(chats).toHaveLength(2));
 first.messages.push({id:'failed-vision',role:'assistant',text:'',status:'error',imageIds:[],intent:'vision',createdAt:'',error:{code:'VISION_HTTP_ERROR',httpStatus:403,providerError:{message:'Mock permission denied'}}});
 await act(async()=>resolve(structuredClone(first)));expect(screen.getByRole('log')).not.toHaveTextContent('Mock permission denied');
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'新会话'}});expect(screen.getByRole('button',{name:'发送'})).toBeEnabled();expect(calls('image_chat_send')).toHaveLength(1);
})
it('selects the explicit historical image for vision and retains multiple new attachments',async()=>{
 await ready();await send('独立图片');await screen.findByText(/已保存 \d+ 张图片/);const id=images[0]!.id;
 fireEvent.click(screen.getByRole('button',{name:'询问这张图片'}));fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'描述当前图'}});fireEvent.click(screen.getByRole('button',{name:'发送'}));
 await waitFor(()=>expect(calls('image_chat_send')).toHaveLength(2));expect(calls('image_chat_send')[1]?.[1]).toMatchObject({input:{intent:'vision',selectedImageId:id,generation:null}});
 pickChatAttachments.mockResolvedValue({files:[imageFile('a.png'),imageFile('b.png')]})
 fireEvent.click(screen.getByRole('button',{name:'添加图片或文档'}))
 await screen.findByAltText('b.png')
 expect(screen.getByAltText('a.png')).toBeInTheDocument()
 expect(screen.getByText('2/15')).toBeInTheDocument()
})

it('ordinary greeting calls text Responses without generation confirmation or attachments',async()=>{
 await ready();fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'你好'}});fireEvent.click(screen.getByRole('button',{name:'发送'}));await screen.findByText('你好，这是本地 Mock 聊天回复');expect(screen.queryByRole('dialog')).not.toBeInTheDocument();expect(calls('image_chat_send')[0]?.[1]).toMatchObject({input:{intent:'chat',generation:null,imageIds:[]}})
})
it('routes a fresh conversation to text after using image generation', async () => {
 await ready()
 await send('白色背景产品照')
 await screen.findByText(/已保存 \d+ 张图片/)
 fireEvent.click(screen.getByRole('button', { name: '新建聊天' }))
 await screen.findByText('有什么可以帮你？')
 fireEvent.change(screen.getByLabelText('发送消息'), { target: { value: '帮我写一段生成商品图的提示词' } })
 fireEvent.click(screen.getByRole('button', { name: '发送' }))
 await screen.findByText('你好，这是本地 Mock 聊天回复')
 expect(calls('image_chat_send')[1]?.[1]).toMatchObject({ input: { intent: 'chat', generation: null } })
})
it('stop notifies backend, frees send immediately, edits old prompt and ignores a late result',async()=>{
 await ready();fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'你好'}});fireEvent.click(screen.getByRole('button',{name:'发送'}));await screen.findByText('你好，这是本地 Mock 聊天回复');
 const original=vi.mocked(invoke).getMockImplementation()!;let late!:(v:ImageConversation)=>void;
 vi.mocked(invoke).mockImplementation((cmd,args)=>cmd==='image_chat_send'?new Promise(r=>{late=r}):original(cmd,args));
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'请继续详细回答'}});fireEvent.click(screen.getByRole('button',{name:'发送'}));await waitFor(()=>expect(calls('image_chat_send')).toHaveLength(2));
 fireEvent.click(screen.getByRole('button',{name:'停止'}));await waitFor(()=>expect(calls('image_chat_cancel')).toHaveLength(1));await waitFor(()=>expect(screen.queryByRole('button',{name:'停止'})).not.toBeInTheDocument());
 expect(calls('image_chat_cancel')[0]?.[1]).toMatchObject({sessionId:chats[0]!.id,requestId:expect.any(String)});
 vi.mocked(invoke).mockImplementation(original);fireEvent.click(screen.getByRole('button',{name:'编辑并重新发送'}));expect(screen.getByLabelText('发送消息')).toHaveValue('你好');fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'你好，修改后的问题'}});fireEvent.click(screen.getByRole('button',{name:'发送'}));await waitFor(()=>expect(calls('image_chat_send')).toHaveLength(3));
 await act(async()=>late({...chats[0]!,messages:[{id:'late',role:'assistant',text:'迟到污染',status:'success',imageIds:[],intent:'chat',createdAt:''}]}));expect(screen.getByRole('log')).not.toHaveTextContent('迟到污染');expect(screen.getByRole('log')).toHaveTextContent('你好，修改后的问题');expect(screen.queryByRole('button',{name:'停止'})).not.toBeInTheDocument();
})

it('three stop/edit/resend cycles retain request identity and ignore old completions and cancel acknowledgements',async()=>{
 const original=vi.mocked(invoke).getMockImplementation()!
 const delayed:Array<{input:ChatSend;resolve:(v:ImageConversation)=>void}>=[]
 vi.mocked(invoke).mockImplementation((cmd,args)=>{
  if(cmd==='image_chat_send'){
   const input=(args as {input:ChatSend}).input,c=chats.find(c=>c.id===input.sessionId)!
   c.messages.push({id:`user-${delayed.length}`,role:'user',text:input.text,status:'saved',imageIds:[],intent:'chat',createdAt:''},{id:input.requestId!,role:'assistant',text:'',status:'running',imageIds:[],intent:'chat',createdAt:''})
   return new Promise<ImageConversation>(resolve=>delayed.push({input,resolve}))
  }
  if(cmd==='image_chat_cancel'){
   const a=args as {sessionId:string;requestId:string};const m=chats.find(c=>c.id===a.sessionId)?.messages.find(m=>m.id===a.requestId);if(m)m.status='cancelled'
   return Promise.resolve()
  }
  return original(cmd,args)
 })
 await ready()
 for(let n=0;n<3;n++){
  fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:`普通问题${n}`}});fireEvent.click(screen.getByRole('button',{name:'发送'}))
  await waitFor(()=>expect(delayed).toHaveLength(n+1));expect(screen.getByRole('button',{name:'停止'})).toBeEnabled()
  fireEvent.click(screen.getByRole('button',{name:'停止'}));fireEvent.click(screen.getByRole('button',{name:'停止'}))
  await waitFor(()=>expect(screen.queryByRole('button',{name:'停止'})).not.toBeInTheDocument())
  await waitFor(()=>expect(screen.getAllByRole('button',{name:'编辑并重新发送'})).toHaveLength(n+1))
  fireEvent.click(screen.getAllByRole('button',{name:'编辑并重新发送'})[n]!);expect(screen.getByLabelText('发送消息')).toHaveValue(`普通问题${n}`)
 }
 expect(calls('image_chat_cancel')).toHaveLength(3)
 expect(new Set(delayed.map(d=>d.input.requestId)).size).toBe(3)
 expect(delayed[1]!.input.replacesMessageId).toBe('user-0')
 vi.mocked(invoke).mockImplementation(original)
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'最后一个普通问题'}});fireEvent.click(screen.getByRole('button',{name:'发送'}));await screen.findByText('你好，这是本地 Mock 聊天回复')
 await act(async()=>{for(const d of delayed)d.resolve({...chats[0]!,messages:[{id:'stale',role:'assistant',text:'旧结果不能覆盖',status:'success',imageIds:[],intent:'chat',createdAt:''}]})})
 expect(screen.getByRole('log')).not.toHaveTextContent('旧结果不能覆盖');expect(screen.getByRole('log')).toHaveTextContent('最后一个普通问题')
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument();expect(screen.queryByRole('button',{name:'停止'})).not.toBeInTheDocument()
})

it('a cancelled request finishing cannot release a newer upload preparation guard',async()=>{
 const original=vi.mocked(invoke).getMockImplementation()!;let late!:(v:ImageConversation)=>void,choose!:(v:null)=>void
 vi.mocked(invoke).mockImplementation((cmd,args)=>cmd==='image_chat_send'?new Promise(r=>{late=r}):original(cmd,args))
 await ready();fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'你好'}});fireEvent.click(screen.getByRole('button',{name:'发送'}))
 await waitFor(()=>expect(calls('image_chat_send')).toHaveLength(1));fireEvent.click(screen.getByRole('button',{name:'停止'}))
 await waitFor(()=>expect(screen.queryByRole('button',{name:'停止'})).not.toBeInTheDocument())
 pickChatAttachments.mockImplementation(()=>new Promise(r=>{choose=r}));fireEvent.click(screen.getByRole('button',{name:'添加图片或文档'}))
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'下一条消息'}})
 await act(async()=>late(structuredClone(chats[0]!)))
 expect(screen.getByRole('button',{name:'发送'})).toBeDisabled();expect(screen.getByRole('button',{name:'添加图片或文档'})).toBeDisabled()
 await act(async()=>choose(null));expect(screen.getByRole('button',{name:'发送'})).toBeEnabled()
})

it('two independent images flow from prompt count through IPC to two results without a fee dialog',async()=>{
 await ready();fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'帮我生成两张独立的电商产品图'}})
 expect(screen.getByText('文字生图 · 2 张 · 1:1 · 1024x1024 · high')).toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:'发送'}))
 await screen.findByText('已保存 2 张图片');expect(calls('image_chat_send')[0]?.[1]).toMatchObject({input:{intent:'text',generation:{prompt:'帮我生成两张独立的电商产品图',options:{count:2}}}})
 expect(screen.getAllByRole('button',{name:/查看大图 result/})).toHaveLength(2);expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
 expect(calls('image_preview').some(c=>(c[1] as {thumbnail:boolean}).thumbnail===false)).toBe(false)
 fireEvent.click(screen.getAllByRole('button',{name:/查看大图 result/})[0]!)
 await waitFor(()=>expect(calls('image_preview').some(c=>(c[1] as {thumbnail:boolean}).thumbnail===false)).toBe(true))
})

it('explicit history target clears after editing so another edit can resolve the latest result',async()=>{
 await ready();await send('第一张商品图');await screen.findByText('已保存 1 张图片');const old=images[0]!.id
 fireEvent.click(screen.getByRole('button',{name:'以此图继续'}));fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'把左边的女人去掉'}});fireEvent.click(screen.getByRole('button',{name:'发送'}))
 await waitFor(()=>expect(images).toHaveLength(2));await waitFor(()=>expect(screen.queryByRole('button',{name:'停止'})).not.toBeInTheDocument())
 expect(calls('image_chat_send')[1]?.[1]).toMatchObject({input:{intent:'edit',selectedImageId:old,generation:null}})
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'只把衣服改成黑色，其他保持不变'}});fireEvent.click(screen.getByRole('button',{name:'发送'}))
 await waitFor(()=>expect(calls('image_chat_send')).toHaveLength(3));expect((calls('image_chat_send')[2]![1] as {input:ChatSend}).input.selectedImageId).toBeUndefined()
 await waitFor(()=>expect(images).toHaveLength(3))
})

it('same explicit prompt uses identical aspect/count/channel in old and new chats and restores after remount',async()=>{
 const view=await ready();const prompt='帮我生成两张独立的商品图，横竖比3：4'
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:prompt}})
 expect(screen.getByText('文字生图 · 2 张 · 3:4 · 1152x1536 · high')).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'发送'}));await screen.findByText('已保存 2 张图片')
 const first=(calls('image_chat_send')[0]![1] as {input:ChatSend}).input
 fireEvent.click(screen.getByRole('button',{name:'新建聊天'}));await screen.findByText('有什么可以帮你？')
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'帮我生成商品图'}})
 expect(screen.getByText('文字生图 · 2 张 · 3:4 · 1152x1536 · high')).toBeInTheDocument()
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:prompt}});fireEvent.click(screen.getByRole('button',{name:'发送'}))
 await screen.findByText('已保存 2 张图片');const second=(calls('image_chat_send')[1]![1] as {input:ChatSend}).input
 expect(second.sessionId).not.toBe(first.sessionId);expect(second.generation).toEqual(first.generation)
 expect(second.generation?.options).toMatchObject({count:2,aspect:'3:4'})
 view.unmount();await ready();fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'帮我生成商品图'}})
 expect(screen.getByText('文字生图 · 2 张 · 3:4 · 1152x1536 · high')).toBeInTheDocument()
})

it('configured generation defaults apply before any chat; invalid ratio never sends IPC',async()=>{
 const original=vi.mocked(invoke).getMockImplementation()!
 vi.mocked(invoke).mockImplementation(async(cmd,args)=>{const value=await original(cmd,args);return cmd==='mvp_image_capability'?{...(value as object),config:{protocol:'images',preferences:{count:2,aspect:'3:4'}}}:value})
 await ready();fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'帮我生成商品图'}})
 await screen.findByText('文字生图 · 2 张 · 3:4 · 1152x1536 · high')
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'帮我生成商品图，比例3:5'}});fireEvent.click(screen.getByRole('button',{name:'发送'}))
 expect(calls('image_chat_send')).toHaveLength(0);expect(screen.getByRole('log')).not.toHaveTextContent('已保存')
})


it('fixed high travels through IPC, survives reload and applies to a new chat without a selector',async()=>{
 const view=await ready();fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'帮我生成一张商品图，比例3:4'}})
 expect(screen.getByText('文字生图 · 1 张 · 3:4 · 1152x1536 · high')).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'生成选项'}))
 expect(screen.queryByLabelText('生图质量')).not.toBeInTheDocument();expect(screen.getByText('文生图默认请求高质量参数（high），实际处理以服务商为准。')).toBeInTheDocument()
 expect(screen.getByText(/高质量或高分辨率请求可能产生更高费用/)).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'生成选项'}))
 expect(screen.getByText('文字生图 · 1 张 · 3:4 · 1152x1536 · high')).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'发送'}));await screen.findByText('已保存 1 张图片')
 expect(calls('image_chat_send')[0]?.[1]).toMatchObject({input:{generation:{options:{quality:'high',aspect:'3:4',count:1}}}})
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
 await screen.findByText('当次请求参数：high · 1 张 · 1152x1536')
 view.unmount();const reopened=await ready()
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'帮我生成商品图'}})
 expect(screen.getByText('文字生图 · 1 张 · 3:4 · 1152x1536 · high')).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'新建聊天'}));await screen.findByText('有什么可以帮你？')
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'帮我生成商品图'}})
 expect(screen.getByText('文字生图 · 1 张 · 3:4 · 1152x1536 · high')).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'发送'}));await screen.findByText('已保存 1 张图片')
 expect(calls('image_chat_send')[1]?.[1]).toMatchObject({input:{generation:{options:{quality:'high',count:1,aspect:'3:4'}}}})
 reopened.unmount()
})

it('default high quality is never attached to ordinary chat, vision or image edit requests',async()=>{
 await ready();fireEvent.click(screen.getByRole('button',{name:'生成选项'}));expect(screen.queryByLabelText('生图质量')).not.toBeInTheDocument();expect(screen.getByText('文生图默认请求高质量参数（high），实际处理以服务商为准。')).toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:'生成选项'}))
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'你好'}});fireEvent.click(screen.getByRole('button',{name:'发送'}));await screen.findByText('你好，这是本地 Mock 聊天回复')
 fireEvent.click(screen.getByRole('button',{name:'添加图片或文档'}));await screen.findByAltText('reference.png')
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'请描述这张图片'}});fireEvent.click(screen.getByRole('button',{name:'发送'}));await screen.findByText('本地 Mock 图片描述')
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'把图片背景改成白色'}});fireEvent.click(screen.getByRole('button',{name:'发送'}));await screen.findByText('已保存 1 张图片')
 const inputs=calls('image_chat_send').map(c=>(c[1] as {input:ChatSend}).input)
 expect(inputs.map(i=>i.intent)).toEqual(['chat','vision','edit'])
 for(const input of inputs){expect(input.generation).toBeNull();expect(input).not.toHaveProperty('quality')}
})

it('Hosted generation exposes no quality selector and receives no optional quality field',async()=>{
 const original=vi.mocked(invoke).getMockImplementation()!
 vi.mocked(invoke).mockImplementation(async(cmd,args)=>{const value=await original(cmd,args);return cmd==='mvp_image_capability'?{...(value as object),config:{protocol:'responses_image_tool'}}:value})
 await ready();fireEvent.click(screen.getByRole('button',{name:'生成选项'}));expect(screen.queryByLabelText('生图质量')).not.toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:'生成选项'}))
 await send('生成一张商品图');await screen.findByText('已保存 1 张图片')
 expect((calls('image_chat_send')[0]![1] as {input:ChatSend}).input.generation?.options).not.toHaveProperty('quality')
})

// Use persisted metadata, not explicit ratio/count words that could hide a restore bug.
function seedQualityHistory(quality?:'low'|'high'){
 const old:ImageConversation={id:'quality-history',title:'历史商品图',updatedAt:'',messages:[
  {id:'old-prompt',role:'user',text:'帮我生成皮革包商品图',status:'saved',imageIds:[],intent:'text',createdAt:'',requestedCount:1,requestedAspect:'3:4',...(quality?{requestedQuality:quality}:{})},
  {id:'old-result',role:'assistant',text:'',status:'success',imageIds:['original-product'],intent:'text',createdAt:''},
 ]}
 const other:ImageConversation={id:'other-quality-chat',title:'其他高清会话',updatedAt:'',messages:[
  {id:'other-prompt',role:'user',text:'帮我生成其他商品图',status:'saved',imageIds:[],intent:'text',createdAt:'',requestedCount:3,requestedAspect:'16:9',requestedQuality:'high'},
 ]}
 chats=[old,other];images=[img('original-product')]
 return {old:structuredClone(old),other:structuredClone(other),original:structuredClone(images[0]!)}
}

async function chooseGenerationOptions(count:string,aspect:string){
 fireEvent.click(screen.getByRole('button',{name:'生成选项'}))
 expect(screen.queryByLabelText('生图质量')).not.toBeInTheDocument()
 await selectOption(screen.getByLabelText('数量'),count)
 await selectOption(screen.getByLabelText('比例'),aspect)
 fireEvent.click(screen.getByRole('button',{name:'生成选项'}))
}

function expectResentGeneration(input:ChatSend,sessionId:string,quality:'high'){
 expect(input).toMatchObject({sessionId,intent:'text',replacesMessageId:'old-prompt',imageIds:[],attachmentPaths:[],generation:{channelId:'image-channel',model:'gpt-image-2',configToken:'same',confirmed:true}})
 // The actual IPC contract uses aspect; Rust dimensions("3:4") yields 1152x1536.
 expect(input.generation?.options).toEqual({action:'generate_from_prompt',quality,count:1,aspect:'3:4',referenceIds:[],referencePaths:[],allowWithoutReferences:true,edit:false})
 expect(input.selectedImageId).toBeUndefined()
 expect(input.requestId).toEqual(expect.any(String))
}

it.each(['low','high'] as const)('editing an old %s generation preserves history and uses high with its own count and ratio',async oldQuality=>{
 const seed=seedQualityHistory(oldQuality);await ready()
 await chooseGenerationOptions('2','1:1')
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'帮我生成临时商品图'}})
 expect(screen.getByText('文字生图 · 2 张 · 1:1 · 1024x1024 · high')).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'新建聊天'}));await screen.findByText('有什么可以帮你？')
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'帮我生成新聊天商品图'}})
 expect(screen.getByText('文字生图 · 2 张 · 1:1 · 1024x1024 · high')).toBeInTheDocument()
 const newChat=structuredClone(chats.find(c=>c.id!==seed.old.id&&c.id!==seed.other.id)!)
 fireEvent.click(screen.getByRole('button',{name:seed.old.title}))
 expect(screen.getByText('文字生图 · 2 张 · 1:1 · 1024x1024 · high')).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'编辑并重新发送'}))
 expect(screen.getByLabelText('发送消息')).toHaveValue(seed.old.messages[0]!.text)
 expect(screen.getByText('文字生图 · 1 张 · 3:4 · 1152x1536 · high')).toBeInTheDocument()
 expect(calls('image_chat_send')).toHaveLength(0)
 const revised='帮我生成皮革包商品图，突出缝线'
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:revised}})
 fireEvent.click(screen.getByRole('button',{name:'发送'}))
 await waitFor(()=>expect(chats.find(c=>c.id===seed.old.id)?.messages).toHaveLength(4))
 await waitFor(()=>expect(screen.queryByRole('button',{name:'停止'})).not.toBeInTheDocument())
 expect(calls('image_chat_send')).toHaveLength(1)
 const input=(calls('image_chat_send')[0]![1] as {input:ChatSend}).input
 expectResentGeneration(input,seed.old.id,'high');expect(input.text).toBe(revised);expect(input.generation?.prompt).toBe(revised)
 expect(chats.find(c=>c.id===seed.old.id)?.messages.slice(0,2)).toEqual(seed.old.messages)
 expect(chats.find(c=>c.id===seed.other.id)).toEqual(seed.other)
 expect(chats.find(c=>c.id===newChat.id)).toEqual(newChat)
 expect(images).toHaveLength(2);expect(images[0]).toEqual(seed.original)
 expect(calls('image_chat_create')).toHaveLength(1);expect(calls('mvp_generate_image')).toHaveLength(0);expect(calls('image_chat_cancel')).toHaveLength(0)
})

it('editing a legacy generation without requestedQuality uses high without inheriting another chat count or ratio',async()=>{
 const seed=seedQualityHistory();expect(seed.old.messages[0]).not.toHaveProperty('requestedQuality');await ready()
 fireEvent.click(screen.getByRole('button',{name:seed.other.title}))
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'帮我生成商品图'}})
 expect(screen.getByText('文字生图 · 3 张 · 16:9 · 1536x864 · high')).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:seed.old.title}))
 await chooseGenerationOptions('2','1:1')
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'帮我生成临时商品图'}})
 expect(screen.getByText('文字生图 · 2 张 · 1:1 · 1024x1024 · high')).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'编辑并重新发送'}))
 expect(screen.getByText('文字生图 · 1 张 · 3:4 · 1152x1536 · high')).toBeInTheDocument()
 expect(calls('image_chat_send')).toHaveLength(0)
 fireEvent.click(screen.getByRole('button',{name:'发送'}))
 await waitFor(()=>expect(chats.find(c=>c.id===seed.old.id)?.messages).toHaveLength(4))
 await waitFor(()=>expect(screen.queryByRole('button',{name:'停止'})).not.toBeInTheDocument())
 expect(calls('image_chat_send')).toHaveLength(1)
 expectResentGeneration((calls('image_chat_send')[0]![1] as {input:ChatSend}).input,seed.old.id,'high')
 expect(chats.find(c=>c.id===seed.old.id)?.messages.slice(0,2)).toEqual(seed.old.messages)
 expect(chats.find(c=>c.id===seed.other.id)).toEqual(seed.other)
 expect(images).toHaveLength(2);expect(images[0]).toEqual(seed.original)
 expect(calls('mvp_generate_image')).toHaveLength(0);expect(calls('image_chat_create')).toHaveLength(0)
})

it('cancel then edit an old low generation uses high with fresh parameters and ignores the cancelled response',async()=>{
 const seed=seedQualityHistory('low');await ready();await chooseGenerationOptions('2','1:1')
 const original=vi.mocked(invoke).getMockImplementation()!
 const delayed:Array<{input:ChatSend;resolve:(v:ImageConversation)=>void}>=[]
 vi.mocked(invoke).mockImplementation((cmd,args)=>cmd==='image_chat_send'?new Promise<ImageConversation>(resolve=>delayed.push({input:(args as {input:ChatSend}).input,resolve})):original(cmd,args))
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'帮我生成将取消的商品图'}})
 fireEvent.click(screen.getByRole('button',{name:'发送'}))
 await waitFor(()=>expect(delayed).toHaveLength(1))
 expect(delayed[0]!.input.generation?.options).toMatchObject({quality:'high',count:2,aspect:'1:1'})
 fireEvent.click(screen.getByRole('button',{name:'停止'}))
 await waitFor(()=>expect(screen.queryByRole('button',{name:'停止'})).not.toBeInTheDocument())
 expect(calls('image_chat_cancel')).toHaveLength(1)
 expect(calls('image_chat_cancel')[0]![1]).toEqual({sessionId:seed.old.id,requestId:delayed[0]!.input.requestId})
 fireEvent.click(screen.getByRole('button',{name:'编辑并重新发送'}))
 expect(screen.getByText('文字生图 · 1 张 · 3:4 · 1152x1536 · high')).toBeInTheDocument()
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'帮我生成皮革包商品图，突出细节'}})
 fireEvent.click(screen.getByRole('button',{name:'发送'}))
 await waitFor(()=>expect(delayed).toHaveLength(2))
 expectResentGeneration(delayed[1]!.input,seed.old.id,'high')
 expect(delayed[1]!.input.requestId).not.toBe(delayed[0]!.input.requestId)
 expect(delayed[0]!.input.generation?.options).toMatchObject({quality:'high',count:2,aspect:'1:1'})
 await act(async()=>delayed[0]!.resolve({...seed.old,messages:[...seed.old.messages,{id:'stale-result',role:'assistant',text:'已取消的旧结果不得覆盖',status:'success',intent:'text',imageIds:['stale-image'],createdAt:''}]}))
 expect(screen.getByRole('button',{name:'停止'})).toBeEnabled()
 expect(screen.getByRole('log')).not.toHaveTextContent('已取消的旧结果不得覆盖')
 expect(images).toEqual([seed.original])
 await act(async()=>delayed[1]!.resolve(complete(delayed[1]!.input)))
 await waitFor(()=>expect(screen.queryByRole('button',{name:'停止'})).not.toBeInTheDocument())
 expect(calls('image_chat_send')).toHaveLength(2);expect(calls('image_chat_cancel')).toHaveLength(1)
 expect(chats.find(c=>c.id===seed.old.id)?.messages).toHaveLength(4)
 expect(chats.find(c=>c.id===seed.old.id)?.messages.slice(0,2)).toEqual(seed.old.messages)
 expect(chats.find(c=>c.id===seed.other.id)).toEqual(seed.other)
 expect(images).toHaveLength(2);expect(images[0]).toEqual(seed.original)
 expect(calls('mvp_generate_image')).toHaveLength(0);expect(calls('image_chat_create')).toHaveLength(0)
})

it.each(['enter','button'] as const)('auto portrait routes summary, pending job and high IPC via %s',async trigger=>{
 const quality='high'
 const portrait='生成一张写实商业时尚人物写真，画面中只有一位明确成年、约28岁的女性模特，腰部以上构图，竖版3:4构图。'
 await ready();await chooseGenerationOptions('2','1:1')
 const original=vi.mocked(invoke).getMockImplementation()!;let finish!:(v:ImageConversation)=>void
 vi.mocked(invoke).mockImplementation((cmd,args)=>cmd==='image_chat_send'?new Promise<ImageConversation>(resolve=>{finish=resolve}):original(cmd,args))
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:portrait}})
 expect(screen.getByText(`文字生图 · 1 张 · 3:4 · 1152x1536 · ${quality}`)).toBeInTheDocument()
 if(trigger==='enter')fireEvent.keyDown(screen.getByLabelText('发送消息'),{key:'Enter'})
 else fireEvent.click(screen.getByRole('button',{name:'发送'}))
 await waitFor(()=>expect(calls('image_chat_send')).toHaveLength(1))
 const input=(calls('image_chat_send')[0]![1] as {input:ChatSend}).input
 expect(input).toMatchObject({intent:'text',text:portrait,imageIds:[],attachmentPaths:[],generation:{model:'gpt-image-2',prompt:portrait,options:{quality,count:1,aspect:'3:4',edit:false}}})
 expect(input.vision).toBeUndefined();expect(screen.getByRole('button',{name:'停止'})).toBeEnabled()
 const c=chats.find(c=>c.id===input.sessionId)!
 c.messages.push({id:'pending-portrait',role:'assistant',text:'',status:'running',imageIds:[],intent:input.intent,createdAt:''})
 await act(async()=>window.dispatchEvent(new Event('image-chats-changed')))
 await screen.findByText('正在生成图片，可停止本地请求。')
 c.messages=[]
 await act(async()=>finish(complete(input)))
 await screen.findByText('已保存 1 张图片')
 expect(screen.getAllByRole('button',{name:/查看大图 result/})).toHaveLength(1)
 expect(screen.getByRole('log')).not.toHaveTextContent('回答已保存')
 expect(images).toHaveLength(1);expect(calls('image_chat_send')).toHaveLength(1)
 expect(calls('mvp_generate_image')).toHaveLength(0)
})

it('auto prompt optimization produces text, no image job or image success, even when it quotes generation',async()=>{
 await ready();const text='帮我优化这段生图提示词：生成一张人物写真，比例3:4'
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:text}})
 expect(screen.getByText('普通聊天 · 不发送图片')).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'发送'}));await screen.findByText('你好，这是本地 Mock 聊天回复')
 expect(calls('image_chat_send')).toHaveLength(1)
 expect(calls('image_chat_send')[0]?.[1]).toMatchObject({input:{intent:'chat',text,generation:null,attachmentPaths:[],imageIds:[]}})
 expect(images).toHaveLength(0);expect(screen.getByRole('log')).toHaveTextContent('回答已保存')
 expect(screen.getByRole('log')).not.toHaveTextContent('已保存 1 张图片');expect(calls('mvp_generate_image')).toHaveLength(0)
})

it('explicit mode selection and automatic mode use the same task type in summary and submission',async()=>{
 await ready();await selectOption(screen.getByLabelText('发送方式'),'普通聊天')
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'帮我生成一张人物写真，3:4'}})
 expect(screen.getByText('普通聊天 · 不发送图片')).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'发送'}));await screen.findByText('你好，这是本地 Mock 聊天回复')
 expect(calls('image_chat_send')[0]?.[1]).toMatchObject({input:{intent:'chat',generation:null}})
 await selectOption(screen.getByLabelText('发送方式'),'自动识别')
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'帮我生成一张人物写真，3:4'}})
 expect(screen.getByText('文字生图 · 1 张 · 3:4 · 1152x1536 · high')).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'发送'}));await screen.findByText('已保存 1 张图片')
 expect(calls('image_chat_send')).toHaveLength(2)
 expect(calls('image_chat_send')[1]?.[1]).toMatchObject({input:{intent:'text',generation:{options:{quality:'high',count:1,aspect:'3:4'}}}})
})

it.each([
 ['这张图片是什么内容','vision','图片问答 · 请先上传或选择图片'],
 ['把原图中的人物移除','edit','图片编辑 · 请先上传或选择图片'],
] as const)('auto %s requires actual image input and never falls back to text',async(text,intent,summary)=>{
 await ready();fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:text}})
 expect(screen.getByText(summary)).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'发送'}));await screen.findByText('请先上传或选择当前对话中的图片')
 expect(calls('image_chat_send')).toHaveLength(0)
 fireEvent.click(screen.getByRole('button',{name:'添加图片或文档'}));await screen.findByAltText('reference.png')
 expect(screen.getByText(intent==='vision'?'图片问答 · 发送1张图片':'图片编辑 · 1 张')).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'发送'}))
 await screen.findByText(intent==='vision'?'本地 Mock 图片描述':'已保存 1 张图片')
 expect(calls('image_chat_send')).toHaveLength(1)
 expect(calls('image_chat_send')[0]?.[1]).toMatchObject({input:{intent,generation:null,attachmentPaths:['D:\\reference.png'],vision:{confirmed:true}}})
})

it('an automatic generation error stays failed with no image, fallback or extra request',async()=>{
 const original=vi.mocked(invoke).getMockImplementation()!
 vi.mocked(invoke).mockImplementation(async(cmd,args)=>{
  if(cmd==='image_chat_send'){
   const input=(args as {input:ChatSend}).input,c=chats.find(c=>c.id===input.sessionId)!
   c.messages.push({id:'failed-auto',role:'assistant',text:'',createdAt:'',status:'error',intent:input.intent,imageIds:[],error:{code:'IMAGE_RESOLUTION_MISMATCH'}})
   return structuredClone(c)
  }
  return original(cmd,args)
 })
 await ready();fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'帮我生成一张人物写真，3:4'}})
 fireEvent.click(screen.getByRole('button',{name:'发送'}))
 await waitFor(()=>expect(within(screen.getByRole('log')).getByRole('alert')).toBeInTheDocument())
 await waitFor(()=>expect(screen.queryByRole('button',{name:'停止'})).not.toBeInTheDocument())
 expect(chats[0]?.messages.at(-1)).toMatchObject({intent:'text',status:'error',imageIds:[],error:{code:'IMAGE_RESOLUTION_MISMATCH'}})
 expect(images).toHaveLength(0);expect(calls('image_chat_send')).toHaveLength(1)
 expect((calls('image_chat_send')[0]![1] as {input:ChatSend}).input.intent).toBe('text')
 expect(screen.getByRole('log')).not.toHaveTextContent('已保存 1 张图片');expect(screen.getByRole('log')).not.toHaveTextContent('回答已保存')
 fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'下一条消息'}});expect(screen.getByRole('button',{name:'发送'})).toBeEnabled()
})

it.each([
 ['1:1','1024x1024'],['3:4','1152x1536'],['4:3','1536x1152'],['9:16','864x1536'],['16:9','1536x864'],
])('fixed high preserves explicit %s and count rather than forcing portrait size',async(aspect,size)=>{
 await ready();fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:`生成两张商品图，比例${aspect}`}})
 expect(screen.getByText(`文字生图 · 2 张 · ${aspect} · ${size} · high`)).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'发送'}));await screen.findByText('已保存 2 张图片')
 expect(calls('image_chat_send')).toHaveLength(1)
 expect(calls('image_chat_send')[0]?.[1]).toMatchObject({input:{intent:'text',generation:{options:{quality:'high',count:2,aspect}}}})
})

it('managed image route displays and sends high even without desktop supplier config',async()=>{
 const original=vi.mocked(invoke).getMockImplementation()!
 let offline=true
 vi.mocked(invoke).mockImplementation(async(c,a)=>{
  if(c==='mvp_image_capability')return {available:true,channelId:'managed',model:'gpt-image-2',configToken:'managed',config:null}
  if(c==='billing_status')return {status:'connected_cloud',testMode:false}
  if(c==='billing_snapshot'){
   if(offline)throw new Error('timeout')
   return {status:'connected_cloud',email:'test@example.invalid',requestScope:'q'.repeat(64),testMode:false,
     credits:{available:100,frozen:0,consumed:0,expiringSoon:0},subscription:{status:'none'},catalog:{products:[],pricing:[]},
     tasks:{entries:[]},ledger:{entries:[]},orders:{entries:[]},lottery:{},lotteryHistory:{entries:[]}}
  }
  if(c==='billing_wallet_request')return {operation:'image_generation',...quoteFields(10),ruleVersion:'fixture',enabled:true,source:'ledger',availableCredits:100,reserve:10,blockedReason:null}
  return original(c,a)
 })
 await ready();fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'生成一张帆布包商品图，3:4'}})
 expect(screen.getByRole('button',{name:'发送'})).toBeDisabled()
 fireEvent.click(screen.getByRole('button',{name:'发送'}))
 expect(calls('image_chat_send')).toHaveLength(0)
 offline=false
 fireEvent.click(await screen.findByText('刷新状态'))
 await waitFor(()=>expect(screen.getByRole('button',{name:'发送'})).toBeEnabled(),{timeout:4000})
 expect(screen.getByText('文字生图 · 1 张 · 3:4 · 1152x1536 · high')).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'发送'}));await screen.findByText('已保存 1 张图片')
 expect(calls('image_chat_send')).toHaveLength(1)
 expect(calls('image_chat_send')[0]?.[1]).toMatchObject({input:{intent:'text',generation:{configToken:'managed',options:{quality:'high',count:1,aspect:'3:4'}}}})
})

it('preserves image + 14 documents and sends exactly the ordered quoted IDs after removing and replacing one', async () => {
 vi.resetModules()
 vi.doMock('../appMode',()=>({PERSONAL_API:false,APP_MODE:'production',MODE_LABEL:'生产模式',APP_VERSION:'1.0.21'}))
 try {
  const {default:ManagedWorkbench} = await import('./ImageWorkbench')
  const {invoke:mockedInvoke} = await import('@tauri-apps/api/core')
  const snapshot={
   status:'connected_cloud',testMode:false,email:'cloud@example.test',requestScope:'r'.repeat(64),
   credits:{available:100,frozen:0,consumed:0,expiringSoon:0,expiringAt:null},
   hostedCredits:{source:'alipay_ai_pay',available:100,quotaUnit:'POINT',frozen:0,consumed:0,recharged:100,aiConsumptionEnabled:true,commercial:true},
   subscription:{status:'none'},
   catalog:{products:[],pricing:[{operation:'text_chat',version:'v1',reserve:5}]},
   taskAccess:{text_chat:{operation:'text_chat',...quoteFields(5,'hosted'),enabled:true,source:'hosted',availableCredits:100,reserve:null,blockedReason:null,ruleVersion:'v1'}},
   ledger:{entries:[]},orders:{entries:[]},tasks:{entries:[]},lottery:{available:false},lotteryHistory:{entries:[]},
  }
  const original = vi.mocked(mockedInvoke).getMockImplementation()!
  const uploads = new Map<string, string>()
  const quotes: string[][] = []
  const documents = Array.from({length:14}, (_,i) => textFile('doc'+i+'.txt'))
  pickChatAttachments.mockResolvedValueOnce({files:[imageFile('photo.png')]})
    .mockResolvedValueOnce({files:documents}).mockResolvedValueOnce(null)
    .mockResolvedValueOnce({files:[textFile('last.txt')]})
  vi.mocked(mockedInvoke).mockImplementation(async (cmd,args) => {
    if (cmd === 'billing_status') return {status:'connected_cloud',testMode:false}
    if (cmd === 'billing_snapshot') return snapshot
    if (cmd === 'image_chat_vision_capability') return {available:true,model:'gpt-5.5',configToken:'managed'}
    if (cmd === 'billing_wallet_request') {
      const {input} = args as {input:{payload:{desktop:{attachmentIds:string[]}}}}
      quotes.push(input.payload.desktop.attachmentIds)
      return {...snapshot.taskAccess.text_chat,reserve:5}
    }
    if (cmd === 'upload_chat_attachment') {
      const {id} = args as {id:string}
      if (!uploads.has(id)) uploads.set(id,crypto.randomUUID())
      return uploads.get(id)
    }
    return original(cmd,args)
  })
  render(<ManagedWorkbench onSettings={vi.fn()}/>)
  const add = await screen.findByRole('button',{name:'添加图片或文档'})
  fireEvent.click(add)
  await screen.findByAltText('photo.png')
  fireEvent.click(add)
  await screen.findByText('15/15')
  expect(add).toBeDisabled()
  fireEvent.click(screen.getByRole('button',{name:'移除 doc6.txt'}))
  fireEvent.click(add)
  await waitFor(()=>expect(add).toBeEnabled())
  expect(screen.getByText('14/15')).toBeInTheDocument()
  fireEvent.click(add)
  await screen.findByText('15/15')
  const names = ['photo.png',...documents.filter((_,i)=>i!==6).map(file=>file.name),'last.txt']
  expect(screen.getAllByRole('listitem').map(el=>el.title).filter(Boolean)).toEqual(names)
  fireEvent.change(screen.getByLabelText('发送消息'),{target:{value:'核对附件'}})
  const send = screen.getByRole('button',{name:'发送'})
  await waitFor(()=>expect(quotes.length).toBe(1))
  fireEvent.click(send)
  await waitFor(()=>expect(calls('image_chat_send')).toHaveLength(1))
  const ids = [...uploads.values()]
  expect([...uploads.keys()].map(id=>id.split(':')[0])).toEqual(names)
  expect(quotes).toEqual([ids,ids])
  expect(calls('image_chat_send')[0]?.[1]).toMatchObject({input:{intent:'chat',attachmentIds:ids,imageIds:[],attachmentPaths:[]}})
 } finally {
  vi.doUnmock('../appMode')
  vi.resetModules()
 }
})
it('managed desktop double-click within 140ms during slow re-quote sends at most 1 re-quote and 1 image_chat_send',async()=>{
 vi.resetModules()
 vi.doMock('../appMode',()=>({PERSONAL_API:false,APP_MODE:'production',MODE_LABEL:'生产模式',APP_VERSION:'1.0.21'}))
 try {
  const {default:ManagedWorkbench} = await import('./ImageWorkbench')
  const {invoke:mockedInvoke} = await import('@tauri-apps/api/core')
  const snapshot={
   status:'connected_cloud',testMode:false,email:'cloud@example.test',requestScope:'r'.repeat(64),
   credits:{available:100,frozen:0,consumed:0,expiringSoon:0,expiringAt:null},
   hostedCredits:{source:'alipay_ai_pay',available:100,quotaUnit:'POINT',frozen:0,consumed:0,recharged:100,aiConsumptionEnabled:true,commercial:true},
   subscription:{status:'none'},
   catalog:{products:[],pricing:[{operation:'text_chat',version:'v1',reserve:5}]},
   taskAccess:{text_chat:{operation:'text_chat',...quoteFields(5,'hosted'),enabled:true,source:'hosted',availableCredits:100,reserve:null,blockedReason:null,ruleVersion:'v1'}},
   ledger:{entries:[]},orders:{entries:[]},tasks:{entries:[]},lottery:{available:false},lotteryHistory:{entries:[]},
  }
  let quoteCalls=0
  let resolveSlowQuote!:(v:unknown)=>void
  let chatSendCalls=0
  vi.mocked(mockedInvoke).mockImplementation(async(cmd,args)=>{
   const a=args as Record<string,unknown>
   if(cmd==='billing_status')return {status:'connected_cloud',testMode:false}
   if(cmd==='billing_snapshot')return snapshot
   if(cmd==='billing_wallet_request'&&(a?.input as {action?:string})?.action==='quote'){
    quoteCalls++
    if(quoteCalls===1)return {operation:'text_chat',...quoteFields(5,'hosted'),enabled:true,source:'hosted',availableCredits:100,reserve:5,blockedReason:null,ruleVersion:'v1'}
    return new Promise(resolve=>{resolveSlowQuote=resolve})
   }
   if(cmd==='image_chat_list')return []
   if(cmd==='image_chat_create')return {id:'chat-1',title:'',updatedAt:'',messages:[]}
   if(cmd==='image_chat_send'){chatSendCalls++;return {id:'chat-1',title:'你好',updatedAt:'',messages:[]}}
   if(cmd==='image_chat_vision_capability')return {available:true,model:'gpt-5.5',configToken:'managed'}
   if(cmd==='mvp_image_capability')return {available:true,channelId:'managed',model:'gpt-image-2',configToken:'managed',config:null}
   if(cmd==='list_images')return []
   return {}
  })

  render(<ManagedWorkbench onSettings={vi.fn()}/>)
  const input=await screen.findByLabelText('发送消息')
  fireEvent.change(input,{target:{value:'帮我分析秋冬女包卖点'}})
  const sendBtn=screen.getByRole('button',{name:'发送'})
  await waitFor(()=>expect(quoteCalls).toBe(1))
  await waitFor(()=>expect(sendBtn).toBeEnabled())

  // First click starts 1150ms slow re-quote; button must disable synchronously before await
  fireEvent.click(sendBtn)
  expect(sendBtn).toBeDisabled()
  await new Promise(r=>setTimeout(r,140))
  // Second click + Enter within 140ms must both be dropped by synchronous mutex lock
  fireEvent.click(sendBtn)
  fireEvent.keyDown(input,{key:'Enter'})
  expect(quoteCalls).toBe(2)
  expect(chatSendCalls).toBe(0)

  await act(async()=>resolveSlowQuote({operation:'text_chat',...quoteFields(5,'hosted'),enabled:true,source:'hosted',availableCredits:100,reserve:5,blockedReason:null,ruleVersion:'v1'}))
  await waitFor(()=>expect(chatSendCalls).toBe(1))
  expect(quoteCalls).toBe(2)
 } finally {
  vi.doUnmock('../appMode')
  vi.resetModules()
 }
}, 15_000)

it('managed desktop discards stale allow when a newer rejection arrives out of order, sending 0 image_chat_send',async()=>{
 vi.resetModules()
 vi.doMock('../appMode',()=>({PERSONAL_API:false,APP_MODE:'production',MODE_LABEL:'生产模式',APP_VERSION:'1.0.21'}))
 try {
  const {default:ManagedWorkbench} = await import('./ImageWorkbench')
  const {invoke:mockedInvoke} = await import('@tauri-apps/api/core')
  const snapshot={
   status:'connected_cloud',testMode:false,email:'cloud@example.test',requestScope:'s'.repeat(64),
   credits:{available:5,frozen:0,consumed:0,expiringSoon:0,expiringAt:null},
   hostedCredits:{source:'alipay_ai_pay',available:5,quotaUnit:'POINT',frozen:0,consumed:0,recharged:5,aiConsumptionEnabled:true,commercial:true},
   subscription:{status:'none'},
   catalog:{products:[],pricing:[{operation:'text_chat',version:'v1',reserve:10}]},
   taskAccess:{text_chat:{operation:'text_chat',...quoteFields(5,'hosted'),enabled:true,source:'hosted',availableCredits:5,reserve:null,blockedReason:null,ruleVersion:'v1'}},
   ledger:{entries:[]},orders:{entries:[]},tasks:{entries:[]},lottery:{available:false},lotteryHistory:{entries:[]},
  }
  let quoteCalls=0
  let resolveStaleSubmitQuote!:(v:unknown)=>void
  let chatSendCalls=0
  vi.mocked(mockedInvoke).mockImplementation(async(cmd,args)=>{
   const a=args as Record<string,unknown>
   if(cmd==='billing_status')return {status:'connected_cloud',testMode:false}
   if(cmd==='billing_snapshot')return snapshot
   if(cmd==='billing_wallet_request'&&(a?.input as {action?:string})?.action==='quote'){
    quoteCalls++
    if(quoteCalls===1)return {operation:'text_chat',...quoteFields(5,'hosted'),enabled:true,source:'hosted',availableCredits:5,reserve:5,blockedReason:null,ruleVersion:'v1'}
    if(quoteCalls===2)return new Promise(resolve=>{resolveStaleSubmitQuote=resolve})
    return {operation:'text_chat',enabled:false,source:'hosted',availableCredits:5,reserve:6,blockedReason:'insufficient_credits',ruleVersion:'v1'}
   }
   if(cmd==='image_chat_list')return []
   if(cmd==='image_chat_create')return {id:'chat-1',title:'',updatedAt:'',messages:[]}
   if(cmd==='image_chat_send'){chatSendCalls++;return {id:'chat-1',title:'',updatedAt:'',messages:[]}}
   if(cmd==='image_chat_vision_capability')return {available:true,model:'gpt-5.5',configToken:'managed'}
   if(cmd==='mvp_image_capability')return {available:true,channelId:'managed',model:'gpt-image-2',configToken:'managed',config:null}
   if(cmd==='list_images')return []
   return {}
  })

  render(<ManagedWorkbench onSettings={vi.fn()}/>)
  const input=await screen.findByLabelText('发送消息')
  fireEvent.change(input,{target:{value:'初始短句'}})
  const sendBtn=screen.getByRole('button',{name:'发送'})
  await waitFor(()=>expect(quoteCalls).toBe(1))
  await waitFor(()=>expect(sendBtn).toBeEnabled())

  // Start submit re-quote (call #2, held slow)
  fireEvent.click(sendBtn)
  await waitFor(()=>expect(quoteCalls).toBe(2))

  // While call #2 is still pending, user edits input -> call #3 resolves FIRST with insufficient_credits
  fireEvent.change(input,{target:{value:'更长的文本输入触发差1额度不足'}})
  await waitFor(()=>expect(quoteCalls).toBe(3))
  await screen.findByText(/可用 Credits 不足/)
  expect(sendBtn).toBeDisabled()

  // Now stale call #2 resolves LATE with enabled=true -> MUST NOT overwrite rejection or call image_chat_send!
  await act(async()=>resolveStaleSubmitQuote({operation:'text_chat',...quoteFields(5,'hosted'),enabled:true,source:'hosted',availableCredits:5,reserve:5,blockedReason:null,ruleVersion:'v1'}))
  await new Promise(r=>setTimeout(r,50))
  expect(chatSendCalls).toBe(0)
  expect(screen.getByText(/可用 Credits 不足/)).toBeInTheDocument()
  expect(sendBtn).toBeDisabled()
 } finally {
  vi.doUnmock('../appMode')
  vi.resetModules()
 }
}, 15_000)
