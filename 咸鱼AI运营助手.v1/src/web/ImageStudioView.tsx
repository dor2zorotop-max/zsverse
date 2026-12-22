import { VoiceInput } from '../components/VoiceInput'
import { AssistantComposer } from '../components/AssistantComposer'
import { useTaskModel } from '../features/billing/TaskModel'
import { ZsGeneratedDeck } from '../components/ZsGeneratedDeck'
import { Button, ActionButton, GlassTabs } from '../components/GlassControls'
import { ImageQuality, type Quality } from '../components/ImageQuality'
import { Settlement } from '../features/billing/TaskAmounts'
import { quoteChanged, unresolved } from '../features/billing/taskQuote'
import { useSamples, originalBlob } from './samples'
import { SampleGallery } from './SampleGallery'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, InputNumber, Select, Tag } from 'antd'
import { FolderPlus, Square } from 'lucide-react'
import { SaveToCloudFolderModal } from '../components/SaveToCloudFolderModal'
import { dateLabel, operationLabel, statusLabel, type TaskAccessEntry } from '../features/billing/wallet'
import { spendable, taskHold, validateAuthoritativeQuote } from '../features/billing/taskQuote'
import { notify } from '../mvp/toast'
import { PokerImageDeck, resolveImageExt } from '../components/PokerImageDeck'
import { AiGenerationState } from '../components/AiGenerationState'
import { BillingErrorNotice, blockedReasonMessage, normalizeBlockedReason, resolveBillingBlockReason } from '../components/BillingErrorNotice'
import { accountApi, assetsApi, createTask, http, post, quoteTask, type AiTask } from './api'
import { EmptyData, LoadState, Panel, RefreshButton, useData, useOperation } from './shared'
import { label as uiLabel, readLanguage, useSiteLanguage } from './siteLocale'
import { activeStatuses, imageTypes, referenceAsPng, studioSizes, taskList, useTaskPokerImages } from './studioHelpers'

export function ImageStudioView() {
  const { copy } = useSiteLanguage()
  const wallet = useData(accountApi.wallet)
  const list = useData(taskList)
  const assets = useData(assetsApi.list)
  const operation = useOperation()

  const samples = useSamples()
  const [kind, setKind] = useState<'image_generation' | 'image_edit'>('image_generation')
  const [size, setSize] = useState<string>(studioSizes[1].size)
  const [count, setCount] = useState(1)
  const [prompt, setPrompt] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const { composerModel } = useTaskModel()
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
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      ++submitSeqRef.current
      ++quoteSeq.current
    }
  }, [])
  const pending = useRef<{ key: string; signature: string } | null>(null)

  const pricing = wallet.value?.catalog.pricing.find(rule => rule.operation === kind)
  const taskAccess = wallet.value?.taskAccess?.[kind] ?? null
  const acceptance = wallet.value?.aiAcceptance
  const isAcceptance = taskAccess ? taskAccess.source === 'acceptance' : !!acceptance
  const remaining = taskAccess?.source === 'acceptance' ? (taskAccess.remainingCalls ?? 0) : (acceptance?.[kind] ?? 0)
  const available = taskAccess ? taskAccess.availableCredits : (wallet.value && pricing ? spendable(wallet.value, pricing) : 0)
  const singleImage = kind === 'image_edit' || isAcceptance
  const imageCount = singleImage ? 1 : count
  const hasEditRef = Boolean(file || assetId)
  const trimmedPrompt = prompt.trim()
  const refIdentity = file ? `${file.name}:${file.size}:${file.lastModified}` : assetId
  const [selectedQuality,setQuality]=useState<Quality>('high')
  const quality=isAcceptance?'high':selectedQuality
  const quoteSig = `${quality}:${kind}:${size}:${imageCount}:${trimmedPrompt}:${refIdentity}:${wallet.value?.catalog.pricing.find(r => r.operation === kind)?.version ?? ''}:${quoteRetry}`
  latestQuoteSigRef.current = quoteSig
  const shouldLiveQuote = Boolean(wallet.value && (kind === 'image_generation' ? Boolean(trimmedPrompt) : Boolean(trimmedPrompt && hasEditRef)))
  const quoteMatchesSig = quoteState.sig === quoteSig
  const activeQuote = quoteMatchesSig && quoteState.status === 'ready' ? quoteState.entry : null
  const effectiveQuoteStatus: 'idle' | 'pending' | 'ready' | 'error' = !shouldLiveQuote
    ? 'idle'
    : !quoteMatchesSig
      ? 'pending'
      : quoteState.status
  const hold = activeQuote?.reserve ?? taskAccess?.reserve ?? (pricing ? taskHold(pricing, trimmedPrompt || 'image', imageCount) : null)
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
    imageOptionsValid: imageCount >= 1 && imageCount <= (singleImage ? 1 : 4),
    taskAccess,
    liveQuote: activeQuote,
    quoteStatus: effectiveQuoteStatus,
  })
  async function buildPayload() {
    const payload: Record<string, unknown> = {
      origin: 'workbench',
      prompt: prompt.trim(),
      quality,
      size,
      n: imageCount,
    }
    if (kind === 'image_edit') {
      let reference: Blob | null = file
      if (!reference && assetId) reference = await assetsApi.read(assetId)
      if (!reference) throw new Error(uiLabel('请选择参考图片。'))
      payload.referenceBase64 = await referenceAsPng(reference)
    }
    return payload
  }

  const outstanding = [task, ...(list.value?.entries ?? [])].find(t => t?.operation === kind && unresolved(t.status))
  const canSubmit = shouldLiveQuote && !outstanding && blockReason === null && !!wallet.value && (!shouldLiveQuote || (quoteMatchesSig && quoteState.status === 'ready' && validateAuthoritativeQuote(activeQuote, kind, wallet.value).ok))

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
      void buildPayload().then(payload => quoteTask(kind, payload))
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
  }, [shouldLiveQuote, quoteSig, file, kind, size, imageCount, trimmedPrompt])

  const handleUseAsReference = useCallback((refFile: File) => {
    setKind('image_edit')
    setCount(1)
    setFile(refFile)
    setAssetId('')
    notify(copy(['已设为编辑参考图，请输入修改描述。', 'Loaded as reference image for editing.']), 'info')
  }, [copy])

  const pokerImages = useTaskPokerImages(task, handleUseAsReference)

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
      freshQuote = await quoteTask(kind, payload)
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
    const signature = JSON.stringify({ kind, payload })
    if (pending.current?.signature !== signature) pending.current = { key: crypto.randomUUID(), signature }
    const result = await createTask(kind, payload, pending.current.key, freshQuote).catch(error => {
      if (['quote_stale','quote_required'].includes(error?.code) && !isStale()) {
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

  useEffect(() => {
    if (task) return
    const running = list.value?.entries.find(item =>
      imageTypes.includes(item.operation) && activeStatuses.includes(item.status))
    if (running) setTask(selected => selected ?? running)
  }, [list.value, task])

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

  const recent = list.value?.entries.filter(item => imageTypes.includes(item.operation))
  const diagSamples = samples.slice(0, 10)
  return (
    <div className="zv-image-studio-v3">
      {/* #5 Nano Banana diagonal drifting sample ambient backdrop */}
      {diagSamples.length > 0 && (
        <div className="zv-studio-diag-bg" aria-hidden="true">
          <div className="zv-diag-row row-odd">
            {[...diagSamples, ...diagSamples].map((item, idx) => (
              <img key={`d1-${item.id}-${idx}`} src={item.src} alt="" loading="lazy" decoding="async" />
            ))}
          </div>
          <div className="zv-diag-row row-even">
            {[...diagSamples.slice().reverse(), ...diagSamples.slice().reverse()].map((item, idx) => (
              <img key={`d2-${item.id}-${idx}`} src={item.src} alt="" loading="lazy" decoding="async" />
            ))}
          </div>
        </div>
      )}

      <div className="zv-studio-v3-content">

        {operation.feedback}
        {wallet.error && <Alert type="error" title={wallet.error} action={<RefreshButton onClick={() => void wallet.reload()} />} />}

        <div className="zv-studio-v3-grid">
          <form
            className="zv-studio-card zv-stack deep-agent-composer"
            onSubmit={e => { e.preventDefault(); void operation.run(submit) }}
          >
            <div className="zv-studio-card-head">
              <GlassTabs
                aria-label="Image Studio"
                value={kind}
                onValueChange={v => { setKind(v as 'image_generation' | 'image_edit'); setCount(1); setFile(null); setAssetId('') }}
                options={[
                  { value: 'image_generation', label: uiLabel('生成图片') },
                  { value: 'image_edit', label: uiLabel('编辑图片') },
                ]}
              />
              <div className="zv-ratio-pills" role="group" aria-label={uiLabel('图像尺寸')}>
                {studioSizes.map(item => (
                  <ActionButton
                    key={item.size}
                    type="button"
                    className={size === item.size ? 'active' : undefined}
                    onClick={() => setSize(item.size)}
                  >
                    {item.ratio}
                  </ActionButton>
                ))}
              </div>
              {!isAcceptance && <ImageQuality value={quality} onChange={setQuality}/>}
              <span className="zv-muted">{size} · {quality}</span>
              {kind === 'image_generation' && (
                <label className="zv-inline-count">
                  <span>{copy(['张数', 'Count'])}</span>
                  <InputNumber
                    min={1}
                    max={isAcceptance ? 1 : 4}
                    value={isAcceptance ? 1 : count}
                    onChange={v => setCount(v ?? 1)}
                    style={{ width: 64 }}
                  />
                </label>
              )}
            </div>

            <AssistantComposer model={composerModel} text={prompt} onTextChange={setPrompt}
              maxLength={8000} placeholder={uiLabel('提示词')} inputAriaLabel={uiLabel('提示词')}
              submitLabel={kind === 'image_edit' ? uiLabel('编辑图片') : uiLabel('生成图片')} submitType="submit"
              busy={operation.busy}
              sendDisabled={!canSubmit || !prompt.trim()} onSubmit={() => void operation.run(submit)}
              attachments={file ? [{ id: 'ref', name: file.name, kind: 'image' }] : assetId ? [{ id: 'asset', name: assets.value?.entries.find(a => a.id === assetId)?.name ?? uiLabel('图片素材'), kind: 'image' }] : []}
              maxAttachments={1}
              onRemoveAttachment={removed => { if (removed === 'ref') setFile(null); if (removed === 'asset') setAssetId('') }}
              onFiles={files => {
                const picked = Array.from(files)[0]
                if (!picked) return
                setFile(picked)
                setAssetId('')
                setKind('image_edit')
                setCount(1)
              }}
              extraTools={
                <VoiceInput disabled={operation.busy}
                  onText={text => setPrompt(value => [value, text].filter(Boolean).join(' ').slice(0, 8000))} />
              } />

            {kind === 'image_edit' && (
              <div className="zv-fields">
                <label>
                  {uiLabel('选择图片素材')}
                  <Select
                    allowClear
                    value={assetId || undefined}
                    loading={assets.busy}
                    options={assets.value?.entries.map(a => ({ value: a.id, label: a.name }))}
                    onChange={v => { setAssetId(v || ''); setFile(null) }}
                  />
                </label>
              </div>
            )}

            {outstanding && <Button disabled={operation.busy} onClick={() => void operation.run(async () => {
              await detail(outstanding.id)
              await Promise.all([list.reload(), wallet.reload()])
            })}>{copy(['查询原任务', 'Check original task'])}</Button>}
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

          {/* Current Result Panel with Unified Poker-Card Deck */}
          <div className="zv-studio-card zv-stack">
            <div className="zv-section-heading">
              <h3 style={{ margin: 0 }}>{uiLabel('任务结果')}</h3>
              {task && <RefreshButton busy={operation.busy} onClick={() => void operation.run(() => detail(task.id))} />}
            </div>

            {!task ? (
              <div className="zv-studio-result-empty">
                <p>{copy(['提交生图后，作品将以扑克牌扇形呈现在此处，点击即可居中改名与批量下载。', 'Generated sets appear here as a fanned poker deck for instant inspection and ZIP export.'])}</p>
                <PokerImageDeck
                  items={samples.slice(0, 3).map(s => ({
                    id: `demo-${s.id}`,
                    src: s.src,
                    getBlob: () => originalBlob(s),
                    name: `${copy(s.title)}${resolveImageExt({ src: s.originalSrc || s.src, name: s.id })}`,
                  }))}
                  align="left"
                  groupLabel="zsverse-showcase-samples"
                />
              </div>
            ) : (
              <>
                <div className="zv-toolbar">
                  <Tag color="blue">{statusLabel(task.status)}</Tag>
                  <span>{operationLabel(task.operation)}</span>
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
                {pollError && <Alert type="warning" title={pollError} />}
                <Settlement task={task} />
                {task.errorCode && !unresolved(task.status) && <p role="status">{copy(['任务未完成，请在使用记录中核对结果和额度。','Check the task and credits in Usage.'])}</p>}
                {activeStatuses.includes(task.status) && <AiGenerationState key={task.id} startedAt={task.createdAt} progress={task.progressPercent} image />}
                  {pokerImages.length > 0 && (
                    <>
                      <ZsGeneratedDeck items={pokerImages} align="left" groupLabel={`studio-${task.id.slice(0, 6)}`} />
                      <div className="zv-toolbar">
                        <Button icon={<FolderPlus size={14} />} onClick={() => setArchiveOpen(true)}>
                          {copy(['存图文到云端文件夹', 'Save to cloud folder'])}
                        </Button>
                      </div>
                    </>
                  )}
              </>
            )}
          </div>
        </div>

        <section className="zv-studio-gallery-band">
          <SampleGallery samples={samples} marquee onApply={sample => {
            setKind('image_generation')
            setFile(null)
            setAssetId('')
            setSize(sample.size)
            setPrompt(copy(sample.prompt))
            window.scrollTo({ top: 0, behavior: 'smooth' })
            notify(copy(['已填入同款提示词与画幅比例', 'Applied sample prompt & ratio']), 'info')
          }} />
        </section>

        {/* Recent Image Tasks */}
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
      </div>
      <SaveToCloudFolderModal
        open={archiveOpen}
        onClose={() => setArchiveOpen(false)}
        initialTitle={trimmedPrompt.slice(0, 48) || copy(['Image Studio 作品', 'Image Studio artwork'])}
        initialText={trimmedPrompt}
        initialImages={pokerImages.map((item, idx) => ({
          id: item.id,
          name: item.name || `studio-${idx + 1}.png`,
          getBlob: item.getBlob ?? (async () => (await fetch(item.src)).blob()),
        }))}
      />
    </div>
  )
}
