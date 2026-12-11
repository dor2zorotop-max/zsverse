import {label as uiLabel} from '../web/siteLocale'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { PERSONAL_API } from '../appMode'
import { WorkbenchBilling, useWorkbenchBilling } from '../features/billing/WorkbenchBilling'
import { VoiceInput } from '../components/VoiceInput'
import { DocumentAttachment, documentPrompt, type AttachedDocument } from '../components/DocumentAttachment'
import { readDocument } from '../components/readDocument'
import {useEffect,useMemo,useRef,useState} from 'react'
import {Popover,Tooltip} from 'antd'
import {PlusOutlined,ArrowUpOutlined,SettingOutlined,EditOutlined,DeleteOutlined,MenuOutlined} from '@ant-design/icons'
import {open} from '@tauri-apps/plugin-dialog'
import {libraryApi,libraryError,type ImageCapability} from './libraryApi'
import {UIButton,UIInput,UITextArea,UISelect,UIDialog} from './ui'
import {tx} from './locale'
import {notify} from './toast'
import {imageAspects,imagesChanged} from './imageWorkflow'
import {useLibraryImages} from './useLibraryImages'
import ImageThumbnail from './ImageThumbnail'
import ImageName from './ImageName'
import {DownloadImage} from './ImageDownload'
import {chatApi,sendChat,stopChat,routeMessage,billableOperation,imageCount,imageAspect,imageSize,generationDefaults,IMAGE_GENERATION_QUALITY,useChatTasks,type ImageConversation,type ChatSend,type VisionCapability} from './imageChat'

type Reference={path:string;name:string;preview:string}
type Composer={replacesMessageId?:string;text:string;refs:Reference[];constraints:string;selected?:string;document?:AttachedDocument;intent:'auto'|'chat'|'text'|'local'|'reference'|'edit'|'vision';count:number;aspect:string}
const blank=(defaults?:Partial<Composer>):Composer=>({text:'',refs:[],constraints:'',intent:'auto',count:1,aspect:'1:1',...defaults})
export default function ImageWorkbench({onSettings,imageStudio=false}:{onSettings:()=>void;imageStudio?:boolean}){
 const billing=useWorkbenchBilling('image-workbench')
 const [chats,setChats]=useState<ImageConversation[]>([]),[active,setActive]=useState(''),[cap,setCap]=useState<ImageCapability|null>(null)
 const [composers,setComposers]=useState<Record<string,Composer>>({})
 const [vision,setVision]=useState<VisionCapability|null>(null)
 const [loading,setLoading]=useState(true),[preparing,setPreparing]=useState(false),[error,setError]=useState(''),[history,setHistory]=useState(false)
 const [historyQuery,setHistoryQuery]=useState('')
 const [renaming,setRenaming]=useState<ImageConversation|null>(null),[title,setTitle]=useState(''),[deleting,setDeleting]=useState<ImageConversation|null>(null)
 const guard=useRef(false),refreshSeq=useRef(0),pending=useChatTasks(),{images}=useLibraryImages(),flow=useRef<HTMLDivElement>(null),submissions=useRef(new Map<string,symbol>())
 const current=chats.find(c=>c.id===active),composer=composers[active]??{...blank(generationDefaults(current,cap?.config?.preferences)),constraints:current?.messages.at(-1)?.constraints??''},running=pending.includes(active)
 const resolvedIntent=composer.document?'chat':composer.intent==='auto'?routeMessage(composer.text,!!(composer.refs.length||composer.selected||current?.messages.some(m=>m.imageIds.length)),composer.refs.length>0):composer.intent
 const billedOperation=billableOperation(resolvedIntent)
 const patch=(value:Partial<Composer>)=>setComposers(old=>({...old,[active]:{...(old[active]??composer),...value}}))
 async function refresh(){const seq=++refreshSeq.current;try{const list=await chatApi.list();if(seq===refreshSeq.current){setChats(list);setActive(old=>old&&list.some(c=>c.id===old)?old:list[0]?.id??'');setError('')}}catch(e){setError(libraryError(e))}finally{setLoading(false)}}
 useEffect(()=>{const invalidate=()=>{refreshSeq.current+=1};void refresh();const update=()=>void refresh();window.addEventListener('image-chats-changed',update);void chatApi.visionCapability().then(setVision).catch(()=>setVision(null));void libraryApi.imageCapability().then(setCap).catch(e=>setError(libraryError(e)));return()=>{invalidate();window.removeEventListener('image-chats-changed',update)}},[])
 useEffect(()=>{if(flow.current)flow.current.scrollTop=flow.current.scrollHeight},[active,current?.messages.length,pending.length])
 // Pending jobs are owned by the shared store/Rust; changing or closing this view cannot cancel them.
 useEffect(()=>{if(!pending.length)return;const timer=setInterval(()=>void refresh(),1200);return()=>clearInterval(timer)},[pending.length])
 async function create(){if(guard.current)return;guard.current=true;try{const chat=await chatApi.create();setChats(old=>[chat,...old]);setActive(chat.id);setComposers(old=>({...old,[chat.id]:blank({count:composer.count,aspect:composer.aspect})}));setHistory(false)}catch(e){notify(libraryError(e),'error')}finally{guard.current=false}}
 const attachDropped = useRef<(paths: string[]) => void>(() => {})
 useEffect(()=>{
  let active=true
  let off:(()=>void)|undefined
  if (!('__TAURI_INTERNALS__' in window)) return
  void getCurrentWindow().onDragDropEvent(event=>{
   if(active&&event.payload.type==='drop')attachDropped.current(event.payload.paths)
  }).then(unsubscribe=>{if(active)off=unsubscribe;else unsubscribe()}).catch(()=>{})
  return()=>{active=false;off?.()}
 },[])
 attachDropped.current=paths=>{if(!running)void upload(paths)}
 async function attachDocument(file:File){
  if(guard.current||running)return
  guard.current=true;setPreparing(true)
  try{
   const document=await readDocument(file)
   setComposers(old=>({...old,[active]:{...(old[active]??composer),document,refs:[],selected:undefined,intent:'auto'}}))
  }catch(error){notify(error instanceof Error ? error.message : '文档无法读取。','error')}
  finally{guard.current=false;setPreparing(false)}
 }
 async function upload(dropped?:string[]){if(guard.current)return;guard.current=true;setPreparing(true);const id=active;try{
  const chosen=dropped??await open({multiple:true,filters:[{name:tx('图片'),extensions:['png','jpg','jpeg','webp']}]});if(!chosen)return
  const paths=[...new Set([...composer.refs.map(r=>r.path),...(Array.isArray(chosen)?chosen:[chosen])])];if(paths.length>6){notify(tx('最多选择6张参考图片'),'error');return}
  const refs=await Promise.all(paths.map(async path=>composer.refs.find(r=>r.path===path)??{path,name:path.split(/[\\/]/).pop()??'',preview:await libraryApi.referencePreview(path)}))
  setComposers(old=>({...old,[id]:{...(old[id]??blank()),refs,intent:'auto',selected:undefined,document:undefined}}))
 }catch(e){notify(libraryError(e),'error')}finally{guard.current=false;setPreparing(false)}}
 async function submit(id:string,value:Composer){
  if(guard.current||pending.includes(id))return
  if(value.document){
   if(!value.text.trim()){notify('请告诉我如何处理这份文档。','error');return}
   const input=documentPrompt(value.text,value.document)
   if([...input].length>3000){notify('问题和文档摘录合计过长，请缩短问题。','error');return}
   value={...value,intent:'chat'}
  }
  const chat=chats.find(c=>c.id===id),hasImage=!!(value.refs.length||value.selected||chat?.messages.some(m=>m.imageIds.length))
  if(value.intent==='auto'){
   const intent = routeMessage(value.text,hasImage,value.refs.length>0)
   value={...value,intent:imageStudio && intent==='chat' && !hasImage ? 'text' : intent}
  }
  if(value.intent==='reference'){notify(tx('当前通道尚不支持参考图生成或修改，未发送请求。'),'error');return}
  if(!value.text.trim()&&!value.refs.length){notify(tx('请输入内容或上传图片'),'error');return}
  if(value.intent==='vision'||value.intent==='edit'){
   if(!value.text.trim()){notify(tx('请输入想了解的图片问题'),'error');return}
   if(value.refs.length>1){notify(tx('图片问答每次支持一张图片，请移除多余图片'),'error');return}
   if(!hasImage){notify(tx('请先上传或选择当前对话中的图片'),'error');return}
  }
  if(['chat','vision','edit'].includes(value.intent)&&!vision?.available){notify(tx('当前通道尚未启用图片理解'),'error');return}
  if(value.intent==='text'||value.intent==='edit'){
   try{value={...value,count:imageCount(value.text,value.intent==='edit'?1:value.count),aspect:value.intent==='text'?imageAspect(value.text,value.aspect):value.aspect}}catch(e){notify(libraryError(e),'error');return}
   if((value.intent==='edit'||cap?.config?.protocol==='responses_image_tool')&&value.count!==1){notify(tx('当前图片接口每次只支持1张图片'),'error');return}
   if(value.intent==='text'&&!cap?.available){notify(tx('当前未配置可用图片模型'),'error');return}
   if(value.intent==='text'&&hasImage&&routeMessage(value.text,true)==='edit'){notify(tx('这是原图修改要求，请选择图片编辑模式'),'error');return}
  }
  guard.current=true;setPreparing(true)
  let sessionId=id,preparationReleased=false
  const submission=Symbol();submissions.current.set(id,submission)
  try{
   if(!sessionId){const created=await chatApi.create();sessionId=created.id;setChats(old=>[created,...old]);setActive(sessionId);submissions.current.set(sessionId,submission)}
   const useBytes=value.intent==='vision'||value.intent==='edit'
   const imported=value.refs.length&&!useBytes?await libraryApi.importImages(value.refs.map(r=>r.path),'reference',!PERSONAL_API):[];if(imported.length)imagesChanged()
   const text=value.document?documentPrompt(value.text,value.document):value.text
   const input:ChatSend={sessionId,text,intent:value.intent as ChatSend['intent'],replacesMessageId:value.replacesMessageId,attachmentPaths:useBytes?value.refs.map(r=>r.path):[],imageIds:imported.map(i=>i.id),selectedImageId:useBytes?value.selected:undefined,constraints:value.constraints,vision:['vision','chat','edit'].includes(value.intent)?{confirmed:true,configToken:vision!.configToken}:undefined,generation:value.intent==='text'?{draftId:'',channelId:cap!.channelId,model:cap!.model,configToken:cap!.configToken,prompt:value.text,confirmed:true,options:{action:'generate_from_prompt',count:value.count,aspect:value.aspect,...((cap!.config?.protocol==='images'||cap!.configToken==='managed')?{quality:IMAGE_GENERATION_QUALITY}:{}),referenceIds:[],referencePaths:[],allowWithoutReferences:true,edit:false}}:null}
   const job=sendChat(input)
   const nextComposer: Composer = {...value,text:'',refs:[],selected:undefined,document:undefined,replacesMessageId:undefined,intent:'auto'}
   // Clear the consumed target. The backend resolves the latest successful image on follow-up.
   setComposers(old=>({...old,[id]:nextComposer,[sessionId]:nextComposer}))
   guard.current=false;setPreparing(false);preparationReleased=true
   await job;await refresh()
  }catch(e){if(submissions.current.get(sessionId)===submission)notify(libraryError(e),'error')}
  finally{if(!preparationReleased&&submissions.current.get(sessionId)===submission){guard.current=false;setPreparing(false)}}
 }
 const imagesById=useMemo(()=>new Map(images.map(image=>[image.id,image])),[images])
 const conversationImages=useMemo(()=>{
   const ids=new Set(current?.messages.flatMap(message=>message.imageIds))
   return Array.from(ids).flatMap(id=>imagesById.get(id)??[])
 },[current,imagesById])
 const messageImages=(ids:string[])=>ids.flatMap(id=>imagesById.get(id)??[])
 const options=<div className="chat-options"><label>{tx('比例')}<UISelect aria-label={tx('比例')} value={composer.aspect} onChange={e=>patch({aspect:e.target.value})}>{imageAspects.map(a=><option key={a}>{a}</option>)}</UISelect></label><label>{tx('数量')}<UISelect aria-label={tx('数量')} value={composer.count} onChange={e=>patch({count:Number(e.target.value)})}>{(cap?.config?.protocol==='responses_image_tool'?[1]:cap?.configToken==='managed'?[1,2,3,4]:[1,2,3,4,5,6]).map(n=><option key={n} value={n}>{n}</option>)}</UISelect></label>{(cap?.config?.protocol==='images'||cap?.configToken==='managed')&&<><p>{tx('文生图默认请求高质量参数（high），实际处理以服务商为准。')}</p><small>{tx('仅用于文字生图，不用于图片问答或图片编辑。')}</small><p>{tx('高质量或高分辨率请求可能产生更高费用，实际费用以服务商账单为准。目前本站具体价格和失败计费规则尚未确认。')}</p></>}<label>{tx('保持这些文字约束')}<UITextArea aria-label={tx('保持这些文字约束')} rows={3} maxLength={1000} value={composer.constraints} onChange={e=>patch({constraints:e.target.value})}/></label><small>{cap?.model??tx('尚未配置')} · {tx('仅支持文生图')}</small><p>{tx('文生图不发送原图；图片编辑发送所选原图。编辑效果请检查结果。')}</p><UIButton onClick={onSettings}>{tx('前往设置')}</UIButton></div>
 return <div className={`conversation-workbench ${PERSONAL_API?'':'consumer-chat'}`}>
 <aside className={`chat-history ${history?'expanded':''}`} aria-label={tx('历史对话')}><UIButton onClick={()=>void create()} disabled={preparing}><PlusOutlined aria-hidden="true"/>{tx('新建聊天')}</UIButton>{!PERSONAL_API&&<UIInput aria-label="搜索对话" placeholder="搜索对话" value={historyQuery} onChange={event=>setHistoryQuery(event.target.value)}/>}<div className="chat-session-list">{chats.filter(chat=>chat.title.toLowerCase().includes(historyQuery.trim().toLowerCase())).map(chat=><div key={chat.id} className={`chat-session ${chat.id===active?'selected':''}`}><button onClick={()=>{setActive(chat.id);setHistory(false)}} aria-current={chat.id===active?'page':undefined}>{chat.title||tx('新的对话')}{pending.includes(chat.id)&&<span aria-label={tx('生成中')}> ···</span>}</button><button aria-label={tx('重命名对话 {{title}}',{title:chat.title||tx('新的对话')})} onClick={()=>{setRenaming(chat);setTitle(chat.title)}}><EditOutlined aria-hidden="true"/></button><button aria-label={tx('删除对话 {{title}}',{title:chat.title||tx('新的对话')})} disabled={pending.includes(chat.id)||chat.messages.some(m=>m.status==='running')} onClick={()=>setDeleting(chat)}><DeleteOutlined aria-hidden="true"/></button></div>)}</div></aside>
 <section className="chat-main"><header className="chat-heading"><UIButton aria-label={tx('历史对话')} onClick={()=>setHistory(v=>!v)}><MenuOutlined aria-hidden="true"/></UIButton><span>{current?.title||tx('新的对话')}</span></header>
 {PERSONAL_API&&billedOperation&&<WorkbenchBilling snapshot={billing} operation={billedOperation}/>}<div className="chat-flow" ref={flow} role="log" aria-label={tx('对话消息')} aria-live="polite">{error&&<p role="alert">{error}<UIButton onClick={()=>void refresh()}>{tx('重试')}</UIButton></p>}{loading?<p role="status">{tx('正在读取…')}</p>:!current?.messages.length&&<div className="chat-empty"><h2>{tx('有什么可以帮你？')}</h2></div>}
 {current?.messages.map(message=><article key={message.id} className={`chat-message ${message.role}`}><span className="chat-role">{tx(message.role==='user'?'你':'AI 助手')}</span>{message.text&&<p>{message.text}</p>}{PERSONAL_API&&message.role==='user'&&message.intent==='text'&&message.requestedQuality&&<small>{tx('当次请求参数：{{quality}} · {{count}} 张 · {{size}}',{quality:message.requestedQuality,count:message.requestedCount,size:imageSize(message.requestedAspect??'1:1')})}</small>}{message.role==='user'&&<UIButton disabled={running} onClick={()=>{patch({text:message.text,refs:[],selected:message.imageIds[0],intent:message.intent==='chat'?'chat':'auto',replacesMessageId:message.id,count:message.requestedCount??composer.count,aspect:message.requestedAspect??composer.aspect});document.querySelector<HTMLTextAreaElement>('.chat-composer textarea')?.focus()}}>{tx('编辑并重新发送')}</UIButton>}{message.role==='assistant'&&(PERSONAL_API||message.status!=='success')&&<p role={message.status==='error'?'alert':'status'}>{message.status==='running'?tx(message.intent==='vision'?'正在分析图片，可停止本地请求。':message.intent==='chat'?'正在回复，可停止本地请求。':'正在生成图片，可停止本地请求。'):message.status==='error'?libraryError(message.error):message.status==='cancelled'?tx('已停止本地请求；上游可能仍在处理或计费。'):message.status==='interrupted'?tx('任务已中断。服务端可能已计费，请核对后再发送。'):message.status==='local'?tx('图片已存入本地，未发送给模型。'):(message.intent==='vision'||message.intent==='chat')?tx('回答已保存'):tx('已保存 {{count}} 张图片',{count:message.imageIds.length})}</p>}
 <div className="chat-message-images">{messageImages(message.imageIds).map(image=><div key={image.id}><ImageThumbnail image={image} group={conversationImages}/>{PERSONAL_API&&<ImageName image={image}/>}<div className="chat-image-actions"><DownloadImage image={image} iconOnly={!PERSONAL_API}/>{!PERSONAL_API&&image.metadata?.referenceOnly&&<UIButton aria-label={uiLabel("保存至素材库")} title={uiLabel("保存至素材库")} onClick={()=>void libraryApi.saveToLibrary(image.id).then(()=>{imagesChanged();notify('已保存至素材库')}).catch(e=>notify(libraryError(e),'error'))}><PlusOutlined aria-hidden="true"/></UIButton>}{PERSONAL_API&&<><UIButton onClick={()=>patch({selected:image.id,intent:'vision',refs:[]})}>{tx('询问这张图片')}</UIButton><UIButton onClick={()=>patch({selected:image.id,intent:'auto',refs:[]})}>{tx('以此图继续')}</UIButton></>}</div></div>)}</div>{message.imageIds.some(id=>!imagesById.has(id))&&<small>{tx('部分图片已从图片库删除，消息仍保留。')}</small>}
 {PERSONAL_API&&message.role==='assistant'&&message.context&&<details><summary>{tx(message.intent==='vision'?'本次问答上下文（另附图片）':'本次文字上下文')}</summary><pre>{message.context}</pre></details>}</article>)}
 </div>
 <div className="chat-composer-area">{composer.selected&&<div className="chat-reference-notice"><span>{images.find(i=>i.id===composer.selected)?.name??tx('所选图片')} · {tx(composer.intent==='vision'?'本次会发送这张图片进行分析':'已选择当前图片，将按本次问题进行分析或编辑')}</span><UIButton onClick={()=>patch({selected:undefined,intent:'text'})}>{tx('改为独立文生图')}</UIButton></div>}
 {composer.refs.length>0&&<div className="chat-upload-strip">{composer.refs.map(r=><figure key={r.path}><img src={r.preview} alt={r.name}/><UIButton aria-label={tx('移除参考图 {{name}}',{name:r.name})} onClick={()=>patch({refs:composer.refs.filter(x=>x.path!==r.path)})}>×</UIButton></figure>)}</div>}
 {PERSONAL_API&&<><div className="chat-local-warning"><small>{tx('请求可能产生第三方费用，金额以服务商账单为准。')}</small><label>{tx('发送方式')}<UISelect aria-label={tx('发送方式')} value={composer.intent} onChange={e=>patch({intent:e.target.value as Composer['intent']})}><option value="chat">{tx('普通聊天')}</option><option value="auto">{tx('自动识别')}</option><option value="edit">{tx('图片编辑')}</option><option value="vision">{tx('图片问答')}</option><option value="text">{tx('文字生图')}</option><option value="local">{tx('仅保存图片')}</option></UISelect></label>{composer.intent==='vision'&&<small>{tx('每次发送一张图片；后续追问会重新发送当前图片，可能产生费用。')}</small>}{composer.refs.length>0&&<><UIButton onClick={()=>patch({intent:'local'})}>{tx('只保存到对话')}</UIButton><UIButton onClick={()=>patch({intent:'text'})}>{tx('仅按文字生成')}</UIButton></>}{composer.intent==='vision'&&!composer.selected&&!composer.refs.length&&current?.messages.some(m=>m.imageIds.length)&&<small>{tx('当前引用：{{name}}',{name:images.find(i=>i.id===current.messages.filter(m=>m.imageIds.length).at(-1)?.imageIds.at(-1))?.name??tx('图片不可用')})}</small>}</div>
 <p className="chat-request-summary" role="status">{(()=>{const intent=composer.intent==='auto'?routeMessage(composer.text,!!(composer.refs.length||composer.selected||current?.messages.some(m=>m.imageIds.length)),composer.refs.length>0):composer.intent;if(intent!=='text'&&intent!=='edit')return tx(intent==='vision'?(composer.refs.length||composer.selected||current?.messages.some(m=>m.imageIds.length)?'图片问答 · 发送1张图片':'图片问答 · 请先上传或选择图片'):intent==='local'?'仅保存图片':'普通聊天 · 不发送图片');try{const count=imageCount(composer.text,intent==='edit'?1:composer.count);return intent==='edit'?(composer.refs.length||composer.selected||current?.messages.some(m=>m.imageIds.length)?tx('图片编辑 · {{count}} 张',{count}):tx('图片编辑 · 请先上传或选择图片')):tx('文字生图 · {{count}} 张 · {{aspect}} · {{size}} · {{quality}}',{count,aspect:imageAspect(composer.text,composer.aspect),size:imageSize(imageAspect(composer.text,composer.aspect)),quality:(cap?.config?.protocol==='images'||cap?.configToken==='managed')?IMAGE_GENERATION_QUALITY:'low'})}catch(e){return libraryError(e)}})()}</p>
 {composer.intent==='auto'&&<small>{tx('请核对上方任务类型；若与意图不符，请在“发送方式”中明确选择后再发送。')}</small>}</>}
 <div className="chat-composer"><UITextArea aria-label={tx('发送消息')} placeholder={tx(composer.intent==='vision'?'想了解这张图片的什么？':composer.intent==='text'?'描述你想生成的图片':'输入消息…')} value={composer.text} rows={2} maxLength={3000} onChange={e=>patch({text:e.target.value})} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void submit(active,composer)}}}/>
 <div className="chat-composer-tools"><Tooltip title={tx('上传参考图')}><UIButton aria-label={tx('上传参考图')} disabled={preparing||running} onClick={()=>void upload()}><PlusOutlined aria-hidden="true"/></UIButton></Tooltip>{!imageStudio&&<DocumentAttachment selected={composer.document} onFile={file=>void attachDocument(file)} onRemove={()=>patch({document:undefined})} disabled={preparing||running}/>}{PERSONAL_API&&<Popover trigger="click" content={options}><UIButton aria-label={tx('生成选项')}><SettingOutlined aria-hidden="true"/></UIButton></Popover>}<span className="chat-composer-spacer"/><VoiceInput key={active} disabled={preparing||running} onText={text=>setComposers(old=>{
  const value=old[active]??composer
  return {...old,[active]:{...value,text:[value.text,text].filter(Boolean).join(' ').slice(0,3000)}}
 })} windowsFallback={()=>{
  document.querySelector<HTMLTextAreaElement>('.chat-composer textarea')?.focus()
  notify('按 Win + H 开始 Windows 语音输入。')
 }}/><UIButton className="primary" aria-label={tx(running?'停止':'发送')} disabled={preparing||(!running&&!composer.text.trim()&&!composer.refs.length)} onClick={()=>{if(running)void stopChat(active).then(()=>refresh()).catch(e=>notify(libraryError(e),'error'));else void submit(active,composer)}}>{running?'■':<ArrowUpOutlined aria-hidden="true"/>}</UIButton></div></div>
 {running&&<p role="status" className="chat-task-status">{tx('正在处理请求，可停止本地等待；远端可能仍会计费。')}</p>}
 </div></section>
 {renaming&&<UIDialog title={tx('重命名对话')} onClose={()=>setRenaming(null)}><UIInput autoFocus aria-label={tx('对话名称')} maxLength={80} value={title} onChange={e=>setTitle(e.target.value)}/><UIButton disabled={!title.trim()} onClick={async()=>{try{await chatApi.rename(renaming.id,title);setRenaming(null);await refresh();notify(tx('对话已重命名'))}catch(e){notify(libraryError(e),'error')}}}>{tx('保存')}</UIButton></UIDialog>}
 {deleting&&<UIDialog title={tx('删除对话')} onClose={()=>setDeleting(null)}><p>{tx('仅删除此对话和消息，图片库与草稿中的图片保留。')}</p><UIButton className="danger" onClick={async()=>{try{await chatApi.delete(deleting.id);setDeleting(null);await refresh();notify(tx('对话已删除'))}catch(e){notify(libraryError(e),'error')}}}>{tx('确认删除')}</UIButton></UIDialog>}
 </div>
}
