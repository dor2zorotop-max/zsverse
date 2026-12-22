import { ActionButton } from '../components/GlassControls'
import { ImageQuality, type Quality } from '../components/ImageQuality'
import { useTaskModel } from '../features/billing/TaskModel'
import { QuoteAmount } from '../features/billing/TaskAmounts'
import { quoteChanged, unresolved } from '../features/billing/taskQuote'
import { AssistantComposer } from '../components/AssistantComposer'
import { MessageCopy } from '../components/MessageCopy'
import { UploadTray } from '../byunie/upload-tile/UploadTray'
import { useQuotedSend } from '../features/billing/useQuotedSend'
import { DesktopTask } from './DesktopTask'
import { SampleGallery } from '../web/SampleGallery'
import { useSamples, type SampleCard } from '../web/samples'
import { invoke } from '@tauri-apps/api/core'
import { FolderPlus, Images, ImagePlus, Sparkles } from 'lucide-react'
import { SaveToCloudFolderModal, createDesktopCloudBackend, type ArchivableImage } from '../components/SaveToCloudFolderModal'
import { label as uiLabel, readLanguage } from '../web/siteLocale'
import './image-workbench-v3.css'
import './image-studio-workbench.css'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { PERSONAL_API } from '../appMode'
import { WorkbenchBilling, useWorkbenchAccount } from '../features/billing/WorkbenchBilling'
import { validateAuthoritativeQuote } from '../features/billing/taskQuote'
import { walletRequest, type TaskAccessEntry } from '../features/billing/wallet'
import { blockedReasonMessage, normalizeBlockedReason } from '../components/BillingErrorNotice'
import { useSiteLanguage } from '../web/siteLocale'
import { VoiceInput } from '../components/VoiceInput'
import { documentPrompt, type AttachedDocument } from '../components/DocumentAttachment'
import { AiGenerationState, AiImageReveal } from '../components/AiGenerationState'
import { MAX_ATTACHMENTS, releaseAttachments, type UploadedAttachment } from '../web/attachments'
import { chatSelection, needsAttachmentIds, selectChatFiles, uploadChatFiles } from './chatAttachments'
import {useEffect,useMemo,useRef,useState} from 'react'
import { ZsAssistantMenu } from '../components/ZsAssistantMenu'
import { LibraryImageMove } from '../components/LibraryFolders'
import {Modal,Popover} from 'antd'
import {PlusOutlined,SettingOutlined,EditOutlined,DeleteOutlined} from '@ant-design/icons'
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
type Composer={replacesMessageId?:string;text:string;items:UploadedAttachment[];refs:Reference[];constraints:string;selected?:string;document?:AttachedDocument;intent:'auto'|'chat'|'text'|'local'|'reference'|'edit'|'vision';count:number;aspect:string}
const blank=(defaults?:Partial<Composer>):Composer=>({text:'',refs:[],items:[],constraints:'',intent:'auto',count:1,aspect:'1:1',...defaults})
export function imageStudioGenerationDefaults(chat?: ImageConversation, preferences?: { count: number; aspect: string } | null) {
  const explicit = chat?.messages.some(message => message.role === 'user' && message.intent === 'text')
  return explicit ? generationDefaults(chat, preferences) : { count: 1, aspect: '3:4' }
}
function StudioGallery({ onApply }: { onApply: (sample: SampleCard) => void }) {
  const samples = useSamples()
  return <SampleGallery samples={samples} marquee onApply={onApply} />
}

function StudioDiagonalBackdrop() {
  const samples = useSamples().slice(0, 10)
  if (!samples.length) return null
  return (
    <div className="zv-studio-diag-bg" aria-hidden="true">
      <div className="zv-diag-row row-odd">
        {[...samples, ...samples].map((item, idx) => (
          <img key={`desk-d1-${item.id}-${idx}`} src={item.src} alt="" loading="lazy" decoding="async" />
        ))}
      </div>
      <div className="zv-diag-row row-even">
        {[...samples.slice().reverse(), ...samples.slice().reverse()].map((item, idx) => (
          <img key={`desk-d2-${item.id}-${idx}`} src={item.src} alt="" loading="lazy" decoding="async" />
        ))}
      </div>
    </div>
  )
}

export default function ImageWorkbench({onSettings,imageStudio=false}:{onSettings:()=>void;imageStudio?:boolean}){
 const [galleryOpen, setGalleryOpen] = useState(false)
 const desktopCloudBackend = useMemo(createDesktopCloudBackend, [])
 const [archiveModal, setArchiveModal] = useState<{ title: string; text: string; images: ArchivableImage[] } | null>(null)
 const {snapshot:billing,cloud}=useWorkbenchAccount('image-workbench')
 const [accepted,setAccepted]=useState<Record<string,string>>({})
 const [lastOperation,setLastOperation]=useState('')
 const {copy}=useSiteLanguage()
 const [displayName,setDisplayName]=useState('')
 useEffect(()=>{
  let alive=true
  const syncProfile=async()=>{
   if(!('__TAURI_INTERNALS__' in window))return
   try{
    const p=await invoke<{displayName?:string}>('billing_account_request',{input:{action:'profile'}})
    if(alive&&typeof p?.displayName==='string')setDisplayName(p.displayName.trim())
   }catch{/* unauthenticated or test stub */}
  }
  void syncProfile()
  const onSynced=(event:Event)=>{
   const detail=(event as CustomEvent<{displayName?:string}>).detail
   if(alive&&typeof detail?.displayName==='string')setDisplayName(detail.displayName.trim())
  }
  const onIdentity=()=>{setAccepted({});setLastOperation('');++submitSeqRef.current;++quoteSeq.current;setQuoteState({status:'idle',sig:'',entry:null});void syncProfile()}
  window.addEventListener('zs-profile-synced',onSynced)
  window.addEventListener('zs-account-updated',onIdentity)
  window.addEventListener('billing-identity-changed',onIdentity)
  return()=>{
   alive=false
   window.removeEventListener('zs-profile-synced',onSynced)
   window.removeEventListener('zs-account-updated',onIdentity)
   window.removeEventListener('billing-identity-changed',onIdentity)
  }
 },[])
 const [chats,setChats]=useState<ImageConversation[]>([]),[active,setActive]=useState(''),[cap,setCap]=useState<ImageCapability|null>(null)
 const [composers,setComposers]=useState<Record<string,Composer>>({})
 const [vision,setVision]=useState<VisionCapability|null>(null)
 const [loading,setLoading]=useState(true),[preparing,setPreparing]=useState(false),[error,setError]=useState(''),[history,setHistory]=useState(false)
 const [quoteState,setQuoteState]=useState<{status:'idle'|'pending'|'ready'|'error';sig:string;entry:TaskAccessEntry|null}>({status:'idle',sig:'',entry:null})
 const [quoteRefresh,setQuoteRefresh]=useState(0)
 const quoteSeq=useRef(0),submitSeqRef=useRef(0),latestQuoteSigRef=useRef(''),mountedRef=useRef(true)
 useEffect(()=>{mountedRef.current=true;return()=>{mountedRef.current=false;++submitSeqRef.current;++quoteSeq.current}},[])
 const [historyQuery,setHistoryQuery]=useState('')
 const [renaming,setRenaming]=useState<ImageConversation|null>(null),[title,setTitle]=useState(''),[deleting,setDeleting]=useState<ImageConversation|null>(null)
 const guard=useRef(false),refreshSeq=useRef(0),pending=useChatTasks(),{images}=useLibraryImages(),flow=useRef<HTMLDivElement>(null),submissions=useRef(new Map<string,symbol>())
 const current=chats.find(c=>c.id===active),composer=composers[active]??{...blank(imageStudio ? imageStudioGenerationDefaults(current,cap?.config?.preferences) : generationDefaults(current,cap?.config?.preferences)),constraints:current?.messages.at(-1)?.constraints??''},running=pending.includes(active)
 const studioIntent=(value:Composer)=>value.refs.length||value.selected?'edit' as const:'text' as const
 const hasCurrentImage = !!(composer.refs.length||composer.selected||current?.messages.some(m=>m.imageIds.length))
 const batch = needsAttachmentIds(composer.items)
 const resolvedIntent=imageStudio?studioIntent(composer):batch || composer.document?'chat':composer.intent==='auto'?routeMessage(composer.text,hasCurrentImage,composer.refs.length>0):composer.intent
 const billedOperation=billableOperation(resolvedIntent)
 const trimmedComposerText = composer.text.trim()
 const quoteInputText = composer.document ? documentPrompt(trimmedComposerText, composer.document) : trimmedComposerText
 const managed=!PERSONAL_API || cloud || cap?.configToken==='managed' || vision?.configToken==='managed'
 const quoteNeedsRef = billedOperation === 'vision' || billedOperation === 'image_edit'
 const quoteRuleVersion = billedOperation ? (billing?.taskAccess?.[billedOperation]?.ruleVersion ?? billing?.catalog?.pricing?.find(p => p.operation === billedOperation)?.version ?? '') : ''
 const trialImages=billing?.taskAccess?.image_generation ? billing.taskAccess.image_generation.source==='acceptance' : !!billing?.aiAcceptance
 const quoteCount = billedOperation === 'image_edit' ? 1 : (billedOperation === 'image_generation' ? (() => { try { return imageCount(trimmedComposerText, trialImages?1:composer.count) } catch { return composer.count } })() : 1)
 const quoteAspect = billedOperation === 'image_generation' || billedOperation === 'image_edit' ? (() => { try { return imageAspect(trimmedComposerText, composer.aspect) } catch { return composer.aspect } })() : composer.aspect
 const [quality,setQuality]=useState<Quality>('high')
 const managedQuality=managed&&!trialImages?quality:IMAGE_GENERATION_QUALITY
 const taskModel = useTaskModel(managed ? billing?.catalog?.pricing?.find(p => p.operation === billedOperation) : undefined)
 const quoteSig = JSON.stringify([taskModel.params,managedQuality,quoteRefresh,billing?.requestScope,active,current?.updatedAt,composer.constraints,composer.selected,composer.items.map(item => item.id),composer.refs.map(ref=>ref.path),`${billedOperation ?? ''}:${quoteInputText}:${quoteCount}:${quoteAspect}:${hasCurrentImage}:${quoteRuleVersion}`])
 latestQuoteSigRef.current = quoteSig
 async function desktopQuote(value:Composer, intent:string, text:string, aspect:string, count:number) {
  return {
   sessionId:active, text, intent, constraints:value.constraints, selectedImageId:value.selected,
   attachmentPaths:value.refs.map(ref=>ref.path), imageIds:[],
   ...(needsAttachmentIds(value.items) ? {attachmentIds: await uploadChatFiles(value.items)} : {}),
   generation:['text','edit'].includes(intent) ? {
    draftId:'',channelId:cap?.channelId??'',model:cap?.model??'',configToken:'managed',prompt:text,confirmed:true,
    options:{action:'generate_from_prompt',count,aspect,quality:managedQuality,referenceIds:[],referencePaths:[],allowWithoutReferences:true,edit:intent==='edit'},
   } : null,
  }
 }
 const shouldLiveQuote = Boolean(managed && billing && billedOperation && trimmedComposerText && (!quoteNeedsRef || hasCurrentImage))
 useEffect(()=>{
  if(!shouldLiveQuote || !billedOperation){
   setQuoteState({status:'idle',sig:'',entry:null})
   return
  }
  const seq = ++quoteSeq.current
  setQuoteState({status:'pending',sig:quoteSig,entry:null})
  const payload:Record<string,unknown>={origin:'workbench',prompt:quoteInputText}
  Object.assign(payload, taskModel.params)
  if(billedOperation==='image_generation'||billedOperation==='image_edit'){
   payload.quality=managedQuality
   payload.size=imageSize(quoteAspect)
   payload.n=quoteCount
  }
  let alive=true
  const timer=window.setTimeout(()=>{
   void desktopQuote(composer,resolvedIntent,quoteInputText,quoteAspect,quoteCount)
    .then(desktop => {
     if (!alive || seq !== quoteSeq.current) return
     payload.desktop = desktop
     return walletRequest<TaskAccessEntry>({action:'quote',operation:billedOperation,payload}).then(taskModel.checkSelection)
    })
    .then(res=>{if(res && alive && seq===quoteSeq.current)setQuoteState({status:'ready',sig:quoteSig,entry:res})})
    .catch(()=>{if(alive && seq===quoteSeq.current)setQuoteState({status:'error',sig:quoteSig,entry:null})})
  },220)
  return()=>{alive=false;window.clearTimeout(timer)}
 },[shouldLiveQuote,quoteSig,billedOperation,quoteInputText,quoteAspect,quoteCount,quoteNeedsRef])
 const quoteMatchesSig = quoteState.sig === quoteSig
 const activeQuote = quoteMatchesSig && quoteState.status === 'ready' ? quoteState.entry : null
 const liveQuoteCheck = billedOperation ? validateAuthoritativeQuote(activeQuote, billedOperation, billing) : { ok: true as const }
 const quoteBlockReason = managed && !billing ? 'quote_unavailable' as const : managed && billedOperation && shouldLiveQuote
  ? (!quoteMatchesSig || quoteState.status === 'pending')
    ? 'quote_pending' as const
    : quoteState.status === 'error'
      ? 'quote_unavailable' as const
      : cloud && activeQuote?.enabled && !activeQuote.quoteId ? 'quote_unavailable' as const : liveQuoteCheck.ok
        ? null
        : normalizeBlockedReason(liveQuoteCheck.reason)
  : null
 const shownOperation=trimmedComposerText?billedOperation:lastOperation || billedOperation
 const records = billing?.tasks.entries.filter(t=>t.operation===shownOperation) ?? []
 const pendingIds = new Set([
  accepted[shownOperation??''],
  ...billing?.acceptedTasks?.filter(t=>t.operation===shownOperation).map(t=>t.id)??[],
  ...records.filter(t=>unresolved(t.status)).map(t=>t.id),
 ].filter((id):id is string=>!!id))
 const pendingId=pendingIds.size > 0
 const quoteBlocked = quoteBlockReason !== null || !!pendingId
 const canSend = !preparing && !running && Boolean(trimmedComposerText || composer.refs.length)
 const send = useQuotedSend(quoteSig,
  canSend && !pendingId && billedOperation === 'text_chat' && quoteBlockReason === 'quote_pending',
  canSend && !quoteBlocked, () => { if (!guard.current) void submit(active, composer) })
 const quoteBlockedText = quoteBlockReason && quoteBlockReason !== 'quote_pending' ? blockedReasonMessage(quoteBlockReason, readLanguage()) : ''
 const previousItems = useRef<UploadedAttachment[]>([])
 useEffect(() => {
  const items = Object.values(composers).flatMap(entry => entry.items)
  releaseAttachments(previousItems.current.filter(item => !items.includes(item)))
  previousItems.current = items
 }, [composers])
 useEffect(() => () => releaseAttachments(previousItems.current), [])
 const patch=(value:Partial<Composer>)=>setComposers(old=>({...old,[active]:{...(old[active]??composer),...value}}))
 async function refresh(){const seq=++refreshSeq.current;try{const list=await chatApi.list(imageStudio);if(seq===refreshSeq.current){setChats(list);setActive(old=>old&&list.some(c=>c.id===old)?old:list[0]?.id??'');setError('')}}catch(e){setError(libraryError(e))}finally{setLoading(false)}}
 useEffect(()=>{const invalidate=()=>{refreshSeq.current+=1};void refresh();const update=()=>void refresh();window.addEventListener('image-chats-changed',update);void chatApi.visionCapability().then(setVision).catch(()=>setVision(null));void libraryApi.imageCapability().then(setCap).catch(e=>setError(libraryError(e)));return()=>{invalidate();window.removeEventListener('image-chats-changed',update)}},[])
 useEffect(() => {
  const container = flow.current
  if (!container) return
  const scrollToLatest = () => {
    container.scrollTop = container.scrollHeight
    if (imageStudio && !running) {
      const results = container.querySelectorAll('.image-dust-disintegration img')
      results[results.length - 1]?.scrollIntoView?.({ block: 'nearest' })
    }
  }
  scrollToLatest()
  if (imageStudio && !running) {
    container.addEventListener('load', scrollToLatest, true)
    return () => container.removeEventListener('load', scrollToLatest, true)
  }
  const indicator = container.querySelector('.zs-thinking')
  if (!indicator || !window.ResizeObserver) return
  const observer = new ResizeObserver(scrollToLatest)
  observer.observe(indicator)
  return () => observer.disconnect()
 }, [active, current?.messages.length, pending.length, running, imageStudio])
 // Pending jobs are owned by the shared store/Rust; changing or closing this view cannot cancel them.
 useEffect(()=>{if(!pending.length)return;const timer=setInterval(()=>void refresh(),1200);return()=>clearInterval(timer)},[pending.length])
 async function create(){if(guard.current)return;guard.current=true;try{const chat=await chatApi.create(imageStudio);setChats(old=>[chat,...old]);setActive(chat.id);setComposers(old=>({...old,[chat.id]:blank({count:composer.count,aspect:composer.aspect})}));setHistory(false)}catch(e){notify(libraryError(e),'error')}finally{guard.current=false}}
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
 async function upload(dropped?: string[], files?: File[]) {
  if (guard.current || running) return
  guard.current = true
  setPreparing(true)
  try {
   if (!imageStudio) {
    const selection = await selectChatFiles(composer.items, files, dropped)
    if (!selection) return
    if (selection.truncated) notify(copy(['最多添加 15 个附件，已保留前 15 个。','Only the first 15 attachments were kept.']), 'warning')
    patch(chatSelection(selection.items))
    return
   }
   const chosen = dropped ?? await open({multiple:false, filters:[{name:tx('图片'), extensions:['png','jpg','jpeg','webp']}]})
   if (!chosen) return
   const paths = [...new Set([...composer.refs.map(r=>r.path), ...(Array.isArray(chosen)?chosen:[chosen])])]
   if (paths.length > 1) {
    notify(copy(['图片编辑每次只支持一张参考图。','Use one reference image per edit.']), 'error')
    return
   }
   const refs = await Promise.all(paths.map(async path => ({
    path, name:path.split(/[\\/]/).pop() ?? '', preview:await libraryApi.referencePreview(path),
   })))
   patch({refs,intent:'auto',selected:undefined})
  } catch (error) {
  if (error === 'size') notify(copy(['请选择 8 MB 以内的非空文件。','Choose a nonempty file up to 8 MB.']), 'error')
  else if (error === 'total') notify(copy(['附件合计不能超过 32 MiB。','Attachments cannot exceed 32 MiB in total.']), 'error')
  else if (error === 'read' || error === 'unsupported') notify(copy(['无法读取所选文件，请检查文件格式。','Unable to read the selected file. Check the file format.']), 'error')
  else notify(error instanceof Error ? error.message : libraryError(error), 'error')
 } finally {
  guard.current=false
  setPreparing(false)
 }}
 async function submit(id:string,value:Composer){
  if(guard.current||pending.includes(id)||pendingId|| (managed && !billing))return
  if (needsAttachmentIds(value.items)) {
   if (!managed) {
    notify(copy(['多附件聊天需要连接云端账户。','Sign in to use multiple chat attachments.']), 'error')
    return
   }
   value = {...value, intent:'chat'}
  }
  if(value.document){
   if(!value.text.trim()){notify('请告诉我如何处理这份文档。','error');return}
   const input=documentPrompt(value.text,value.document)
   if([...input].length>3000){notify('问题和文档摘录合计过长，请缩短问题。','error');return}
   value={...value,intent:'chat'}
  }
  const chat=chats.find(c=>c.id===id),hasImage=!!(value.refs.length||value.selected||chat?.messages.some(m=>m.imageIds.length))
  if(imageStudio){
   value={...value,intent:studioIntent(value)}
  }else if(value.intent==='auto'){
   const intent = routeMessage(value.text,hasImage,value.refs.length>0)
   value={...value,intent}
  }
  if(value.intent==='reference'){notify(tx('当前通道尚不支持参考图生成或修改，未发送请求。'),'error');return}
  if(!value.text.trim()&&!value.refs.length){notify(tx('请输入内容或上传图片'),'error');return}
  if(value.intent==='vision'||value.intent==='edit'){
   if(!value.text.trim()){notify(tx(value.intent==='edit'?'请描述需要修改的内容。':'请输入想了解的图片问题'),'error');return}
   if(value.refs.length>1){notify(tx('图片问答每次支持一张图片，请移除多余图片'),'error');return}
   if(!hasImage){notify(tx('请先上传或选择当前对话中的图片'),'error');return}
  }
  if(['chat','vision','edit'].includes(value.intent)&&!vision?.available){notify(tx('当前通道尚未启用图片理解'),'error');return}
  if(value.intent==='text'||value.intent==='edit'){
   const activeOp = billableOperation(value.intent)
   const opAccess = activeOp ? billing?.taskAccess?.[activeOp] : undefined
   const isAcc = opAccess ? opAccess.source === 'acceptance' : !!billing?.aiAcceptance
   try{value={...value,count:imageCount(value.text,value.intent==='edit'||isAcc?1:value.count),aspect:imageAspect(value.text,value.aspect)}}catch(e){notify(libraryError(e),'error');return}
   if(!PERSONAL_API && (value.count>4 || (isAcc && value.count>1))){
    notify(copy(['图片数量超出当前授权范围。','Image count exceeds the current allowance.']),'error')
    return
   }
   if((value.intent==='edit'||cap?.config?.protocol==='responses_image_tool')&&value.count!==1){notify(tx('当前图片接口每次只支持1张图片'),'error');return}
   if(value.intent==='text'&&!cap?.available){notify(tx('当前未配置可用图片模型'),'error');return}
   if(value.intent==='text'&&hasImage&&routeMessage(value.text,true)==='edit'){notify(imageStudio?copy(['请上传或选择要编辑的图片。','Upload or select an image to edit.']):tx('这是原图修改要求，请选择图片编辑模式'),'error');return}
  }
  const text=value.document?documentPrompt(value.text.trim(),value.document):value.text.trim()
  let quoteId:string|undefined
  let attachmentIds: string[] | undefined
  guard.current=true;setPreparing(true)
  let sessionId=id,preparationReleased=false
  const submission=Symbol()
  const submitSeq=++submitSeqRef.current
  submissions.current.set(id,submission)
  try{
   if (managed && billing && value.intent !== 'local' && value.intent !== 'auto') {
    const operation = billableOperation(value.intent)
    if (operation) {
     const qSeq = ++quoteSeq.current
     const submittedQuoteSig = latestQuoteSigRef.current
     const quotePayload: Record<string, unknown> = { origin: 'workbench', prompt: text }
     Object.assign(quotePayload, taskModel.params)
     if (operation === 'image_generation' || operation === 'image_edit') {
      quotePayload.quality = managedQuality
      quotePayload.size = imageSize(value.aspect)
      quotePayload.n = value.count
     }
     let freshQuote: TaskAccessEntry
     try {
      const desktop = await desktopQuote(value,value.intent,text,value.aspect,value.count)
      attachmentIds = desktop.attachmentIds
      quotePayload.desktop = desktop
      freshQuote = await walletRequest<TaskAccessEntry>({ action: 'quote', operation, payload: quotePayload }).then(taskModel.checkSelection)
     } catch {
      if (mountedRef.current && qSeq === quoteSeq.current) {
       setQuoteState({ status: 'error', sig: submittedQuoteSig, entry: null })
      }
      if (mountedRef.current && submitSeq === submitSeqRef.current) {
       notify(blockedReasonMessage('quote_unavailable', readLanguage()), 'error')
      }
      return
     }
     if (
      !mountedRef.current ||
      submitSeq !== submitSeqRef.current ||
      qSeq !== quoteSeq.current ||
      submittedQuoteSig !== latestQuoteSigRef.current ||
      submissions.current.get(id) !== submission
     ) {
      return
     }
     setQuoteState({ status: 'ready', sig: submittedQuoteSig, entry: freshQuote })
     if ((cloud && !freshQuote.quoteId) || quoteChanged(activeQuote, freshQuote)) {
      notify(blockedReasonMessage('quote_stale',readLanguage()),'warning')
      return
     }
     quoteId=freshQuote.quoteId
     const check = validateAuthoritativeQuote(freshQuote, operation, billing)
     if (!check.ok) {
      notify(blockedReasonMessage(normalizeBlockedReason(check.reason), readLanguage()) || uiLabel('此操作当前没有可用的调用额度。'), 'error')
      return
     }
    }
   }
   if(!sessionId){const created=await chatApi.create(imageStudio);sessionId=created.id;setChats(old=>[created,...old]);setActive(sessionId);submissions.current.set(sessionId,submission)}
   if(!mountedRef.current||submitSeq!==submitSeqRef.current||submissions.current.get(sessionId)!==submission)return
   const useBytes=value.intent==='vision'||value.intent==='edit'
   const imported=value.refs.length&&!useBytes?await libraryApi.importImages(value.refs.map(r=>r.path),'reference',!PERSONAL_API):[];if(imported.length)imagesChanged()
   if(!mountedRef.current||submitSeq!==submitSeqRef.current||submissions.current.get(sessionId)!==submission)return
   const input:ChatSend={quoteId,attachmentIds,sessionId,text,intent:value.intent as ChatSend['intent'],replacesMessageId:value.replacesMessageId,attachmentPaths:useBytes?value.refs.map(r=>r.path):[],imageIds:imported.map(i=>i.id),selectedImageId:useBytes?value.selected:undefined,constraints:value.constraints,vision:['vision','chat','edit'].includes(value.intent)?{confirmed:true,configToken:vision!.configToken}:undefined,generation:value.intent==='text'||(value.intent==='edit'&&vision?.configToken==='managed'&&cap)?{draftId:'',channelId:cap!.channelId,model:cap!.model,configToken:cap!.configToken,prompt:value.text,confirmed:true,options:{action:'generate_from_prompt',count:value.count,aspect:value.aspect,...((cap!.config?.protocol==='images'||cap!.configToken==='managed')?{quality:managedQuality}:{}),referenceIds:[],referencePaths:[],allowWithoutReferences:true,edit:value.intent==='edit'}}:null}
   if (managed && value.intent!=='local' && (!billing || (cloud && !quoteId))) return
   const sentOperation=billableOperation(input.intent)
   if(sentOperation) setLastOperation(sentOperation)
   const job=sendChat(input)
   const nextComposer: Composer = {...value,text:'',refs:[], items:[],selected:undefined,document:undefined,replacesMessageId:undefined,intent:'auto'}
   // Clear the consumed target. The backend resolves the latest successful image on follow-up.
   setComposers(old=>({...old,[id]:nextComposer,[sessionId]:nextComposer}))
   guard.current=false;setPreparing(false);preparationReleased=true
   const result=await job
   const failure=result?.messages.at(-1)?.error as {code?:string;requestId?:string}|undefined
   if (mountedRef.current && submitSeq===submitSeqRef.current && sentOperation &&
       failure?.code==='BILLING_QUERY_REQUIRED' && failure.requestId) {
     const original=failure.requestId
     setAccepted(old=>({...old,[sentOperation]:original}))
   }
   if(mountedRef.current && (result?.messages.at(-1)?.error as {code?:string})?.code==='BILLING_QUOTE_STALE'){
    setComposers(old=>old[sessionId]===nextComposer?{...old,[sessionId]:value}:old)
    setQuoteRefresh(n=>n+1)
   }
   await refresh()
  }catch(e){if(submissions.current.get(sessionId)===submission||submissions.current.get(id)===submission)notify(libraryError(e),'error')}
  finally{if(!preparationReleased&&(submissions.current.get(sessionId)===submission||submissions.current.get(id)===submission)){guard.current=false;setPreparing(false)}}
 }
 const imagesById=useMemo(()=>new Map(images.map(image=>[image.id,image])),[images])
 const conversationImages=useMemo(()=>{
   const ids=new Set(current?.messages.flatMap(message=>message.imageIds))
   return Array.from(ids).flatMap(id=>imagesById.get(id)??[])
 },[current,imagesById])
 const messageImages=(ids:string[])=>ids.flatMap(id=>imagesById.get(id)??[])
 const options=<div className="chat-options"><label>{tx('比例')}<UISelect aria-label={tx('比例')} value={composer.aspect} onChange={e=>patch({aspect:e.target.value})}>{imageAspects.map(a=><option key={a}>{a}</option>)}</UISelect></label><label>{tx('数量')}<UISelect aria-label={tx('数量')} value={composer.count} onChange={e=>patch({count:Number(e.target.value)})}>{(resolvedIntent==='edit'||billing?.taskAccess?.image_generation?.source==='acceptance'||cap?.config?.protocol==='responses_image_tool'?[1]:cap?.configToken==='managed'?[1,2,3,4]:[1,2,3,4,5,6]).map(n=><option key={n} value={n}>{n}</option>)}</UISelect></label>{cap?.configToken==='managed'?<p>{imageSize(quoteAspect)} · high</p>:cap?.config?.protocol==='images'&&<><p>{tx('文生图默认请求高质量参数（high），实际处理以服务商为准。')}</p><small>{tx('仅用于文字生图，不用于图片问答或图片编辑。')}</small><p>{tx('高质量或高分辨率请求可能产生更高费用，实际费用以服务商账单为准。目前本站具体价格和失败计费规则尚未确认。')}</p></>}<label>{tx('保持这些文字约束')}<UITextArea aria-label={tx('保持这些文字约束')} rows={3} maxLength={1000} value={composer.constraints} onChange={e=>patch({constraints:e.target.value})}/></label><small>{cap?.model??tx('尚未配置')}</small><p>{tx('文生图不发送原图；图片编辑发送所选原图。编辑效果请检查结果。')}</p><UIButton onClick={onSettings}>{tx('前往设置')}</UIButton></div>
 const desktopStarterChips = [
  ['帮我拆解小红书秋季通勤女包的高赞标题与评论痛点', 'Break down viral Xiaohongshu titles for fall commuter bags'],
  ['把这件 99 新轻奢香水写成 2 套闲鱼高转化商品描述', 'Write 2 high-converting Xianyu listings for a mint perfume'],
  ['生成 3 张冰川蓝银极简风格桌面好物主图（3:4）', 'Generate 3 glacial silver-blue desk aesthetic shots (3:4)'],
 ] as const
 const runningMessage = current?.messages.find(message => message.role === 'assistant' && message.status === 'running')
 const pendingImage = runningMessage
   ? runningMessage.intent === 'text' || runningMessage.intent === 'edit'
   : imageStudio || lastOperation === 'image_generation' || lastOperation === 'image_edit'
 const greeting = displayName
  ? copy([`${displayName}，有什么可以帮您`, `How can I help, ${displayName}?`])
  : tx('有什么可以帮你？')
 return <div className={`conversation-workbench ${PERSONAL_API&&!imageStudio?'':'consumer-chat'}${!imageStudio?' zv-desk-assistant':' zv-desk-studio'}`}>
 <section className="chat-main">
 {imageStudio && <StudioDiagonalBackdrop />}
 {imageStudio && <div className="zv-studio-inline-gallery" aria-label={copy(['灵感画廊','Inspiration gallery'])}><StudioGallery onApply={sample => { patch({ text: copy(sample.prompt), aspect: sample.targetRatio || sample.ratio, intent: 'text', refs:[], items:[], selected: undefined, document: undefined }); document.querySelector<HTMLTextAreaElement>('.chat-composer textarea')?.focus() }} /></div>}
 {!imageStudio && <ZsAssistantMenu open={history} onOpen={setHistory}>
 <aside className="zs-chat-history" aria-label={tx('历史对话')}><UIButton onClick={()=>void create()} disabled={preparing}><PlusOutlined aria-hidden="true"/>{tx('新建聊天')}</UIButton>{!PERSONAL_API&&<UIInput aria-label={copy(['搜索对话','Search chats'])} placeholder={copy(['搜索对话','Search chats'])} value={historyQuery} onChange={event=>setHistoryQuery(event.target.value)}/>}<div className="chat-session-list">{chats.filter(chat=>chat.title.toLowerCase().includes(historyQuery.trim().toLowerCase())).map(chat=><div key={chat.id} className={`chat-session ${chat.id===active?'selected':''}`}><ActionButton onClick={()=>{setActive(chat.id);setHistory(false)}} aria-current={chat.id===active?'page':undefined}>{chat.title||tx('新的对话')}{pending.includes(chat.id)&&<span aria-label={tx('生成中')}> ···</span>}</ActionButton><ActionButton aria-label={tx('重命名对话 {{title}}',{title:chat.title||tx('新的对话')})} onClick={()=>{setRenaming(chat);setTitle(chat.title)}}><EditOutlined aria-hidden="true"/></ActionButton><ActionButton aria-label={tx('删除对话 {{title}}',{title:chat.title||tx('新的对话')})} disabled={pending.includes(chat.id)||chat.messages.some(m=>m.status==='running')} onClick={()=>setDeleting(chat)}><DeleteOutlined aria-hidden="true"/></ActionButton></div>)}</div></aside></ZsAssistantMenu>}
 {imageStudio && <header className="chat-heading"><span>Image Studio</span>
   <UIButton onClick={() => setGalleryOpen(true)}><Images size={16}/>{copy(['灵感画廊', 'Sample gallery'])}</UIButton>
   <Modal open={galleryOpen} onCancel={() => setGalleryOpen(false)} footer={null} width={1060} destroyOnHidden>
     {galleryOpen && <StudioGallery onApply={sample => {
       patch({ text: copy(sample.prompt), aspect: sample.targetRatio || sample.ratio, intent: 'text', refs:[], items:[], selected: undefined, document: undefined })
       setGalleryOpen(false)
       document.querySelector<HTMLTextAreaElement>('.chat-composer textarea')?.focus()
     }} />}
   </Modal>
 </header>}
 {PERSONAL_API&&billedOperation&&<WorkbenchBilling snapshot={billing} operation={billedOperation}/>}<div className="chat-flow" ref={flow} role="log" aria-label={imageStudio?'Image Studio':tx('对话消息')} aria-live="polite">{error&&<p role="alert">{error}<UIButton onClick={()=>void refresh()}>{tx('重试')}</UIButton></p>}{loading?<p role="status">{tx('正在读取…')}</p>:!running&&!current?.messages.length&&(imageStudio?<div className="chat-empty"><h2>{tx('描述你想生成的图片')}</h2></div>:<div className="chat-empty zv-desk-welcome"><div className="zv-desk-aurora-orb" aria-hidden="true"/><span className="zv-desk-welcome-chip"><Sparkles size={13}/>{copy(['智枢 AI 助手 · 支持对话、文档、语音与自然语言生图','ZSVerse AI Assistant · Chat, docs, voice & imagery'])}</span><h2>{greeting}</h2><p>{copy(['直接描述你的电商运营、自媒体选题、文案打磨或生图需求，也可上传图片、PDF/Word 文档或语音输入。','Describe your e-commerce, content, or image idea—or attach images, documents, or voice.'])}</p><div className="zv-desk-starter-chips">{desktopStarterChips.map((chip,idx)=><ActionButton key={idx} type="button" className="zv-desk-starter-chip" onClick={()=>patch({text:copy(chip)})}>{copy(chip)}</ActionButton>)}</div></div>)}
 {current?.messages.map(message=><article key={message.id} className={`chat-message ${message.role}`}><span className="chat-role">{message.role==='user'?tx('你'):imageStudio?'Image Studio':tx('AI 助手')}</span>
 {message.text && <MessageCopy text={message.text} fromUser={message.role === 'user'} />}
 {message.text&&<p>{message.text}</p>}{PERSONAL_API&&message.role==='user'&&message.intent==='text'&&message.requestedQuality&&<small>{tx('当次请求参数：{{quality}} · {{count}} 张 · {{size}}',{quality:message.requestedQuality,count:message.requestedCount,size:imageSize(message.requestedAspect??'1:1')})}</small>}{message.role==='user'&&<UIButton disabled={running} onClick={()=>{patch({text:message.text,refs:[],selected:message.selectedImageId??message.imageIds[0],intent:message.intent==='chat'?'chat':'auto',replacesMessageId:message.id,count:message.requestedCount??composer.count,aspect:message.requestedAspect??composer.aspect});document.querySelector<HTMLTextAreaElement>('.chat-composer textarea')?.focus()}}>{tx('编辑并重新发送')}</UIButton>}{message.role==='assistant'&&(PERSONAL_API||message.status!=='success')&&<p role={message.status==='error'?'alert':'status'}>{message.status==='running'?tx(message.intent==='vision'?'正在分析图片，可停止本地请求。':message.intent==='chat'?'正在回复，可停止本地请求。':'正在生成图片，可停止本地请求。'):message.status==='error'?libraryError(message.error):message.status==='cancelled'?tx('已停止本地请求；上游可能仍在处理或计费。'):message.status==='interrupted'?tx('任务已中断。服务端可能已计费，请核对后再发送。'):message.status==='local'?tx('图片已存入本地，未发送给模型。'):(message.intent==='vision'||message.intent==='chat')?tx('回答已保存'):tx('已保存 {{count}} 张图片',{count:message.imageIds.length})}</p>}
 <div className="chat-message-images">{messageImages(message.imageIds).map(image=><div key={image.id}>{message.role === 'assistant' && message.status === 'success' ?
   <AiImageReveal>
    <LibraryImageMove.Provider value={() => {
      const label = imageStudio ? tx('选择此图编辑') : tx('以此图继续')
      return <button type="button" disabled={image.missing || running || preparing} title={label} aria-label={label}
        onClick={() => {
          patch({selected:image.id, intent:'auto', refs:[], items:[], document:undefined})
          document.querySelector<HTMLTextAreaElement>('.chat-composer textarea')?.focus()
        }}><ImagePlus size={16}/></button>
    }}>
     <ImageThumbnail image={image} group={conversationImages}/>
    </LibraryImageMove.Provider>
   </AiImageReveal> : <ImageThumbnail image={image} group={conversationImages}/>}{PERSONAL_API&&<ImageName image={image}/>}<div className="chat-image-actions">{(message.role !== 'assistant' || message.status !== 'success') && <DownloadImage image={image} iconOnly={!PERSONAL_API}/>}{!PERSONAL_API&&image.metadata?.referenceOnly&&<UIButton aria-label={uiLabel("保存至素材库")} title={uiLabel("保存至素材库")} onClick={()=>void libraryApi.saveToLibrary(image.id).then(()=>{imagesChanged();notify(copy(['已保存至素材库','Saved to your library']))}).catch(e=>notify(libraryError(e),'error'))}><PlusOutlined aria-hidden="true"/></UIButton>}{imageStudio&&message.role!=='assistant'&&<UIButton onClick={()=>patch({selected:image.id,intent:'auto',refs:[]})}>{tx('选择此图编辑')}</UIButton>}{PERSONAL_API&&!imageStudio&&<><UIButton onClick={()=>patch({selected:image.id,intent:'vision',refs:[]})}>{tx('询问这张图片')}</UIButton>{message.role!=='assistant'&&<UIButton onClick={()=>patch({selected:image.id,intent:'auto',refs:[]})}>{tx('以此图继续')}</UIButton>}</>}</div></div>)}</div>{message.imageIds.some(id=>!imagesById.has(id))&&<small>{tx('部分图片已从图片库删除，消息仍保留。')}</small>}
 {PERSONAL_API&&message.role==='assistant'&&message.context&&<details><summary>{tx(message.intent==='vision'?'本次问答上下文（另附图片）':'本次文字上下文')}</summary><pre>{message.context}</pre></details>}
 {billing?.status==='connected_cloud'&&message.role==='assistant'&&message.status==='success'&&(message.text||message.imageIds.length>0)&&<div className="mvp-actions"><UIButton onClick={()=>{const imgs=messageImages(message.imageIds);setArchiveModal({title:current?.title||(imageStudio?'Image Studio 作品':'智枢 AI 助手作品'),text:message.text||'',images:imgs.map(img=>({id:img.id,name:img.name,getBlob:async()=>{const src=await libraryApi.preview(img.id,false);return(await fetch(src)).blob()}}))})}}><FolderPlus size={14}/>{copy(['存到云端文件夹','Save to cloud folder'])}</UIButton></div>}</article>)}
 {(running || runningMessage) && <AiGenerationState key={runningMessage?.id ?? active}
   startedAt={runningMessage?.createdAt} image={pendingImage}/>}
 </div>
 <div className="chat-composer-area">{composer.selected&&<div className="chat-reference-notice"><span>{images.find(i=>i.id===composer.selected)?.name??tx('所选图片')} · {tx(composer.intent==='vision'?'本次会发送这张图片进行分析':'已选择当前图片，将按本次问题进行分析或编辑')}</span><UIButton onClick={()=>patch({selected:undefined,intent:'text'})}>{tx('改为独立文生图')}</UIButton></div>}
 {imageStudio && composer.refs.length > 0 && (typeof CanvasRenderingContext2D !== 'undefined'
  ? <UploadTray locale={copy(['zh','en']) as 'zh' | 'en'}
      files={composer.refs.map(ref => ({id:ref.path, name:ref.name, uri:ref.preview, size:0}))}
      upload={async (file, progress, signal) => {
        if (!file.uri) return
        const preview = new Image()
        preview.src = file.uri
        await preview.decode()
        if (!signal.aborted) progress(1)
      }}
      onRemove={file => patch({refs:composer.refs.filter(ref => ref.path !== file.id)})}/>
  : <div className="chat-upload-strip">{composer.refs.map(r=><figure key={r.path}><img src={r.preview} alt={r.name}/><UIButton aria-label={tx('移除参考图 {{name}}',{name:r.name})} onClick={()=>patch({refs:composer.refs.filter(x=>x.path!==r.path)})}>×</UIButton></figure>)}</div>)}
 {imageStudio&&<div className="mvp-options studio-size-options">
  <strong>{tx(resolvedIntent==='edit'?'图片编辑':'文字生图')}</strong>
  <label>{tx('比例')}<UISelect aria-label={tx('比例')} value={composer.aspect} disabled={running||preparing}
    onChange={e=>patch({aspect:e.target.value})}>{imageAspects.map(aspect=><option key={aspect}>{aspect}</option>)}</UISelect></label>
  <label>{tx('数量')}<UISelect aria-label={tx('数量')} disabled={running||preparing||resolvedIntent==='edit'||trialImages}
    value={resolvedIntent==='edit'||trialImages?1:composer.count}
    onChange={e=>patch({count:Number(e.target.value)})}>
    {(resolvedIntent==='edit'||trialImages||cap?.config?.protocol==='responses_image_tool'?[1]:[1,2,3,4]).map(n=><option value={n} key={n}>{n}</option>)}
  </UISelect></label>
  <small>{imageSize(composer.aspect)} · {cap?.configToken!=='managed'&&cap?.config?.protocol==='responses_image_tool'?'low':managedQuality}</small>
 </div>}
 {PERSONAL_API&&!imageStudio&&<><div className="chat-local-warning"><small>{tx('请求可能产生第三方费用，金额以服务商账单为准。')}</small><label>{tx('发送方式')}<UISelect aria-label={tx('发送方式')} value={composer.intent} onChange={e=>patch({intent:e.target.value as Composer['intent']})}><option value="chat">{tx('普通聊天')}</option><option value="auto">{tx('自动识别')}</option><option value="edit">{tx('图片编辑')}</option><option value="vision">{tx('图片问答')}</option><option value="text">{tx('文字生图')}</option><option value="local">{tx('仅保存图片')}</option></UISelect></label>{composer.intent==='vision'&&<small>{tx('每次发送一张图片；后续追问会重新发送当前图片，可能产生费用。')}</small>}{composer.refs.length>0&&<><UIButton onClick={()=>patch({intent:'local'})}>{tx('只保存到对话')}</UIButton><UIButton onClick={()=>patch({intent:'text'})}>{tx('仅按文字生成')}</UIButton></>}{composer.intent==='vision'&&!composer.selected&&!composer.refs.length&&current?.messages.some(m=>m.imageIds.length)&&<small>{tx('当前引用：{{name}}',{name:images.find(i=>i.id===current.messages.filter(m=>m.imageIds.length).at(-1)?.imageIds.at(-1))?.name??tx('图片不可用')})}</small>}</div>
 <p className="chat-request-summary" role="status">{(()=>{const intent=composer.intent==='auto'?routeMessage(composer.text,!!(composer.refs.length||composer.selected||current?.messages.some(m=>m.imageIds.length)),composer.refs.length>0):composer.intent;if(intent!=='text'&&intent!=='edit')return tx(intent==='vision'?(composer.refs.length||composer.selected||current?.messages.some(m=>m.imageIds.length)?'图片问答 · 发送1张图片':'图片问答 · 请先上传或选择图片'):intent==='local'?'仅保存图片':'普通聊天 · 不发送图片');try{const count=imageCount(composer.text,intent==='edit'?1:composer.count);return intent==='edit'?(composer.refs.length||composer.selected||current?.messages.some(m=>m.imageIds.length)?tx('图片编辑 · {{count}} 张',{count}):tx('图片编辑 · 请先上传或选择图片')):tx('文字生图 · {{count}} 张 · {{aspect}} · {{size}} · {{quality}}',{count,aspect:imageAspect(composer.text,composer.aspect),size:imageSize(imageAspect(composer.text,composer.aspect)),quality:(cap?.config?.protocol==='images'||cap?.configToken==='managed')?IMAGE_GENERATION_QUALITY:'low'})}catch(e){return libraryError(e)}})()}</p>
 {composer.intent==='auto'&&<small>{tx('请核对上方任务类型；若与意图不符，请在“发送方式”中明确选择后再发送。')}</small>}</>}
 {managed && !trialImages && (resolvedIntent==='edit'||resolvedIntent==='text') &&
  <ImageQuality value={quality} onChange={setQuality}/>}
 <div className={imageStudio ? 'assistant-input' : 'assistant-input zs-chat-input'}>
 <AssistantComposer model={taskModel.composerModel} text={composer.text} onTextChange={text=>patch({text})}
  placeholder={tx(imageStudio?(resolvedIntent==='edit'?'请描述需要修改的内容。':'描述你想生成的图片'):'发送消息')}
  inputAriaLabel={tx('发送消息')}
  submitLabel={tx('发送')}
  chat={!imageStudio}
  attachLabel={imageStudio ? tx('上传参考图') : copy(['添加图片或文档','Add image or document'])}
  maxLength={3000} sendDisabled={send.disabled} busy={running||preparing}
  onSubmit={send.requestSend} pickFile={()=>void upload()}
  attachments={composer.items}
  maxAttachments={imageStudio ? 1 : MAX_ATTACHMENTS}
  onRemoveAttachment={id => patch(chatSelection(composer.items.filter(item => item.id !== id)))}
  onFiles={files => { if (!imageStudio) void upload(undefined, Array.from(files)) }}
  onStop={running ? ()=>void stopChat(active).then(()=>refresh()).catch(e=>notify(libraryError(e),'error')) : undefined}
  extraTools={<>
   {PERSONAL_API&&!imageStudio&&<Popover trigger="click" content={options}><UIButton aria-label={tx('生成选项')}><SettingOutlined aria-hidden="true"/></UIButton></Popover>}
   <VoiceInput key={active} disabled={preparing||running} onText={text=>setComposers(old=>{
    const value=old[active]??composer
    return {...old,[active]:{...value,text:[value.text,text].filter(Boolean).join(' ').slice(0,3000)}}
   })} windowsFallback={()=>{
    document.querySelector<HTMLTextAreaElement>('.chat-composer textarea')?.focus()
    notify(copy(['按 Win + H 开始 Windows 语音输入。','Press Win + H for Windows dictation.']))
   }}/>
  </>} />
 </div>
 <QuoteAmount quote={activeQuote}/>
 {send.notice}
 {Array.from(pendingIds).map(id=><DesktopTask key={id} acceptedId={id}
    task={records.find(task=>task.id===id)}
    onResolved={()=>setAccepted(old=>old[shownOperation??'']===id?{...old,[shownOperation??'']:''}:old)}/>)}
 {!pendingId && <DesktopTask task={records[0]}/>}
 {quoteBlockedText&&<p role="alert" className="chat-task-status">{quoteBlockedText}
  {quoteBlockReason!=='quote_pending'&&<ActionButton type="button" onClick={()=>{setQuoteRefresh(n=>n+1);window.dispatchEvent(new Event('billing-task-changed'))}}>刷新状态</ActionButton>}
 </p>}
 {running&&<p role="status" className="chat-task-status">{tx('正在处理请求，可停止本地等待；远端可能仍会计费。')}</p>}
 </div></section>
 {archiveModal&&<SaveToCloudFolderModal open={!!archiveModal} onClose={()=>setArchiveModal(null)} backend={desktopCloudBackend} initialTitle={archiveModal.title} initialText={archiveModal.text} initialImages={archiveModal.images}/>}
 {renaming&&<UIDialog title={tx('重命名对话')} onClose={()=>setRenaming(null)}><UIInput autoFocus aria-label={tx('对话名称')} maxLength={80} value={title} onChange={e=>setTitle(e.target.value)}/><UIButton disabled={!title.trim()} onClick={async()=>{try{await chatApi.rename(renaming.id,title);setRenaming(null);await refresh();notify(tx('对话已重命名'))}catch(e){notify(libraryError(e),'error')}}}>{tx('保存')}</UIButton></UIDialog>}
 {deleting&&<UIDialog title={tx('删除对话')} onClose={()=>setDeleting(null)}><p>{tx('仅删除此对话和消息，图片库与草稿中的图片保留。')}</p><UIButton className="danger" onClick={async()=>{try{const removedId=deleting.id;await chatApi.delete(removedId);setDeleting(null);if(active===removedId){const next=chats.find(c=>c.id!==removedId);setActive(next?.id??'')}await refresh();notify(tx('对话已删除'))}catch(e){notify(libraryError(e),'error')}}}>{tx('确认删除')}</UIButton></UIDialog>}
 </div>
}
