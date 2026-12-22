import { ActionButton } from '../../components/GlassControls'
import { ImageIcon, KeyRound, LoaderCircle, RefreshCw, Sparkles } from 'lucide-react'
import { OpenFolderButton } from '../../components/OpenFolderButton'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from '../../components/Modal'
import { UserFacingError } from '../../components/UserFacingError'
import { ChannelRuntimeStatus } from '../../components/ChannelRuntimeStatus'
import { useToast } from '../../components/ToastContext'
import { api, asAppError } from '../../services/ipc'
import type { CredentialStatus, ImageGenerationInput, ImageGenerationRecord, ImageStudioSeed, ProviderChannel } from '../../types'
import { formatBytes, formatDate } from '../../utils/format'
import { imageBriefPrompt, sizeForRatio } from './imageBrief'
import { ReferenceImageManager } from './ReferenceImageManager'

export function ImageStudio({ seed, onConfigure }: { seed: ImageStudioSeed | null; onConfigure: () => void }) {
  const { t, i18n } = useTranslation()
  const { notify } = useToast()
  const [channels, setChannels] = useState<ProviderChannel[]>([])
  const [credential, setCredential] = useState<CredentialStatus>({ configured: false, maskedPreview: null })
  const [input, setInput] = useState<ImageGenerationInput>(initialInput())
  const [history, setHistory] = useState<ImageGenerationRecord[]>([])
  const [current, setCurrent] = useState<ImageGenerationRecord | null>(null)
  const [previews, setPreviews] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)
  const [confirmation, setConfirmation] = useState<ImageGenerationInput | null>(null)
  const [failedInput, setFailedInput] = useState<ImageGenerationInput | null>(null)
  const [failedError, setFailedError] = useState<unknown>(null)
  const runningRef = useRef(false)

  const imageChannels = useMemo(() => channels.filter((channel) => channel.role === 'image' && channel.isEnabled && channel.capabilities.supportsImageGeneration), [channels])
  const selectedChannel = imageChannels.find((channel) => channel.id === input.providerChannelId) ?? imageChannels.find((channel) => channel.isDefault)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [nextChannels, nextHistory] = await Promise.all([api.listProviderChannels(), api.listImageGenerations()])
      setChannels(nextChannels)
      setHistory(nextHistory)
      const selected = nextChannels.find((channel) => channel.role === 'image' && channel.isDefault)
      setInput((currentInput) => currentInput.providerChannelId ? currentInput : { ...currentInput, providerChannelId: selected?.id ?? null })
    } catch (error) {
      notify(t(asAppError(error).messageKey), 'error')
    } finally {
      setLoading(false)
    }
  }, [notify, t])

  useEffect(() => { void load() }, [load])

  useEffect(() => {
    if (!selectedChannel) {
      setCredential({ configured: false, maskedPreview: null })
      return
    }
    let active = true
    void api.providerCredentialStatus(selectedChannel.id)
      .then((status) => { if (active) setCredential(status) })
      .catch((error) => { if (active) notify(t(asAppError(error).messageKey), 'error') })
    return () => { active = false }
  }, [notify, selectedChannel, t])

  useEffect(() => {
    if (!seed) return
    setInput((value) => ({
      ...value,
      sourceProductId: seed.sourceProductId,
      sourceGenerationId: seed.sourceGenerationId,
      prompt: imageBriefPrompt(seed),
      avoidElements: seed.imageBrief.avoidElements.join(', '),
      size: sizeForRatio(seed.imageBrief.recommendedAspectRatio),
    }))
  }, [seed])

  const showRecord = useCallback(async (record: ImageGenerationRecord) => {
    setCurrent(record)
    try {
      const entries = await Promise.all(record.assets.map(async (asset) => [asset.id, await api.readAssetPreview(asset.id)] as const))
      setPreviews(Object.fromEntries(entries))
    } catch (error) {
      notify(t(asAppError(error).messageKey), 'error')
    }
  }, [notify, t])

  const requestGeneration = (nextInput: ImageGenerationInput = input) => {
    if (nextInput.references.length > 0 && nextInput.routePolicy !== 'hosted_only') {
      notify(t('m3e.route.switchRequired'), 'error')
      return
    }
    setConfirmation(nextInput)
  }

  const generate = async (nextInput: ImageGenerationInput) => {
    if (runningRef.current) return
    if (!credential.configured) {
      notify(t('m3.image.keyRequired'), 'error')
      return
    }
    if (nextInput.prompt.trim().length < 3) {
      notify(t('m3.image.promptRequired'), 'error')
      return
    }
    runningRef.current = true
    setRunning(true)
    setInput(nextInput)
    try {
      const record = await api.generateImage(nextInput)
      await showRecord(record)
      notify(t('m3.image.generationSuccess'), 'success')
      setFailedInput(null)
      setFailedError(null)
      setHistory(await api.listImageGenerations())
    } catch (error) {
      const parsed = asAppError(error)
      notify(t(parsed.messageKey), 'error')
      setFailedInput(nextInput)
      setFailedError(error)
      const nextHistory = await api.listImageGenerations().catch(() => history)
      setHistory(nextHistory)
      const newestFailed = nextHistory.find((record) => record.status === 'failed')
      if (newestFailed) setCurrent(newestFailed)
    } finally {
      runningRef.current = false
      setRunning(false)
      setConfirmation(null)
    }
  }

  return <div className="image-studio">
    <section className="ai-panel image-form-panel">
      <div className="ai-panel-heading"><div><h2>{t('m3.image.formTitle')}</h2><p>{t('m3.image.formHint')}</p></div><ImageIcon size={20} /></div>
      {!credential.configured ? <div className="ai-config-state"><KeyRound size={17} /><div><strong>{selectedChannel ? t('fresh.required') : t('fresh.imageUnavailable')}</strong><p>{t('m3.image.keyHint')}</p></div><ActionButton className="button button-secondary" type="button" onClick={onConfigure}>{t('m2.ai.configureApi')}</ActionButton></div> : null}
      {selectedChannel ? <ChannelRuntimeStatus channel={selectedChannel} /> : null}
      <div className="image-form-grid">
        <label className="field-wide"><span>{t('m3.image.channel')}</span><select value={input.providerChannelId ?? ''} onChange={(event) => setInput({ ...input, providerChannelId: event.target.value || null })}>{imageChannels.map((channel) => <option value={channel.id} key={channel.id}>{channel.displayName} · {channel.defaultModel}</option>)}</select></label>
        <fieldset className="route-selector field-wide"><legend>{t('m3e.route.label')}</legend><label><input type="radio" name="studio-route" checked={input.routePolicy === 'direct_only'} onChange={() => setInput({ ...input, routePolicy: 'direct_only' })} /><span><strong>{t('m3e.route.direct')}</strong><small>{t('m3e.route.directHint')}</small></span></label><label><input type="radio" name="studio-route" checked={input.routePolicy === 'hosted_only'} disabled={!selectedChannel?.capabilities.supportsReferenceImages} onChange={() => setInput({ ...input, routePolicy: 'hosted_only' })} /><span><strong>{t('m3e.route.hosted')}</strong><small>{t('m3e.route.hostedHint')}</small></span></label></fieldset>
        <label className="field-wide"><span>{t('m3.image.prompt')}</span><textarea rows={8} value={input.prompt} maxLength={8000} onChange={(event) => setInput({ ...input, prompt: event.target.value })} /></label>
        <label className="field-wide"><span>{t('m3.image.avoid')}</span><textarea rows={3} value={input.avoidElements} maxLength={2000} onChange={(event) => setInput({ ...input, avoidElements: event.target.value })} /></label>
        <label><span>{t('m3.image.size')}</span><input value={input.size} placeholder="1152x2048" onChange={(event) => setInput({ ...input, size: event.target.value })} /></label>
        <label><span>{t('m3.image.quality')}</span><select value={input.quality} onChange={(event) => setInput({ ...input, quality: event.target.value as ImageGenerationInput['quality'] })}><option value="auto">Auto</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
        <label><span>{t('m3.image.outputFormat')}</span><select value={input.outputFormat} onChange={(event) => setInput({ ...input, outputFormat: event.target.value as ImageGenerationInput['outputFormat'], postProcess: { ...input.postProcess, outputFormat: event.target.value as ImageGenerationInput['outputFormat'] } })}><option value="auto">Auto</option><option value="png">PNG</option><option value="jpeg">JPEG</option><option value="webp">WebP</option></select></label>
        <label><span>{t('m3.image.count')}</span><input type="number" min={1} max={4} value={input.count} onChange={(event) => setInput({ ...input, count: Number(event.target.value) })} /></label>
        <ReferenceImageManager value={input.references} onChange={(references) => setInput({ ...input, references })} max={Math.min(8, selectedChannel?.capabilities.maxReferenceImages || 8)} disabled={running} />
      </div>
      {input.references.length > 0 && input.routePolicy !== 'hosted_only' ? <p className="image-error">{t('m3e.route.switchRequired')}</p> : null}
      <fieldset className="image-postprocess"><legend>{t('m3.image.postProcess')}</legend><label className="checkbox-line"><input type="checkbox" checked={input.postProcess.enforceTargetSize} onChange={() => setInput({ ...input, postProcess: { ...input.postProcess, enforceTargetSize: !input.postProcess.enforceTargetSize, fitMode: input.postProcess.enforceTargetSize ? 'none' : 'contain' } })} />{t('m3.image.enforceSize')}</label>{input.postProcess.enforceTargetSize ? <><label><span>{t('m3.image.fitMode')}</span><select value={input.postProcess.fitMode} onChange={(event) => setInput({ ...input, postProcess: { ...input.postProcess, fitMode: event.target.value as ImageGenerationInput['postProcess']['fitMode'] } })}><option value="contain">Contain</option><option value="cover_center_crop">Cover / center crop</option></select></label><label className="checkbox-line"><input type="checkbox" checked={input.postProcess.upscaleIfSmaller} onChange={() => setInput({ ...input, postProcess: { ...input.postProcess, upscaleIfSmaller: !input.postProcess.upscaleIfSmaller } })} />{t('m3.image.upscale')}</label></> : null}</fieldset>
      <div className="ai-submit-row"><ActionButton className="button button-primary" type="button" disabled={running || !credential.configured || !selectedChannel || (input.references.length > 0 && input.routePolicy !== 'hosted_only')} onClick={() => requestGeneration()}>{running ? <LoaderCircle className="spin" size={16} /> : <Sparkles size={16} />}{running ? t('m3.image.generating') : t('m3.image.generate')}</ActionButton><p>{t('m3.image.costWarning')}</p></div>
    </section>

    <section className="ai-panel image-results-panel">
      <div className="ai-panel-heading sticky-heading"><div><h2>{t('m3.image.results')}</h2><p>{current ? `${current.providerName} · ${current.model}` : t('m3.image.noResultHint')}</p></div></div>
      {current?.assets.length ? <div className="image-result-grid">{current.assets.map((asset) => <article key={asset.id}><div className="generated-preview">{previews[asset.id] ? <img src={previews[asset.id]} alt={asset.originalName} /> : <LoaderCircle className="spin" size={20} />}</div><div><strong>{asset.originalName}</strong><dl><div><dt>{t('m3.image.actualSize')}</dt><dd>{asset.actualSize}</dd></div><div><dt>{t('m3.image.finalSize')}</dt><dd>{asset.outputSize}</dd></div><div><dt>{t('m3.image.fileSize')}</dt><dd>{formatBytes(asset.sizeBytes)}</dd></div></dl>{asset.postprocessed ? <p>{t('m3.image.postprocessedNote')}</p> : null}<OpenFolderButton path={parentDirectory(asset.localPath)} /></div></article>)}</div> : <div className="ai-preview-empty"><ImageIcon size={32} /><h2>{t('m3.image.noResults')}</h2><p>{t('m3.image.noResultHint')}</p></div>}
      {failedInput ? <div className="route-failure"><strong>{t('m3e.route.failureTitle')}</strong>{failedError ? <UserFacingError error={failedError} /> : <p>{t('m3e.route.failureBody')}</p>}<div className="inline-actions"><ActionButton className="button button-secondary" type="button" onClick={() => requestGeneration(failedInput)}><RefreshCw size={15} />{t('m3e.route.retryCurrent')}</ActionButton><ActionButton className="button button-secondary" type="button" onClick={() => document.querySelector<HTMLSelectElement>('.image-form-grid select')?.focus()}>{t('m3e.route.chooseChannel')}</ActionButton>{failedInput.routePolicy === 'direct_only' && selectedChannel?.capabilities.supportsReferenceImages ? <ActionButton className="button button-primary" type="button" onClick={() => setConfirmation({ ...failedInput, routePolicy: 'hosted_only' })}>{t('m3e.route.retryHosted')}</ActionButton> : null}</div></div> : null}
    </section>

    <section className="generation-history image-history"><div className="section-heading"><div><h2>{t('m3.image.history')}</h2><p>{t('m3.image.historyHint')}</p></div></div>{loading ? <div className="loading-row">{t('common.loading')}</div> : null}{!loading && history.length === 0 ? <p className="history-empty">{t('m3.image.noHistory')}</p> : <div className="history-list">{history.map((record) => <article key={record.id}><ActionButton className="history-main" type="button" onClick={() => void showRecord(record)}><span className={`status status-${record.status === 'completed' ? 'active' : record.status === 'failed' ? 'archived' : 'draft'}`}>{t(`m3.image.status.${record.status}`)}</span><strong>{record.prompt}</strong><small>{record.providerName} · {record.model}{record.references.length ? ` · ${t('m3e.route.referenceCount')} ${record.references.length}` : ''}</small><em>{formatDate(record.createdAt, i18n.language)}</em></ActionButton><ActionButton className="icon-button" type="button" disabled={running} title={t('m3.image.generateAgain')} onClick={() => requestGeneration(record.requestData)}><RefreshCw size={15} /></ActionButton></article>)}</div>}</section>
    {confirmation ? <Modal title={t(confirmation.routePolicy === 'hosted_only' ? 'm3e.route.referenceConfirmTitle' : 'm3d.costTitle')} onClose={() => setConfirmation(null)} footer={<><ActionButton className="button button-secondary" type="button" onClick={() => setConfirmation(null)}>{t('common.cancel')}</ActionButton><ActionButton className="button button-primary" type="button" onClick={() => void generate(confirmation)}>{t('m3e.route.confirmGenerate')}</ActionButton></>}><GenerationConfirmation input={confirmation} channel={imageChannels.find((channel) => channel.id === confirmation.providerChannelId) ?? selectedChannel} /></Modal> : null}
  </div>
}

function GenerationConfirmation({ input, channel }: { input: ImageGenerationInput; channel?: ProviderChannel }) {
  const { t } = useTranslation()
  return <div className="generation-confirmation"><dl><div><dt>{t('m3e.route.provider')}</dt><dd>{channel?.displayName ?? '—'}</dd></div><div><dt>{t('m3e.route.route')}</dt><dd>{t(input.routePolicy === 'hosted_only' ? 'm3e.route.hosted' : 'm3e.route.direct')}</dd></div><div><dt>{t('m3e.route.model')}</dt><dd>{channel?.defaultModel ?? '—'}</dd></div><div><dt>{t('m3e.route.referenceCount')}</dt><dd>{input.references.length}</dd></div><div><dt>{t('m3e.route.outputCount')}</dt><dd>{input.count}</dd></div></dl><p>{t('m3e.route.costWarning')}</p></div>
}

function initialInput(): ImageGenerationInput {
  return {
    providerChannelId: null,
    sourceProductId: null,
    sourceGenerationId: null,
    prompt: '',
    avoidElements: '',
    size: '1152x2048',
    quality: 'high',
    outputFormat: 'png',
    count: 1,
    routePolicy: 'direct_only',
    references: [],
    postProcess: { enforceTargetSize: false, fitMode: 'none', upscaleIfSmaller: false, outputFormat: 'png' },
  }
}

function parentDirectory(path: string) {
  const index = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'))
  return index > 0 ? path.slice(0, index) : path
}
