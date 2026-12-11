import {label as uiLabel} from './siteLocale'
import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Input, InputNumber, Modal, Select, Tag } from 'antd'
import { ChevronDown, Download, FilePlus, ImagePlus, MessagesSquare, Paperclip, Pencil, Plus, Send, Square, Trash2 } from 'lucide-react'
import { dateLabel, operationLabel, statusLabel, taskCredits } from '../features/billing/wallet'
import type { Draft } from '../mvp/api'
import { imageAspect, imageSize, routeMessage } from '../mvp/imageChat'
import { accountApi, assetsApi, createTask, downloadFile, http, post, type AiTask } from './api'
import { newDraft } from './Workspace'
import { EmptyData, LoadState, Panel, RefreshButton, useData, useOperation } from './shared'
import { continueText, linkTask, listConversations, saveConversation, type ConversationEntry, type Turn } from './conversations'
import { VoiceInput } from '../components/VoiceInput'
import { DocumentAttachment, documentPrompt, isDocumentFile, type AttachedDocument } from '../components/DocumentAttachment'
import { readDocument } from '../components/readDocument'

const imageTypes = ['image_generation', 'image_edit']
const referenceTypes = ['vision', 'image_edit']
const activeStatuses = ['created', 'reserved', 'submitted', 'cancel_requested']
const sizes = ['1024x1024', '1152x1536', '1536x1152', '864x1536', '1536x864']
const taskList = () => http<{entries: AiTask[]}>('/v1/tasks')
const imageFormat: Record<string, string> = {png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp'}

function toImage(image: NonNullable<NonNullable<AiTask['result']>['images']>[number]): Blob {
  const type = imageFormat[image.format]
  if (!type || !image.base64) throw new Error(uiLabel("生成图片格式不支持。"))
  return new Blob([Uint8Array.from(atob(image.base64), char => char.charCodeAt(0))], {type})
}

function referenceAsPng(file: Blob): Promise<string> {
  if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
    return Promise.reject(new Error(uiLabel("请选择不超过 5 MB 的 PNG、JPEG 或 WebP 图片。")))
  }
  return createImageBitmap(file).then(bitmap => {
    try {
      if (bitmap.width > 4096 || bitmap.height > 4096) throw new Error(uiLabel("参考图最长边须不超过 4096 像素。"))
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const context = canvas.getContext('2d')
      if (!context) throw new Error(uiLabel("无法读取参考图。"))
      context.drawImage(bitmap, 0, 0)
      const base64 = canvas.toDataURL('image/png').split(',')[1]
      if (!base64 || base64.length > 6 * 1024 * 1024) throw new Error(uiLabel("转换后的 PNG 过大，请选更小的参考图。"))
      return base64
    } finally {
      bitmap.close()
    }
  })
}

function ReturnedImage({item, index, id, onReference}: {
  item: NonNullable<NonNullable<AiTask['result']>['images']>[number]
  index: number
  id: string
  onReference?: (file: File) => void
}) {
  const operation = useOperation()
  const [preview, setPreview] = useState('')
  const name = `zhishuverse-${id}-${index + 1}.${item.format}`
  useEffect(() => {
    let url: string
    try {
      url = URL.createObjectURL(toImage(item))
      setPreview(url)
    } catch {
      setPreview('')
      return
    }
    return () => URL.revokeObjectURL(url)
  }, [item])
  return <article className="zv-asset-tile">
    {preview ? <img alt={`AI 结果 ${index + 1}`} src={preview}/> : <p>{uiLabel("图片无法解码")}</p>}
    <div className="zv-toolbar">
      <Button disabled={!preview || operation.busy} aria-label={uiLabel("下载原图")} title={uiLabel("下载原图")} icon={<Download size={15}/>} onClick={()=>downloadFile(toImage(item),name)}/>
      {onReference && <Button disabled={!preview} icon={<ImagePlus size={15}/>} onClick={()=>onReference(new File([toImage(item)],name,{type:imageFormat[item.format]}))}>{uiLabel("作为参考图")}</Button>}
      <Button disabled={!preview} loading={operation.busy} icon={<ImagePlus size={15}/>} onClick={()=>void operation.run(async()=>{
        await assetsApi.upload(toImage(item),name)
        operation.setNotice(uiLabel("已保存到素材库。"))
      })}>{uiLabel("保存到素材库")}</Button>
    </div>
    {operation.feedback}
  </article>
}

export function Studio({mode, platform, onUseDraft, naturalChat = false}: {
  mode: 'copy' | 'image'
  naturalChat?: boolean
  platform?: Draft['platform']
  onUseDraft: (value: Draft) => void
}) {
  const wallet = useData(accountApi.wallet)
  const list = useData(taskList)
  const conversations = useData(listConversations)
  const operation = useOperation()
  const [conversation, setConversation] = useState<ConversationEntry>()
  const [unlinked, setUnlinked] = useState<{id: string; thread?: ConversationEntry; turn: Turn}>()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [rename, setRename] = useState<string>()
  const [selectedKind, setKind] = useState(mode === 'copy' ? 'copywriting' : naturalChat ? 'text_chat' : 'image_generation')
  const [channel, setChannel] = useState<Draft['platform']>(platform ?? 'xiaohongshu')
  const [prompt, setPrompt] = useState('')
  const [count, setCount] = useState(1)
  const [style, setStyle] = useState('专业实用')
  const [size, setSize] = useState(sizes[0]!)
  const [file, setFile] = useState<File | null>(null)
  const [documentFile, setDocumentFile] = useState<AttachedDocument>()
  const attachment = useRef<HTMLInputElement>(null)
  const [assetId, setAssetId] = useState('')
  const assets = useData(assetsApi.list)
  const [task, setTask] = useState<AiTask>()
  const lastImageTask = conversation?.value.turns.slice().reverse().find(turn => imageTypes.includes(turn.operation))
  const lastReference = conversation?.value.turns.slice().reverse().find(turn => !!turn.assetId)?.assetId
  const intent = naturalChat ? documentFile ? 'chat' : routeMessage(prompt, !!(file || assetId || lastImageTask || lastReference), !!file) : null
  const kind = intent ? ({chat:'text_chat',text:'image_generation',vision:'vision',edit:'image_edit',local:'text_chat',reference:'vision'})[intent] : selectedKind
  const [pollError, setPollError] = useState('')
  const pending = useRef<{key: string; signature: string} | null>(null)
  const pricing = wallet.value?.catalog.pricing.find(rule => rule.operation === kind)
  const acceptance = wallet.value?.aiAcceptance
  const remaining = acceptance?.[kind] ?? 0
  const available = wallet.value ? taskCredits(wallet.value, kind) : 0
  const canSubmit = acceptance ? remaining > 0 : !!pricing && available >= pricing.reserve
  const isImage = imageTypes.includes(kind)
  const promptLabel = kind === 'copywriting' ? uiLabel("主题或商品要点") : naturalChat || kind === 'text_chat' ? uiLabel("消息") : uiLabel("提示词")
  const requiresImage = referenceTypes.includes(kind)
  const needsCount = ['copywriting','image_generation'].includes(kind)
  const threads = conversations.value?.filter(entry=>entry.value.mode===mode) ?? []
  function attachDocument(file: File) {
    void operation.run(async()=>{
      setDocumentFile(await readDocument(file))
      setFile(null)
      setAssetId('')
    })
  }

  async function saveLink(link: NonNullable<typeof unlinked>) {
    const updated = await linkTask(link.thread,link.id,mode,link.turn)
    setConversation(updated)
    setUnlinked(undefined)
    await conversations.reload()
  }

  async function submit() {
    if (!prompt.trim()) throw new Error(uiLabel("请输入消息。"))
    if (!canSubmit) throw new Error(uiLabel("此操作当前没有可用的调用额度。"))
    const input = prompt.trim()
    const text = documentFile ? documentPrompt(input,documentFile) : input
    const payload: Record<string, unknown> = {origin:'workbench', prompt:kind==='text_chat' ? await continueText(conversation,text) : text}
    if (kind === 'copywriting') Object.assign(payload,{count,platform:channel,style})
    if (isImage) Object.assign(payload,{quality:'high',size:naturalChat ? imageSize(imageAspect(input,'1:1')) : size,n:kind === 'image_edit' || acceptance ? 1 : count})
    if (requiresImage) {
      let reference: Blob | null = file
      if (!reference && assetId) reference = await assetsApi.read(assetId)
      if (!reference && naturalChat && lastImageTask) {
        const prior = await http<AiTask>(`/v1/tasks/${lastImageTask.taskId}`)
        const image = prior.result?.images?.[0]
        if (image) reference = toImage(image)
      }
      if (!reference && naturalChat && lastReference) reference = await assetsApi.read(lastReference)
      if (!reference) throw new Error(uiLabel("请选择参考图片。"))
      payload.referenceBase64 = await referenceAsPng(reference)
    }
    const signature = JSON.stringify({kind,payload,conversation:conversation?.id})
    if (pending.current?.signature !== signature) pending.current = {key:crypto.randomUUID(),signature}
    const result = await createTask(kind, payload, pending.current.key)
    pending.current = null
    setTask(result)
    if (naturalChat) {
      setPrompt('')
      setFile(null)
      setDocumentFile(undefined)
      setAssetId('')
    }
    await Promise.all([list.reload(),wallet.reload()])
    const link = {id:conversation?.id ?? crypto.randomUUID(),thread:conversation,turn:{
      taskId:result.id,prompt:input,operation:kind,assetId:requiresImage && !file && assetId ? assetId : undefined,
    }}
    setUnlinked(link)
    try {
      await saveLink(link)
    } catch {
      throw new Error(uiLabel("任务已提交。对话保存失败，可重试关联任务。"))
    }
  }

  async function detail(id: string) {
    const result = await http<AiTask>(`/v1/tasks/${id}`)
    setPollError('')
    setTask(result)
  }

  const id = task?.id
  const status = task?.status
  const refreshTasks = list.reload
  const refreshWallet = wallet.reload
  useEffect(() => {
    if (!id || !status || !activeStatuses.includes(status)) return
    let alive = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const fresh = await http<AiTask>(`/v1/tasks/${id}`)
        if (!alive) return
        setTask(fresh)
        setPollError('')
        if (activeStatuses.includes(fresh.status)) timer = setTimeout(poll, 2500)
        else { void refreshTasks(); void refreshWallet() }
      } catch (error) {
        if (alive) setPollError(error instanceof Error ? error.message : '刷新失败，可手动查询任务。')
      }
    }
    timer = setTimeout(poll, 2000)
    return () => { alive = false; clearTimeout(timer) }
  }, [id, status, refreshTasks, refreshWallet])

  function startDraftFromPost(post: NonNullable<NonNullable<AiTask['result']>['posts']>[number]) {
    onUseDraft({...newDraft(channel), ...post, topic:prompt.trim() || post.title})
  }

  return <div className={`zv-stack zv-studio ${naturalChat ? 'zv-assistant' : mode === 'image' ? 'zv-image-studio' : ''}`}>
    {operation.feedback}
    {wallet.error && <Alert type="error" title={wallet.error} action={<RefreshButton onClick={()=>void wallet.reload()}/>} />}
    {wallet.value?.provider === 'mock' && <Alert type="warning" title={uiLabel("预览环境，生成内容仅供参考。")}/>}
    <Panel title={naturalChat ? conversation?.value.title || uiLabel("新对话") : uiLabel("对话")} actions={<div className="zv-toolbar">
    {naturalChat&&<Button type="text" aria-label={uiLabel("对话历史")} aria-expanded={historyOpen} title={uiLabel("对话历史")} icon={<ChevronDown size={17}/>} onClick={()=>setHistoryOpen(open=>!open)}/>}
    <Button icon={<Plus size={15}/>} disabled={operation.busy||!!unlinked} onClick={()=>{
      setConversation(undefined)
      setTask(undefined)
      setKind(mode === 'copy' ? 'copywriting' : naturalChat ? 'text_chat' : 'image_generation')
      setPrompt('')
      setFile(null)
      setDocumentFile(undefined)
      setAssetId('')
      setPollError('')
      pending.current=null
    }}>{uiLabel("新对话")}</Button></div>}>
      {(!naturalChat || historyOpen || unlinked) && <>
      <div className="zv-toolbar zv-conversation-tools">
        <Select aria-label={uiLabel("选择对话")} placeholder={uiLabel("选择已保存对话")} loading={conversations.busy} value={conversation?.id}
          disabled={operation.busy||!!unlinked} options={threads.map(entry=>({value:entry.id,label:entry.value.title}))}
          onChange={id=>void operation.run(async()=>{
            const thread = threads.find(entry=>entry.id===id)
            if (!thread) return
            const last = thread.value.turns.at(-1)
            if (last) await detail(last.taskId)
            setConversation(thread)
            setHistoryOpen(false)
            setPrompt('')
            setFile(null)
            setDocumentFile(undefined)
            setAssetId('')
          })}/>
        <RefreshButton busy={conversations.busy} onClick={()=>void conversations.reload()}/>
        {conversation && <Button aria-label={uiLabel("重命名对话")} title={uiLabel("重命名对话")} icon={<Pencil size={15}/>} disabled={operation.busy||!!unlinked} onClick={()=>setRename(conversation.value.title)}/>}
        {conversation && <Button danger aria-label={uiLabel("删除对话")} title={uiLabel("删除对话")} icon={<Trash2 size={15}/>} disabled={operation.busy||!!unlinked} onClick={()=>setConfirmDelete(true)}/>}
        {unlinked && <Button icon={<MessagesSquare size={15}/>} loading={operation.busy} onClick={()=>void operation.run(()=>saveLink(unlinked))}>{uiLabel("重试关联已提交任务")}</Button>}
        {unlinked && <Button disabled={operation.busy} onClick={()=>setUnlinked(undefined)}>{uiLabel("关闭关联提示")}</Button>}
      </div>
      {conversations.error && <Alert type="error" title={uiLabel("云端对话加载失败，请刷新重试。")}/>}
      {conversation && <ol aria-label={uiLabel("对话任务")} className="zv-record-list">
        {conversation.value.turns.map(turn=><li key={turn.taskId}><button type="button" aria-pressed={task?.id===turn.taskId}
          disabled={operation.busy} onClick={()=>void operation.run(async()=>{
            await detail(turn.taskId)
            if (!turn.assetId || !referenceTypes.includes(turn.operation)) return
            setKind(turn.operation)
            setFile(null)
            setAssetId(turn.assetId)
          })}>
          <strong>{turn.prompt}</strong><span>{operationLabel(turn.operation)}{turn.assetId && ` · ${assets.value?.entries.find(asset=>asset.id===turn.assetId)?.name ?? '云端参考素材'}`}</span>
        </button></li>)}
      </ol>}
      </>}
    </Panel>
    <div className="zv-studio-layout">
      <Panel title={mode === 'copy' ? uiLabel("创作请求") : uiLabel("发送消息")}>
        <form className={naturalChat ? 'zv-composer' : 'zv-stack'} onDragOver={event=>{if(naturalChat)event.preventDefault()}} onDrop={event=>{
          if(!naturalChat)return
          event.preventDefault()
          const dropped=event.dataTransfer.files[0]
          if(dropped && isDocumentFile(dropped))attachDocument(dropped)
          else if(dropped){setFile(dropped);setAssetId('');setDocumentFile(undefined)}
        }} onSubmit={event=>{event.preventDefault(); void operation.run(submit)}}>
          {!naturalChat && <div className="zv-fields">
            {mode === 'image' && <label>{uiLabel("操作")}<Select aria-label={uiLabel("操作")} value={kind} options={[{value:'image_generation',label:uiLabel("生成图片")},{value:'image_edit',label:uiLabel("编辑图片")}]} onChange={value=>{setKind(value);setCount(1)}}/></label>}
            {kind === 'copywriting' && !platform && <label>{uiLabel("发布平台")}<Select value={channel} options={[{value:'xianyu',label:uiLabel("闲鱼")},{value:'xiaohongshu',label:uiLabel("小红书")}]} onChange={setChannel}/></label>}
            {kind === 'copywriting' && <label>{uiLabel("风格")}<Select value={style} options={(['专业实用','真实分享','简明直接'] as const).map(value=>({value,label:uiLabel(value)}))} onChange={setStyle}/></label>}
            {isImage && !naturalChat && <label>{uiLabel("图像尺寸")}<Select value={size} options={sizes.map(value=>({value,label:value.replace('x',' × ')}))} onChange={setSize}/></label>}
            {needsCount && !naturalChat && <label>{uiLabel("生成数量")}<InputNumber min={1} max={kind === 'copywriting' ? 3 : acceptance ? 1 : 4} value={kind === 'image_generation' && acceptance ? 1 : count} onChange={value=>setCount(value ?? 1)}/></label>}
          </div>}
          <label>{!naturalChat && promptLabel}<Input.TextArea aria-label={promptLabel} placeholder={naturalChat ? uiLabel("输入消息或描述想生成的图片…") : undefined} value={prompt} onChange={e=>setPrompt(e.target.value)} rows={naturalChat ? 3 : 7} maxLength={8000} required
            onPaste={event=>{const attachment=event.clipboardData.files[0];if(naturalChat&&attachment){event.preventDefault();if(isDocumentFile(attachment))attachDocument(attachment);else{setFile(attachment);setAssetId('');setDocumentFile(undefined)}}}}
            onKeyDown={event=>{if(naturalChat&&event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();if(canSubmit&&prompt.trim()&&!unlinked)event.currentTarget.form?.requestSubmit()}}}/></label>
          {naturalChat && <input ref={attachment} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={event=>{
            if(event.target.files?.[0]){setFile(event.target.files[0]);setAssetId('');setDocumentFile(undefined)}
            event.target.value=''
          }}/>}
          {requiresImage && !naturalChat && <div className="zv-fields">
            <label>{uiLabel("上传参考图")}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={event=>{setFile(event.target.files?.[0] ?? null);setAssetId('')}}/></label>
            <label>{uiLabel("选择图片素材")}<Select allowClear value={assetId||undefined} loading={assets.busy} options={assets.value?.entries.map(a=>({value:a.id,label:a.name}))} onChange={v=>{setAssetId(v||'');setFile(null)}}/></label>
          </div>}
          {wallet.value && !canSubmit && (acceptance || !pricing) && (!!prompt.trim() || !naturalChat) && <p role="status" className="zv-muted">{uiLabel("此操作暂不可用。")}</p>}
          {!acceptance && pricing && wallet.value && available < pricing.reserve && <Alert type="warning"
            title={uiLabel("可用 Credits 不足")} action={<a href="#recharge">{uiLabel("查看充值档位")}</a>}/>}
          <div className="zv-toolbar zv-composer-actions">
            {naturalChat&&<Button type="text" aria-label={uiLabel("添加图片")} title={uiLabel("添加图片")} icon={<Paperclip size={18}/>} onClick={()=>attachment.current?.click()}/>}
            {naturalChat&&<DocumentAttachment selected={documentFile} onFile={attachDocument} onRemove={()=>setDocumentFile(undefined)} disabled={operation.busy}/>}
            {naturalChat&&<VoiceInput disabled={operation.busy} onText={text=>setPrompt(value=>[value,text].filter(Boolean).join(' ').slice(0,8000))}/>}
            {file && <Tag closable onClose={()=>setFile(null)}>{file.name}</Tag>}
            <Button type="primary" htmlType="submit" icon={<Send size={16}/>} aria-label={naturalChat?uiLabel("发送"):undefined} title={naturalChat?uiLabel("发送"):undefined}
            disabled={!canSubmit||!prompt.trim()||!!unlinked}
            loading={operation.busy}>{naturalChat ? null : mode === 'copy' ? uiLabel("提交任务") : kind === 'image_edit' ? uiLabel("编辑图片") : uiLabel("生成图片")}</Button></div>
        </form>
      </Panel>
      <Panel title={naturalChat ? uiLabel("对话消息") : uiLabel("任务结果")} actions={!naturalChat && task && <RefreshButton busy={operation.busy} onClick={()=>void operation.run(()=>detail(task.id))}/>}>
        {naturalChat && conversation?.value.turns.map(turn=>{
          const response = turn.taskId===task?.id ? task : list.value?.entries.find(entry=>entry.id===turn.taskId)
          return <article className="zv-chat-turn" key={turn.taskId}><p>{turn.prompt}</p>{response?.id!==task?.id && response?.result?.text && <div>{response.result.text}</div>}</article>
        })}
        {!task ? (naturalChat ? <p className="zv-assistant-empty">{uiLabel("有什么可以帮你？")}</p> : <EmptyData text={uiLabel("选择记录查看，或提交新的任务")}/>) : <>
          {!naturalChat&&<div className="zv-toolbar"><Tag>{statusLabel(task.status)}</Tag><span>{operationLabel(task.operation)}</span></div>}
          {task.status === 'pending_reconciliation' && <Alert type="warning" title={uiLabel("结果待核对，额度保持冻结。请查询原任务状态。")}/>}
          {task.result?.simulated && <Tag>{uiLabel("预览结果")}</Tag>}
          {pollError && <Alert title={pollError} type="warning"/>}
          {task.errorCode && <p role="status">{uiLabel("这次请求未完成。请查看使用记录后重试。")}</p>}
          {activeStatuses.includes(task.status) && task.status !== 'cancel_requested' &&
            <Button icon={<Square size={14}/>} danger disabled={operation.busy} onClick={()=>void operation.run(async()=>{
              setTask(await post<AiTask>(`/v1/tasks/${task.id}/cancel`,{}))
              await list.reload()
            })}>{uiLabel("请求取消")}</Button>}
          {task.result?.posts?.map((post,index)=><article className="zv-output" key={index}>
            <h3>{post.title}</h3><p>{post.body}</p><p>{post.tags}</p>
            <Button icon={<FilePlus size={16}/>} onClick={()=>startDraftFromPost(post)}>{uiLabel("编辑为草稿")}</Button>
          </article>)}
          {task.result?.text && <p className="zv-output-text">{task.result.text}</p>}
          {task.result?.images && <div className="zv-asset-grid">{task.result.images.map((item,index)=><ReturnedImage item={item} index={index} id={task.id} key={index} onReference={mode==='image' && !naturalChat ? reference=>{
            setKind('image_edit')
            setCount(1)
            setFile(reference)
            setAssetId('')
          } : undefined}/>)}</div>}
        </>}
      </Panel>
    </div>
    {!naturalChat&&<Panel title={uiLabel("最近 AI 任务")} actions={<RefreshButton busy={list.busy} onClick={()=>void list.reload()}/>}>
      <LoadState error={list.error} busy={list.busy}>
        {list.value && (list.value.entries.length ?
          <ul className="zv-record-list">{list.value.entries.map(item=><li key={item.id}>
            <button type="button" aria-pressed={item.id === task?.id} onClick={()=>void operation.run(()=>detail(item.id))}>
              <strong>{operationLabel(item.operation)} · {statusLabel(item.status)}</strong><span>{dateLabel(item.createdAt)}</span>
            </button>
          </li>)}</ul> : <EmptyData text={uiLabel("尚无 AI 任务")}/>)}
      </LoadState>
    </Panel>}
    <Modal centered title={uiLabel("重命名对话")} open={rename!==undefined} onCancel={()=>setRename(undefined)} confirmLoading={operation.busy}
      okText="保存" cancelText="取消" okButtonProps={{disabled:!rename?.trim()}} onOk={()=>void operation.run(async()=>{
        if(!conversation || !rename?.trim()) return
        const saved=await saveConversation(conversation.id,conversation.revision,{...conversation.value,title:rename.trim()})
        setConversation({...conversation,revision:saved.revision,value:{...conversation.value,title:rename.trim()}})
        setRename(undefined)
        await conversations.reload()
      })}>
      <Input aria-label={uiLabel("对话名称")} maxLength={60} value={rename ?? ''} onChange={event=>setRename(event.target.value)}/>
    </Modal>
    <Modal centered title={uiLabel("删除这条对话？")} open={confirmDelete} onCancel={()=>setConfirmDelete(false)} confirmLoading={operation.busy}
      okText="删除" cancelText="取消" okButtonProps={{danger:true}} onOk={()=>void operation.run(async()=>{
        if (!conversation) return
        await saveConversation(conversation.id,conversation.revision,null)
        setConversation(undefined)
        setConfirmDelete(false)
        await conversations.reload()
      })}><p>{uiLabel("任务及消费记录仍可在用量页面查询。")}</p></Modal>
  </div>
}
