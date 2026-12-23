import { ZsGeneratedDeck } from '../components/ZsGeneratedDeck'
import { Button, ActionButton } from '../components/GlassControls'
import { useTaskModel } from '../features/billing/TaskModel'
import { quoteChanged, unresolved } from '../features/billing/taskQuote'
import { useQuotedSend } from '../features/billing/useQuotedSend'
import { useEffect, useRef, useState } from 'react'
import { Alert, Input, Modal, Tag } from 'antd'
import {
  FolderPlus, MessagesSquare, Pencil, Plus,
  Search, Sparkles, Trash2,
} from 'lucide-react'
import { SaveToCloudFolderModal } from '../components/SaveToCloudFolderModal'
import { operationLabel, type TaskAccessEntry } from '../features/billing/wallet'
import { spendable, taskHold, validateAuthoritativeQuote } from '../features/billing/taskQuote'
import { assistantImageOptions, routeMessage } from '../mvp/imageChat'
import { VoiceInput } from '../components/VoiceInput'
import { documentExtensions, documentPrompt } from '../components/DocumentAttachment'
import { notify } from '../mvp/toast'
import { ensureUploadedAttachmentIds, MAX_ATTACHMENTS, prepareChatBatch, releaseAttachments, type UploadedAttachment } from './attachments'
import { ZsAssistantMenu } from '../components/ZsAssistantMenu'
import { AssistantComposer, type AssistantMode } from '../components/AssistantComposer'
import { MessageCopy } from '../components/MessageCopy'
import { BillingErrorNotice, blockedReasonMessage, normalizeBlockedReason, resolveBillingBlockReason } from '../components/BillingErrorNotice'
import { accountApi, assetsApi, createTask, http, post, quoteTask, type AiTask } from './api'
import { continueText, linkTask, listConversations, saveConversation, type ConversationEntry, type Turn } from './conversations'
import { RefreshButton, useData, useOperation } from './shared'
import { label as uiLabel, readLanguage, useSiteLanguage } from './siteLocale'
import { activeStatuses, imageTypes, referenceAsPng, referenceTypes, taskList, toImageBlob, useTaskPokerImages } from './studioHelpers'
import { AiGenerationState } from '../components/AiGenerationState'

const starterChips = [
  ['帮我拆解小红书秋季通勤女包的高赞标题与评论痛点', 'Break down viral Xiaohongshu titles for fall commuter bags'],
  ['把这件 99 新轻奢香水写成 2 套闲鱼高转化商品描述', 'Write 2 high-converting Xianyu listings for a mint perfume'],
  ['生成 3 张冰川蓝银极简风格桌面好物主图（3:4）', 'Generate 3 glacial silver-blue desk aesthetic shots (3:4)'],
] as const

const activeThreadKey = 'zsverse-assistant-thread'

function TurnPokerImages({ task, onReference }: { task?: AiTask; onReference: (file: File) => void }) {
  const items = useTaskPokerImages(task, onReference)
  if (!task || !items.length) return null
  return <ZsGeneratedDeck items={items} align="right" groupLabel={`assistant-${task.id.slice(0, 6)}`} />
}

export function AssistantView({ displayName }: { displayName?: string }) {
  const { copy } = useSiteLanguage()
  const wallet = useData(accountApi.wallet)
  const list = useData(taskList)
  const conversations = useData(listConversations)
  const operation = useOperation()

  const [conversation, updateConversation] = useState<ConversationEntry>()
  const [turnTasks, setTurnTasks] = useState<Record<string, AiTask>>({})
  const restored = useRef(false)
  const switchSeqRef = useRef(0)

  function setConversation(entry?: ConversationEntry) {
    restored.current = true
    updateConversation(entry)
    try {
      if (entry) sessionStorage.setItem(activeThreadKey, entry.id)
      else sessionStorage.removeItem(activeThreadKey)
    } catch { /* Storage can be disabled in private browsing. */ }
  }

  const [unlinked, setUnlinked] = useState<{ id: string; thread?: ConversationEntry; turn: Turn }>()
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyQuery, setHistoryQuery] = useState('')
  const [rename, setRename] = useState<string>()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [prompt, setPrompt] = useState(() => {
    try {
      const carry = sessionStorage.getItem('zsverse-hero-prompt')
      if (carry) {
        sessionStorage.removeItem('zsverse-hero-prompt')
        return carry
      }
    } catch { /* ignore */ }
    return ''
  })
  const [attachments, setAttachments] = useState<UploadedAttachment[]>([])
  const single = attachments.length === 1 ? attachments[0] : undefined
  const file = single?.kind === 'image' ? single.file : null
  const documentFile = single?.document
  const batch = attachments.length > 1
  const [assetId, setAssetId] = useState('')
  const [task, setTask] = useState<AiTask>()
  const [pollError, setPollError] = useState('')
  const [quoteState, setQuoteState] = useState<{ status: 'idle' | 'pending' | 'ready' | 'error'; sig: string; entry: TaskAccessEntry | null }>({ status: 'idle', sig: '', entry: null })
  const [quoteRetry, setQuoteRetry] = useState(0)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const quoteSeq = useRef(0)
  const submitSeqRef = useRef(0)
  const latestQuoteSigRef = useRef('')
  const mountedRef = useRef(true)

  const previousFiles = useRef<UploadedAttachment[]>([])
  useEffect(() => {
    releaseAttachments(previousFiles.current.filter(item => !attachments.includes(item)))
    previousFiles.current = attachments
  }, [attachments])
  useEffect(() => () => releaseAttachments(previousFiles.current), [])

  async function hydrateConversation(entry: ConversationEntry, seq: number) {
    const turns = entry.value.turns
    if (!turns.length) {
      if (mountedRef.current && seq === switchSeqRef.current) {
        setTurnTasks({})
        setTask(undefined)
        setPollError('')
      }
      return
    }
    const results = await Promise.allSettled(
      turns.map(async turn => [turn.taskId, await http<AiTask>(`/v1/tasks/${turn.taskId}`)] as const),
    )
    if (!mountedRef.current || seq !== switchSeqRef.current) return
    const loaded: Record<string, AiTask> = {}
    for (const item of results) {
      if (item.status === 'fulfilled') {
        const [taskId, loadedTask] = item.value
        loaded[taskId] = loadedTask
      }
    }
    setTurnTasks(loaded)
    const lastTurn = turns.at(-1)
    const lastTask = lastTurn ? loaded[lastTurn.taskId] : undefined
    if (lastTask) {
      setTask(lastTask)
      setPollError('')
    } else {
      setTask(undefined)
      setPollError(uiLabel('云端对话加载失败，请刷新重试。'))
    }
  }

  useEffect(() => {
    if (restored.current || !conversations.value) return
    restored.current = true
    if (prompt || attachments.length || assetId) return
    let selected: string | null
    try { selected = sessionStorage.getItem(activeThreadKey) } catch { return }
    const entry = conversations.value.find(item => item.id === selected && item.value.mode !== 'copy')
    if (!entry) return
    updateConversation(entry)
    const seq = ++switchSeqRef.current
    void hydrateConversation(entry, seq)
  }, [conversations.value, prompt, attachments, assetId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      ++submitSeqRef.current
      ++quoteSeq.current
      ++switchSeqRef.current
    }
  }, [])

  const [target, setTarget] = useState<ConversationEntry>()
  const pending = useRef<{ key: string; signature: string } | null>(null)
  const flowRef = useRef<HTMLDivElement>(null)

  const lastImageTask = conversation?.value.turns.slice().reverse().find(turn => imageTypes.includes(turn.operation))
  const lastReference = conversation?.value.turns.slice().reverse().find(turn => !!turn.assetId)?.assetId
  const [mode, setMode] = useState<AssistantMode>('auto')
  const hasImage = !!(file || assetId || lastImageTask || lastReference)
  const needsImage = mode === 'edit' || mode === 'vision'
  const activeMode = batch || documentFile || (needsImage && !hasImage) ? 'auto' : mode
  const routed = batch || documentFile ? 'chat' : routeMessage(prompt, hasImage, !!(file || assetId))
  const intent = activeMode === 'auto' ? routed : activeMode
  const kind = ({ chat: 'text_chat', text: 'image_generation', vision: 'vision', edit: 'image_edit', local: 'text_chat', reference: 'vision' } as const)[intent]

  const pricing = wallet.value?.catalog.pricing.find(rule => rule.operation === kind)
  const { params, composerModel, checkSelection } = useTaskModel(pricing)
  const taskAccess = wallet.value?.taskAccess?.[kind] ?? null
  const acceptance = wallet.value?.aiAcceptance
  const isAcceptance = taskAccess ? taskAccess.source === 'acceptance' : !!acceptance
  const remaining = taskAccess?.source === 'acceptance' ? (taskAccess.remainingCalls ?? 0) : (acceptance?.[kind] ?? 0)
  const available = taskAccess ? taskAccess.availableCredits : (wallet.value && pricing ? spendable(wallet.value, pricing) : 0)
  const isImage = imageTypes.includes(kind)
  const requiresImage = referenceTypes.includes(kind)
  const singleImage = kind === 'image_edit' || isAcceptance
  const imageOptions = isImage ? assistantImageOptions(prompt, singleImage) : { count: 1, size: '1024x1024' }
  const imageCount = imageOptions?.count ?? 1
  const hasImageSource = Boolean(file || assetId || lastImageTask || lastReference)
  const trimmedPrompt = prompt.trim()
  const refIdentity = file ? `${file.name}:${file.size}:${file.lastModified}` : assetId || lastImageTask?.taskId || lastReference || ''
  const docIdentity = attachments.map(item => item.id).join(',')
  const quality = 'high'
  const quoteSig = `${JSON.stringify(params)}:${quality}:${kind}:${trimmedPrompt}:${imageCount}:${imageOptions?.size ?? ''}:${requiresImage}:${refIdentity}:${docIdentity}:${conversation?.id ?? ''}:${wallet.value?.catalog.pricing.find(r => r.operation === kind)?.version ?? ''}:${quoteRetry}`
  latestQuoteSigRef.current = quoteSig
  const shouldLiveQuote = Boolean(wallet.value && imageOptions && trimmedPrompt && (!requiresImage || hasImageSource))
  const quoteMatchesSig = quoteState.sig === quoteSig
  const activeQuote = quoteMatchesSig && quoteState.status === 'ready' ? quoteState.entry : null
  const effectiveQuoteStatus: 'idle' | 'pending' | 'ready' | 'error' = !shouldLiveQuote
    ? 'idle'
    : !quoteMatchesSig
      ? 'pending'
      : quoteState.status
  const hold = activeQuote?.reserve ?? taskAccess?.reserve ?? (pricing ? taskHold(pricing, trimmedPrompt || 'hi', imageCount, requiresImage) : null)
  const effectiveAvailable = activeQuote?.availableCredits ?? available
  const blockReason = resolveBillingBlockReason({
    walletLoaded: !!wallet.value,
    wallet: wallet.value,
    operation: kind,
    pricing,
    acceptance,
    remaining,
    hold,
    available: effectiveAvailable,
    imageOptionsValid: imageOptions !== null,
    taskAccess,
    liveQuote: activeQuote,
    quoteStatus: effectiveQuoteStatus,
  })

  async function buildPayload() {
    const text = documentFile ? documentPrompt(trimmedPrompt, documentFile) : trimmedPrompt
    const fullPrompt = kind === 'text_chat' ? await continueText(conversation, text) : text
    const payload: Record<string, unknown> = { origin: 'workbench', prompt: fullPrompt }
    Object.assign(payload, params)
    if (batch) payload.attachmentIds = await ensureUploadedAttachmentIds(attachments)
    if (isImage && imageOptions) Object.assign(payload, { quality, size: imageOptions.size, n: imageOptions.count })
    if (requiresImage) {
      let reference: Blob | null = file
      if (!reference && assetId) reference = await assetsApi.read(assetId)
      if (!reference && lastImageTask) {
        const prior = turnTasks[lastImageTask.taskId] ?? await http<AiTask>(`/v1/tasks/${lastImageTask.taskId}`)
        const image = prior.result?.images?.[0]
        if (image) reference = toImageBlob(image)
      }
      if (!reference && lastReference) reference = await assetsApi.read(lastReference)
      if (!reference) throw new Error(uiLabel('请选择参考图片。'))
      payload.referenceBase64 = await referenceAsPng(reference)
    }
    return payload
  }

  const outstanding = [task, ...(list.value?.entries ?? [])].find(t => t?.operation === kind && unresolved(t.status))
  const eligible = shouldLiveQuote && !outstanding && !unlinked && !operation.busy
  const canSubmit = eligible && blockReason === null && !!wallet.value && validateAuthoritativeQuote(activeQuote, kind, wallet.value).ok
  const send = useQuotedSend(quoteSig, eligible && kind === 'text_chat' && blockReason === 'quote_pending',
    canSubmit, () => void operation.run(submit))

  useEffect(() => {
    if (!shouldLiveQuote || !imageOptions) {
      ++quoteSeq.current
      setQuoteState({ status: 'idle', sig: '', entry: null })
      return
    }
    const seq = ++quoteSeq.current
    setQuoteState({ status: 'pending', sig: quoteSig, entry: null })
    let alive = true
    const timer = window.setTimeout(() => {
      void buildPayload().then(payload => quoteTask(kind, payload).then(checkSelection))
        .then(res => {
          if (!alive || seq !== quoteSeq.current) return
          setQuoteState({ status: 'ready', sig: quoteSig, entry: res })
        })
        .catch(() => {
          if (!alive || seq !== quoteSeq.current) return
          setQuoteState({ status: 'error', sig: quoteSig, entry: null })
        })
    }, 220)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [shouldLiveQuote, quoteSig, attachments, conversation, kind, trimmedPrompt, documentFile, isImage, imageOptions?.size, imageOptions?.count, requiresImage]) // eslint-disable-line react-hooks/exhaustive-deps

  // Support both new `assistant` mode and legacy `image` naturalChat threads
  const threads = (conversations.value ?? []).filter(entry =>
    (entry.value.mode === 'assistant' || entry.value.mode === 'image') &&
    (!historyQuery.trim() || entry.value.title.toLowerCase().includes(historyQuery.trim().toLowerCase())),
  )

  function addFiles(files: FileList | File[]) {
    if (operation.busy || !files.length) return
    const selected = Array.from(files, file => ({file}))
    const seq = switchSeqRef.current
    void operation.run(async () => {
      const added = await prepareChatBatch(attachments, selected)
      if (!mountedRef.current || seq !== switchSeqRef.current) {
        releaseAttachments(added)
        return
      }
      if (selected.length > added.length) {
        notify(copy(['最多添加 15 个附件，已保留前 15 个。', 'Only the first 15 attachments were kept.']), 'warning')
      }
      setAttachments(current => [...current, ...added])
      setAssetId('')
    })
  }

  const handleUseReference = (image: File) => addFiles([image])

  const pokerImages = useTaskPokerImages(task, handleUseReference)

  useEffect(() => {
    if (flowRef.current) flowRef.current.scrollTop = flowRef.current.scrollHeight
  }, [conversation?.id, conversation?.value.turns.length, task?.id, task?.status])

  async function saveLink(link: NonNullable<typeof unlinked>) {
    const updated = await linkTask(link.thread, link.id, 'assistant', link.turn)
    setConversation(updated)
    setUnlinked(undefined)
    await conversations.reload()
  }

  async function detail(id: string) {
    const result = await http<AiTask>(`/v1/tasks/${id}`)
    setPollError('')
    setTask(result)
    setTurnTasks(prev => ({ ...prev, [result.id]: result }))
  }

  function selectConversation(entry: ConversationEntry) {
    ++submitSeqRef.current
    ++quoteSeq.current
    const seq = ++switchSeqRef.current
    setConversation(entry)
    setTask(undefined)
    setTurnTasks({})
    setPollError('')
    setHistoryOpen(false)
    setPrompt('')
    setMode('auto')
    setAttachments([])
    setAssetId('')
    pending.current = null
    void hydrateConversation(entry, seq)
  }

  function startNewChat() {
    ++submitSeqRef.current
    ++quoteSeq.current
    ++switchSeqRef.current
    setConversation(undefined)
    setTask(undefined)
    setTurnTasks({})
    setPrompt('')
    setMode('auto')
    setAttachments([])
    setAssetId('')
    setPollError('')
    setHistoryOpen(false)
    pending.current = null
  }

  async function submit() {
    if (!prompt.trim()) throw new Error(uiLabel('请输入消息。'))
    if (!canSubmit) throw new Error(uiLabel('此操作当前没有可用的调用额度。'))
    const submitSeq = ++submitSeqRef.current
    const submittedQuoteSig = latestQuoteSigRef.current
    const qSeq = ++quoteSeq.current
    const isStale = () =>
      !mountedRef.current ||
      submitSeq !== submitSeqRef.current ||
      qSeq !== quoteSeq.current ||
      submittedQuoteSig !== latestQuoteSigRef.current
    const input = prompt.trim()
    const payload = await buildPayload()
    if (isStale()) return
    let freshQuote: TaskAccessEntry
    try {
      freshQuote = await quoteTask(kind, payload).then(checkSelection)
    } catch {
      if (isStale()) return
      setQuoteState({ status: 'error', sig: submittedQuoteSig, entry: null })
      throw new Error(blockedReasonMessage('quote_unavailable', readLanguage()))
    }
    if (isStale()) return
    setQuoteState({ status: 'ready', sig: submittedQuoteSig, entry: freshQuote })
    const quoteCheck = validateAuthoritativeQuote(freshQuote, kind, wallet.value)
    if (!quoteCheck.ok) {
      const msg = blockedReasonMessage(normalizeBlockedReason(quoteCheck.reason), readLanguage())
      throw new Error(msg || uiLabel('此操作当前没有可用的调用额度。'))
    }
    if (isStale()) return
    if (quoteChanged(activeQuote, freshQuote)) throw new Error(blockedReasonMessage('quote_stale', readLanguage()))
    const signature = JSON.stringify({ kind, payload, conversation: conversation?.id })
    if (pending.current?.signature !== signature) pending.current = { key: crypto.randomUUID(), signature }
    const result = await createTask(kind, payload, pending.current.key, freshQuote).catch(error => {
      if (['quote_stale', 'quote_required'].includes(error?.code) && !isStale()) {
        setQuoteRetry(value => value + 1)
        void wallet.reload()
      }
      throw error
    })
    pending.current = null
    if (!mountedRef.current) return
    setTask(result)
    setTurnTasks(prev => ({ ...prev, [result.id]: result }))
    if (latestQuoteSigRef.current === submittedQuoteSig) {
      setPrompt('')
      setMode('auto')
      setAttachments([])
      setAssetId('')
    }
    await Promise.all([list.reload(), wallet.reload()])
    window.dispatchEvent(new Event('zs-wallet-changed'))

    const link = {
      id: conversation?.id ?? crypto.randomUUID(),
      thread: conversation,
      turn: {
        taskId: result.id,
        prompt: input,
        operation: kind,
        assetId: requiresImage && !file && assetId ? assetId : undefined,
      },
    }
    setUnlinked(link)
    try {
      await saveLink(link)
    } catch {
      throw new Error(uiLabel('任务已提交。对话保存失败，可重试关联任务。'))
    }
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
        setTurnTasks(prev => ({ ...prev, [fresh.id]: fresh }))
        setPollError('')
        if (activeStatuses.includes(fresh.status)) timer = setTimeout(poll, 2500)
        else {
          void refreshTasks()
          void refreshWallet()
          window.dispatchEvent(new Event('zs-wallet-changed'))
        }
      } catch (error) {
        if (alive) setPollError(error instanceof Error ? error.message : '刷新失败，可手动查询任务。')
      }
    }
    timer = setTimeout(poll, 2000)
    return () => { alive = false; clearTimeout(timer) }
  }, [id, status, refreshTasks, refreshWallet])

  const greetingName = displayName?.trim()
  const greetingText = greetingName
    ? copy([`${greetingName}，有什么可以帮您`, `How can I help you, ${greetingName}?`])
    : copy(['有什么可以帮您', 'How can I help you today?'])

  const isEmpty = !task && !(conversation?.value.turns.length)

  return (
    <div className="zv-assistant-page">
      <ZsAssistantMenu open={historyOpen} onOpen={setHistoryOpen}>
        <div className="zv-history-drawer" role="region" aria-label={copy(['历史对话', 'Conversation history'])}>
          <div className="zv-history-drawer-top">
            <Button type="primary" icon={<Plus size={15} />} disabled={!!unlinked} onClick={startNewChat}>
              {copy(['新建对话', 'New chat'])}
            </Button>
            <div className="zv-history-search">
              <Search size={14} />
              <input
                type="search"
                value={historyQuery}
                onChange={e => setHistoryQuery(e.target.value)}
                placeholder={copy(['搜索历史对话…', 'Search chats…'])}
              />
            </div>
            <RefreshButton busy={conversations.busy} onClick={() => void conversations.reload()} />
          </div>

          {conversations.error && <Alert type="error" title={uiLabel('云端对话加载失败，请刷新重试。')} />}

          <ul className="zv-history-list">
            {threads.length ? (
              threads.map(entry => (
                <li key={entry.id} className={entry.id === conversation?.id ? 'active' : undefined}>
                  <ActionButton
                    type="button"
                    className="zv-history-select"
                    disabled={!!unlinked}
                    onClick={() => selectConversation(entry)}
                  >
                    <strong>{entry.value.title}</strong>
                    <span>{entry.value.turns.length} {copy(['轮对话', 'turns'])}</span>
                  </ActionButton>
                  <div className="zv-history-item-ops">
                    <Button
                      type="text"
                      disabled={operation.busy || !!unlinked}
                      size="small"
                      aria-label={uiLabel('重命名对话')}
                      icon={<Pencil size={13} />}
                      onClick={() => { setTarget(entry); setRename(entry.value.title) }}
                    />
                    <Button
                      type="text"
                      disabled={operation.busy || !!unlinked}
                      size="small"
                      danger
                      aria-label={uiLabel('删除对话')}
                      icon={<Trash2 size={13} />}
                      onClick={() => { setTarget(entry); setConfirmDelete(true) }}
                    />
                  </div>
                </li>
              ))
            ) : (
              <li className="zv-history-empty">{copy(['暂无历史对话，开启一次新创作吧', 'No saved chats yet'])}</li>
            )}
          </ul>
        </div>
      </ZsAssistantMenu>
      {unlinked && (
        <Button icon={<MessagesSquare size={15} />} loading={operation.busy} onClick={() => void operation.run(() => saveLink(unlinked))}>
          {uiLabel('重试关联已提交任务')}
        </Button>
      )}
      {operation.feedback}
      {wallet.error && <Alert type="error" title={wallet.error} action={<RefreshButton onClick={() => void wallet.reload()} />} />}
      {wallet.value?.provider === 'mock' && <Alert type="warning" title={uiLabel('预览环境，生成内容仅供参考。')} />}

      <div className="zv-assistant-canvas" ref={flowRef}>
        {isEmpty ? (
          <div className="zv-assistant-welcome">
            <div className="zv-aurora-orb" aria-hidden="true" />
            <span className="zv-welcome-chip"><Sparkles size={14} />{copy(['智枢万象 · 多模态创意引擎', 'ZSVerse Multimodal Engine'])}</span>
            <h2>{greetingText}</h2>
            <p>{copy(['支持多轮对话、6 类文档解析、语音输入与扑克牌式多图生成，随时开始创作。', 'Multi-turn chat, 6 document formats, voice dictation, and poker-card image generation.'])}</p>
            <div className="zv-starter-chips">
              {starterChips.map((chip, i) => (
                <ActionButton key={i} type="button" className="zv-starter-chip" onClick={() => setPrompt(copy(chip))}>
                  {copy(chip)}
                </ActionButton>
              ))}
            </div>
          </div>
        ) : (
          <div className="zv-assistant-stream">
            {conversation?.value.turns.map(turn => {
              const response = turn.taskId === task?.id
                ? task
                : turnTasks[turn.taskId] ?? list.value?.entries.find(entry => entry.id === turn.taskId)
              const isCurrent = turn.taskId === task?.id
              const hasPriorContent = Boolean(response?.result?.text || response?.result?.images?.length)
              return (
                <article className="zv-chat-turn" key={turn.taskId}>
                  <div className="zv-user-bubble">{turn.prompt}
                    <div className="zs-message-actions">
                      <MessageCopy text={turn.prompt} fromUser />
                      <button className="zs-message-copy" type="button"
                        aria-label={copy(['编辑消息', 'Edit message'])} title={copy(['编辑消息', 'Edit message'])}
                        onClick={() => {
                          setPrompt(turn.prompt)
                          setMode('auto')
                          document.querySelector<HTMLTextAreaElement>('main textarea')?.focus()
                        }}><Pencil size={14} /></button>
                    </div></div>
                  {!isCurrent && hasPriorContent && (
                    <div className="zv-ai-bubble">
                      <span className="zv-ai-meta">{operationLabel(turn.operation)}</span>
                      {response?.result?.text && <p className="zv-output-text">{response.result.text}</p>}
                      <TurnPokerImages task={response} onReference={handleUseReference} />
                      {response?.result?.text && <div className="zs-message-actions"><MessageCopy text={response.result.text} /></div>}
                    </div>
                  )}
                </article>
              )
            })}

            {task && (
              <div className="zv-ai-bubble current">
                <div className="zv-ai-meta-row">
                  <span className="zv-ai-meta">{operationLabel(task.operation)}</span>
                  {task.result?.simulated && <Tag>{uiLabel('预览结果')}</Tag>}
                </div>

                {activeStatuses.includes(task.status) && (
                  <AiGenerationState key={task.id} startedAt={task.createdAt} progress={task.progressPercent} image={imageTypes.includes(task.operation)} />
                )}

                {pollError && <Alert title={pollError} type="warning" />}
                {task.errorCode && !unresolved(task.status) && <p role="status">{copy(['任务未完成，请在使用记录中核对结果和额度。', 'Check the task and credits in Usage.'])}</p>}

                {task.result?.text && <p className="zv-output-text">{task.result.text}</p>}

                {pokerImages.length > 0 && (
                  <ZsGeneratedDeck items={pokerImages} align="right" groupLabel={`assistant-${task.id.slice(0, 6)}`} />
                )}

                {!unresolved(task.status) && (task.result?.text || pokerImages.length > 0) && (
                  <div className="zs-message-actions">
                    {task.result?.text && <MessageCopy key={task.id} text={task.result.text} />}
                    <Button size="small" icon={<FolderPlus size={14} />} onClick={() => setArchiveOpen(true)}>
                      {copy(['保存到内容库', 'Save to library'])}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="zv-assistant-composer-wrap">

        {outstanding && (
          <Button
            disabled={operation.busy}
            onClick={() => void operation.run(async () => {
              await detail(outstanding.id)
              await Promise.all([list.reload(), wallet.reload()])
            })}
          >
            {copy(['查询原任务', 'Check original task'])}
          </Button>
        )}
        {blockReason && blockReason !== 'quote_pending' && (!!prompt.trim() || blockReason === 'no_quote') && (
          <div style={{ marginBottom: 10 }}>
            <BillingErrorNotice
              reason={blockReason}
              required={hold}
              available={effectiveAvailable}
              onRefresh={() => { setQuoteRetry(v => v + 1); void wallet.reload() }}
              onWallet={() => { location.hash = 'wallet' }}
            />
          </div>
        )}

        <form onSubmit={event => { event.preventDefault(); send.requestSend() }}>
          <AssistantComposer
            chat
            multiple
            accept={`image/png,image/jpeg,image/webp,${documentExtensions}`}
            attachLabel={copy(['添加图片或文档', 'Add image or document'])}
            model={composerModel}
            mode={activeMode}
            hasImage={hasImage}
            onModeChange={batch || documentFile ? undefined : setMode}
            text={prompt}
            onTextChange={setPrompt}
            maxLength={8000}
            placeholder={uiLabel('消息')}
            inputAriaLabel={uiLabel('消息')}
            submitLabel={uiLabel('发送')}
            submitType="submit"
            busy={operation.busy}
            onSubmit={send.requestSend}
            onStop={task && activeStatuses.includes(task.status) && task.status !== 'cancel_requested'
              ? () => void operation.run(async () => {
                setTask(await post<AiTask>(`/v1/tasks/${task.id}/cancel`, {}))
                await list.reload()
              })
              : undefined}
            sendDisabled={send.disabled}
            attachments={attachments}
            maxAttachments={MAX_ATTACHMENTS}
            onRemoveAttachment={id => setAttachments(items => items.filter(item => item.id !== id))}
            onFiles={addFiles}
            extraTools={
              <VoiceInput
                disabled={operation.busy}
                onText={text => setPrompt(value => [value, text].filter(Boolean).join(' ').slice(0, 8000))}
              />
            }
          />
        </form>
      </div>

      <Modal
        centered
        title={uiLabel('重命名对话')}
        open={rename !== undefined}
        onCancel={() => setRename(undefined)}
        confirmLoading={operation.busy}
        okText="保存"
        cancelText="取消"
        okButtonProps={{ disabled: !rename?.trim() }}
        onOk={() =>
          void operation.run(async () => {
            if (!target || !rename?.trim()) return
            const saved = await saveConversation(target.id, target.revision, {
              ...target.value,
              title: rename.trim(),
            })
            if (target.id === conversation?.id) setConversation({ ...target, revision: saved.revision, value: { ...target.value, title: rename.trim() } })
            setRename(undefined)
            await conversations.reload()
          })
        }
      >
        <Input
          aria-label={uiLabel('对话名称')}
          maxLength={60}
          value={rename ?? ''}
          onChange={e => setRename(e.target.value)}
          onPressEnter={e => {
            if (e.nativeEvent.isComposing || !target || !rename?.trim() || operation.busy) return
            void operation.run(async () => {
              const saved = await saveConversation(target.id, target.revision, {
                ...target.value,
                title: rename.trim(),
              })
              if (target.id === conversation?.id) setConversation({ ...target, revision: saved.revision, value: { ...target.value, title: rename.trim() } })
              setRename(undefined)
              await conversations.reload()
            })
          }}
        />
      </Modal>

      <Modal
        centered
        title={uiLabel('删除这条对话？')}
        open={confirmDelete}
        onCancel={() => setConfirmDelete(false)}
        confirmLoading={operation.busy}
        okText="删除"
        cancelText="取消"
        okButtonProps={{ danger: true }}
        onOk={() =>
          void operation.run(async () => {
            if (!target) return
            await saveConversation(target.id, target.revision, null)
            if (target.id === conversation?.id) {
              const remainingThreads = threads.filter(item => item.id !== target.id)
              if (remainingThreads[0]) selectConversation(remainingThreads[0])
              else startNewChat()
            }
            setConfirmDelete(false)
            await conversations.reload()
          })
        }
      >
        <p>{uiLabel('任务及消费记录仍可在用量页面查询。')}</p>
      </Modal>
      <SaveToCloudFolderModal
        open={archiveOpen}
        onClose={() => setArchiveOpen(false)}
        initialTitle={conversation?.value.title || copy(['智枢 AI 助手作品', 'Assistant result'])}
        initialText={task?.result?.text || ''}
        initialImages={pokerImages.map((item, idx) => ({
          id: item.id,
          name: item.name || `assistant-${idx + 1}.png`,
          getBlob: item.getBlob ?? (async () => (await fetch(item.src)).blob()),
        }))}
      />
    </div>
  )
}
