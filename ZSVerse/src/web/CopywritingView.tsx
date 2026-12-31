import { AiGenerationState } from '../components/AiGenerationState'
import { VoiceInput } from '../components/VoiceInput'
import { AssistantComposer, type ComposerAttachment } from '../components/AssistantComposer'
import { Button, ActionButton } from '../components/GlassControls'
import { PlatformBadge } from '../components/PlatformIcon'
import { useTaskModel } from '../features/billing/TaskModel'
import { quoteChanged, unresolved } from '../features/billing/taskQuote'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, InputNumber, Select, Tag } from 'antd'
import { Copy, FilePlus, FolderPlus, Square } from 'lucide-react'
import { CreationBackdrop, PostCarousel } from '../components/CreationStage'
import { SaveToCloudFolderModal } from '../components/SaveToCloudFolderModal'
import { dateLabel, operationLabel, statusLabel, type TaskAccessEntry } from '../features/billing/wallet'
import { spendable, taskHold, validateAuthoritativeQuote } from '../features/billing/taskQuote'
import type { Draft } from '../mvp/api'
import { BillingErrorNotice, blockedReasonMessage, normalizeBlockedReason, resolveBillingBlockReason } from '../components/BillingErrorNotice'
import { notify } from '../mvp/toast'
import { accountApi, assetsApi, createTask, http, post, quoteTask, type AiTask } from './api'
import {
  ensureUploadedAttachmentIds,
  invalidateAttachmentUploads,
  MAX_ATTACHMENTS,
  prepareAttachment,
  validateTotalAttachmentSize,
  type UploadedAttachment,
} from './attachments'
import { newDraft } from './Workspace'
import { EmptyData, LoadState, Panel, RefreshButton, useData, useOperation } from './shared'
import { label as uiLabel, readLanguage, useSiteLanguage } from './siteLocale'
import { activeStatuses, referenceAsPng, taskList } from './studioHelpers'

export function CopywritingView({
  platform,
  initialTopic = '',
  onUseDraft,
}: {
  platform?: Draft['platform']
  initialTopic?: string
  onUseDraft: (value: Draft) => void
}) {
  const { copy } = useSiteLanguage()
  const wallet = useData(accountApi.wallet)
  const list = useData(taskList)
  const assets = useData(assetsApi.list)
  const operation = useOperation()

  const [channel, setChannel] = useState<Draft['platform']>(platform ?? 'xiaohongshu')
  const [prompt, setPrompt] = useState(initialTopic)
  const [count, setCount] = useState(2)
  const [style, setStyle] = useState('专业实用')
  const [attachments, setAttachments] = useState<UploadedAttachment[]>([])
  const [assetId, setAssetId] = useState('')
  const [task, setTask] = useState<AiTask>()
  const [pollError, setPollError] = useState('')
  const [quoteState, setQuoteState] = useState<{ status: 'idle' | 'pending' | 'ready' | 'error'; sig: string; entry: TaskAccessEntry | null }>({ status: 'idle', sig: '', entry: null })
  const [quoteRetry, setQuoteRetry] = useState(0)
  const [archivePost, setArchivePost] = useState<{ title: string; text: string; tags: string } | null>(null)
  const quoteSeq = useRef(0)
  const submitSeqRef = useRef(0)
  const latestQuoteSigRef = useRef('')
  const mountedRef = useRef(true)
  const attachmentsRef = useRef<UploadedAttachment[]>([])
  attachmentsRef.current = attachments

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      ++submitSeqRef.current
      ++quoteSeq.current
      for (const item of attachmentsRef.current) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl)
      }
    }
  }, [])
  const pending = useRef<{ key: string; signature: string } | null>(null)

  useEffect(() => {
    if (initialTopic) setPrompt(initialTopic)
  }, [initialTopic])

  useEffect(() => {
    if (platform) setChannel(platform)
  }, [platform])

  async function addFiles(incoming: FileList | File[]) {
    const picked = Array.from(incoming)
    if (!picked.length) return
    const current = attachmentsRef.current
    const remaining = MAX_ATTACHMENTS - current.length
    if (remaining <= 0) {
      notify(copy([`最多支持上传 ${MAX_ATTACHMENTS} 个文件。`, `Up to ${MAX_ATTACHMENTS} files are supported.`]), 'warning')
      return
    }
    const accepted = picked.slice(0, remaining)
    if (picked.length > accepted.length) {
      notify(copy([`最多支持 ${MAX_ATTACHMENTS} 个文件，已添加前 ${accepted.length} 个。`, `Up to ${MAX_ATTACHMENTS} files; added the first ${accepted.length}.`]), 'warning')
    }
    const built: UploadedAttachment[] = []
    for (const file of accepted) {
      try {
        const prepared = await prepareAttachment(file)
        validateTotalAttachmentSize([...current, ...built, prepared])
        built.push(prepared)
      } catch (error) {
        notify(error instanceof Error ? error.message : copy(['文件无法添加。', 'Could not attach file.']), 'error')
      }
    }
    if (built.length && mountedRef.current) {
      setAssetId('')
      setAttachments(prev => [...prev, ...built].slice(0, MAX_ATTACHMENTS))
    }
  }

  function removeAttachment(id: string) {
    if (id === '__asset__') {
      setAssetId('')
      return
    }
    setAttachments(prev => {
      const removed = prev.find(item => item.id === id)
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl)
      return prev.filter(item => item.id !== id)
    })
  }

  const composerAttachments = useMemo<ComposerAttachment[]>(() => {
    const listItems: ComposerAttachment[] = attachments.map(item => ({
      id: item.id,
      name: item.name,
      kind: item.kind,
      previewUrl: item.previewUrl,
    }))
    if (assetId && !attachments.length) {
      const asset = assets.value?.entries.find(a => a.id === assetId)
      listItems.push({
        id: '__asset__',
        name: asset?.name ?? uiLabel('图片素材'),
        kind: 'image',
      })
    }
    return listItems
  }, [attachments, assetId, assets.value?.entries])

  const pricing = wallet.value?.catalog.pricing.find(rule => rule.operation === 'copywriting')
  const { params, checkSelection, composerModel } = useTaskModel(pricing)
  const taskAccess = wallet.value?.taskAccess?.copywriting ?? null
  const acceptance = wallet.value?.aiAcceptance
  const remaining = taskAccess?.source === 'acceptance' ? (taskAccess.remainingCalls ?? 0) : (acceptance?.copywriting ?? 0)
  const available = taskAccess ? taskAccess.availableCredits : (wallet.value && pricing ? spendable(wallet.value, pricing) : 0)
  const hasRef = Boolean(attachments.length > 0 || assetId)
  const trimmedPrompt = prompt.trim()
  const refIdentity = attachments.length > 0
    ? attachments.map(item => `${item.name}:${item.sizeBytes}:${item.id}`).join('|')
    : assetId
  const quoteSig = `${JSON.stringify(params)}:${channel}:${style}:${count}:${refIdentity}:${trimmedPrompt}:${wallet.value?.catalog.pricing.find(r => r.operation === 'copywriting')?.version ?? ''}:${quoteRetry}`
  latestQuoteSigRef.current = quoteSig
  const shouldLiveQuote = Boolean(wallet.value && trimmedPrompt)
  const quoteMatchesSig = quoteState.sig === quoteSig
  const activeQuote = quoteMatchesSig && quoteState.status === 'ready' ? quoteState.entry : null
  const effectiveQuoteStatus: 'idle' | 'pending' | 'ready' | 'error' = !shouldLiveQuote
    ? 'idle'
    : !quoteMatchesSig
      ? 'pending'
      : quoteState.status
  const hold = activeQuote?.reserve ?? taskAccess?.reserve ?? (pricing ? taskHold(pricing, trimmedPrompt || 'copy', 1, hasRef) : null)
  const effectiveAvailable = activeQuote?.availableCredits ?? available
  const blockReason = resolveBillingBlockReason({
    walletLoaded: !!wallet.value,
    wallet: wallet.value,
    operation: 'copywriting',
    pricing,
    acceptance,
    remaining,
    hold,
    available: effectiveAvailable,
    imageOptionsValid: true,
    taskAccess,
    liveQuote: activeQuote,
    quoteStatus: effectiveQuoteStatus,
  })

  // Strict Fullstack v1 contract: use ordered `attachmentIds` when files are uploaded, never mix with `referenceBase64`.
  async function buildPayload() {
    const payload: Record<string, unknown> = {
      ...params,
      origin: 'workbench',
      prompt: prompt.trim(),
      count,
      platform: channel,
      style,
    }
    if (attachments.length > 0) {
      payload.attachmentIds = await ensureUploadedAttachmentIds(attachments)
    } else if (assetId) {
      const reference = await assetsApi.read(assetId)
      if (reference) payload.referenceBase64 = await referenceAsPng(reference)
    }
    return payload
  }

  const outstanding = [task, ...(list.value?.entries ?? [])].find(t => t?.operation === 'copywriting' && unresolved(t.status))
  const canSubmit = shouldLiveQuote && !outstanding && blockReason === null && !!wallet.value && (!shouldLiveQuote || (quoteMatchesSig && quoteState.status === 'ready' && validateAuthoritativeQuote(activeQuote, 'copywriting', wallet.value).ok))

  useEffect(() => {
    if (!shouldLiveQuote) {
      ++quoteSeq.current
      setQuoteState({ status: 'idle', sig: '', entry: null })
      return
    }
    const seq = ++quoteSeq.current
    setQuoteState({ status: 'pending', sig: quoteSig, entry: null })
    let alive = true
    const timer = window.setTimeout(() => {
      void buildPayload().then(payload => quoteTask('copywriting', payload).then(checkSelection))
        .then(res => {
          if (!alive || seq !== quoteSeq.current) return
          setQuoteState({ status: 'ready', sig: quoteSig, entry: res })
        })
        .catch((err) => {
          if (attachments.length > 0 && [404, 410, 422].includes((err as { status?: number })?.status ?? 0)) {
            invalidateAttachmentUploads(attachments)
          }
          if (!alive || seq !== quoteSeq.current) return
          setQuoteState({ status: 'error', sig: quoteSig, entry: null })
        })
    }, 220)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [shouldLiveQuote, quoteSig, attachments, assetId, trimmedPrompt, count, channel, style, hasRef]) // eslint-disable-line react-hooks/exhaustive-deps

  async function detail(id: string) {
    const result = await http<AiTask>(`/v1/tasks/${id}`)
    setPollError('')
    setTask(result)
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
    const payload = await buildPayload()
    if (isStale()) return
    let freshQuote: TaskAccessEntry
    try {
      freshQuote = await quoteTask('copywriting', payload).then(checkSelection)
    } catch (err) {
      if (attachments.length > 0 && [404, 410, 422].includes((err as { status?: number })?.status ?? 0)) {
        invalidateAttachmentUploads(attachments)
      }
      if (isStale()) return
      setQuoteState({ status: 'error', sig: submittedQuoteSig, entry: null })
      throw new Error(blockedReasonMessage('quote_unavailable', readLanguage()))
    }
    if (isStale()) return
    setQuoteState({ status: 'ready', sig: submittedQuoteSig, entry: freshQuote })
    const quoteCheck = validateAuthoritativeQuote(freshQuote, 'copywriting', wallet.value)
    if (!quoteCheck.ok) {
      const msg = blockedReasonMessage(normalizeBlockedReason(quoteCheck.reason), readLanguage())
      throw new Error(msg || uiLabel('此操作当前没有可用的调用额度。'))
    }
    if (isStale()) return
    if (quoteChanged(activeQuote, freshQuote)) throw new Error(blockedReasonMessage('quote_stale', readLanguage()))
    const signature = JSON.stringify({ kind: 'copywriting', payload })
    if (pending.current?.signature !== signature) pending.current = { key: crypto.randomUUID(), signature }
    const result = await createTask('copywriting', payload, pending.current.key, freshQuote).catch(error => {
      if (attachments.length > 0 && [404, 410, 422].includes((error as { status?: number })?.status ?? 0)) {
        invalidateAttachmentUploads(attachments)
      }
      if (['quote_stale', 'quote_required'].includes(error?.code) && !isStale()) {
        setQuoteRetry(value => value + 1)
        void wallet.reload()
      }
      throw error
    })
    pending.current = null
    if (!mountedRef.current) return
    setTask(result)
    await Promise.all([list.reload(), wallet.reload()])
    window.dispatchEvent(new Event('zs-wallet-changed'))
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

  function startDraftFromPost(postItem: NonNullable<NonNullable<AiTask['result']>['posts']>[number]) {
    onUseDraft({ ...newDraft(channel), ...postItem, topic: prompt.trim() || postItem.title })
  }

  const recent = list.value?.entries.filter(item => item.operation === 'copywriting')

  return (
    <div className="zv-stack zv-studio">
      {operation.feedback}
      {wallet.error && <Alert type="error" title={wallet.error} action={<RefreshButton onClick={() => void wallet.reload()} />} />}
      {wallet.value?.provider === 'mock' && <Alert type="warning" title={uiLabel('预览环境，生成内容仅供参考。')} />}

      <div className="zv-studio-layout creation-stage">
        <CreationBackdrop active={!!task || operation.busy} />
        <Panel title={uiLabel('创作请求')}>
          <form className="zv-stack" onSubmit={event => { event.preventDefault(); void operation.run(submit) }}>
            <div className="zv-fields">
              {!platform && (
                <label>
                  {uiLabel('发布平台')}
                  <Select
                    value={channel}
                    options={[
                      { value: 'xiaohongshu', label: <PlatformBadge platform="xiaohongshu" size={16} label={uiLabel('小红书')} /> },
                      { value: 'xianyu', label: <PlatformBadge platform="xianyu" size={16} label={uiLabel('闲鱼')} /> },
                      { value: 'douyin', label: <PlatformBadge platform="douyin" size={16} label={uiLabel('抖音')} /> },
                    ]}
                    onChange={setChannel}
                  />
                </label>
              )}
              <label>
                {uiLabel('风格')}
                <Select value={style} options={(['专业实用', '真实分享', '简明直接'] as const).map(value => ({ value, label: uiLabel(value) }))} onChange={setStyle} />
              </label>
              <label>
                {uiLabel('生成数量')}
                <InputNumber min={1} max={3} value={count} onChange={v => setCount(v ?? 1)} />
              </label>
              <label>
                {uiLabel('选择图片素材')}
                <Select
                  allowClear
                  value={assetId || undefined}
                  loading={assets.busy}
                  options={assets.value?.entries.map(a => ({ value: a.id, label: a.name }))}
                  onChange={v => {
                    if (v) {
                      for (const item of attachmentsRef.current) {
                        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl)
                      }
                      setAttachments([])
                    }
                    setAssetId(v || '')
                  }}
                />
              </label>
            </div>

            <AssistantComposer
              model={composerModel}
              text={prompt}
              onTextChange={setPrompt}
              maxLength={8000}
              placeholder={uiLabel('主题或商品要点')}
              inputAriaLabel={uiLabel('主题或商品要点')}
              submitLabel={uiLabel('生成帖子')}
              submitType="submit"
              busy={operation.busy}
              sendDisabled={!canSubmit || !trimmedPrompt}
              onSubmit={() => void operation.run(submit)}
              onFiles={files => void addFiles(files)}
              attachments={composerAttachments}
              maxAttachments={MAX_ATTACHMENTS}
              onRemoveAttachment={removeAttachment}
              multiple
              extraTools={
                <VoiceInput
                  disabled={operation.busy}
                  onText={text => setPrompt(value => [value, text].filter(Boolean).join(' ').slice(0, 8000))}
                />
              }
            />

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
            {blockReason && blockReason !== 'quote_pending' && trimmedPrompt && (
              <BillingErrorNotice
                reason={blockReason}
                required={hold}
                available={effectiveAvailable}
                onRefresh={() => { setQuoteRetry(v => v + 1); void wallet.reload() }}
                onWallet={() => { location.hash = 'wallet' }}
              />
            )}
          </form>
        </Panel>

        <Panel title={uiLabel('任务结果')} actions={task && <RefreshButton busy={operation.busy} onClick={() => void operation.run(() => detail(task.id))} />}>
          {!task ? (
            <EmptyData text={uiLabel('选择记录查看，或提交新的任务')} />
          ) : (
            <>
              <div className="zv-toolbar">
                <Tag color="blue">{statusLabel(task.status)}</Tag>
                <span>{operationLabel(task.operation)}</span>
                {task.result?.simulated && <Tag>{uiLabel('预览结果')}</Tag>}
                {activeStatuses.includes(task.status) && task.status !== 'cancel_requested' && (
                  <Button
                    size="small"
                    danger
                    icon={<Square size={12} />}
                    onClick={() => void operation.run(async () => { setTask(await post<AiTask>(`/v1/tasks/${task.id}/cancel`, {})); await list.reload() })}
                  >
                    {uiLabel('请求取消')}
                  </Button>
                )}
              </div>

              {pollError && <Alert title={pollError} type="warning" />}
              {activeStatuses.includes(task.status) && <AiGenerationState key={task.id} />}
              {task.errorCode && !unresolved(task.status) && <p role="status">{copy(['任务未完成，请在使用记录中核对结果和额度。', 'Check the task and credits in Usage.'])}</p>}
              <PostCarousel key={task.id}>
              {task.result?.posts?.map((postItem, index) => (
                <article className="zv-output zv-copy-card" key={index}>
                  <h3>{postItem.title}</h3>
                  <p>{postItem.body}</p>
                  <p className="zv-copy-tags">{postItem.tags}</p>
                  <div className="zv-toolbar">
                    <Button
                      icon={<Copy size={14} />}
                      onClick={() =>
                        void operation.run(async () => {
                          await navigator.clipboard.writeText([postItem.title, postItem.body, postItem.tags].join('\n'))
                          operation.setNotice(copy(['已复制', 'Copied']))
                        })
                      }
                    >
                      {copy(['复制', 'Copy'])}
                    </Button>
                    <Button type="primary" ghost icon={<FilePlus size={14} />} onClick={() => startDraftFromPost(postItem)}>
                      {uiLabel('编辑为草稿')}
                    </Button>
                    <Button
                      icon={<FolderPlus size={14} />}
                      onClick={() => setArchivePost({ title: postItem.title, text: postItem.body, tags: postItem.tags })}
                    >
                      {copy(['保存到内容库', 'Save to library'])}
                    </Button>
                  </div>
                </article>
              ))}
              </PostCarousel>
            </>
          )}
        </Panel>
      </div>

      <Panel title={uiLabel('最近 AI 任务')} actions={<RefreshButton busy={list.busy} onClick={() => void list.reload()} />}>
        <LoadState error={list.error} busy={list.busy}>
          {recent && (recent.length ? (
            <ul className="zv-record-list">
              {recent.map(item => (
                <li key={item.id}>
                  <ActionButton type="button" aria-pressed={item.id === task?.id} onClick={() => void operation.run(() => detail(item.id))}>
                    <strong>{operationLabel(item.operation)} · {statusLabel(item.status)}</strong>
                    <span>{dateLabel(item.createdAt)}</span>
                  </ActionButton>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyData text={uiLabel('尚无 AI 任务')} />
          ))}
        </LoadState>
      </Panel>
      <SaveToCloudFolderModal
        open={!!archivePost}
        onClose={() => setArchivePost(null)}
        initialTitle={archivePost?.title ?? ''}
        initialText={archivePost?.text ?? ''}
        initialPlatform={channel}
        initialTags={archivePost?.tags ?? ''}
      />
    </div>
  )
}
