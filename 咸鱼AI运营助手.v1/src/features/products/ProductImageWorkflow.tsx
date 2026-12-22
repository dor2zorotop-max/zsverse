import { ActionButton } from '../../components/GlassControls'
import { openPath } from '@tauri-apps/plugin-opener'
import { ArrowDown, ArrowUp, FolderOpen, ImagePlus, LoaderCircle, RefreshCw, Star, Unlink } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from '../../components/Modal'
import { useToast } from '../../components/ToastContext'
import { api, asAppError } from '../../services/ipc'
import type {
  Asset,
  ImageRoutePolicy,
  ProductDetail,
  ProductImageItemRecord,
  ProductImagePlan,
  ProductImagePlanInput,
  ProductImageRole,
  ProductImageSetRecord,
  ProviderChannel,
} from '../../types'
import { ReferenceImageManager } from '../ai/ReferenceImageManager'

type Confirmation =
  | { kind: 'text' }
  | { kind: 'images' }
  | { kind: 'retry'; item: ProductImageItemRecord; routePolicy: ImageRoutePolicy }

export function ProductImageWorkflow({ detail }: { detail: ProductDetail }) {
  const { t } = useTranslation()
  const { notify } = useToast()
  const [channels, setChannels] = useState<ProviderChannel[]>([])
  const [sets, setSets] = useState<ProductImageSetRecord[]>([])
  const [assets, setAssets] = useState<Asset[]>([])
  const [previews, setPreviews] = useState<Record<string, string>>({})
  const [planInput, setPlanInput] = useState<ProductImagePlanInput>(() => defaultPlanInput(detail.product.id))
  const [plan, setPlan] = useState<ProductImagePlan | null>(null)
  const [routePolicy, setRoutePolicy] = useState<ImageRoutePolicy>('direct_only')
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const [attachOpen, setAttachOpen] = useState(false)
  const [attachRole, setAttachRole] = useState<ProductImageRole>('detail')
  const [busy, setBusy] = useState<string | null>(null)

  const imageChannels = useMemo(
    () => channels.filter((channel) => channel.role === 'image' && channel.isEnabled && channel.capabilities.supportsImageGeneration),
    [channels],
  )
  const selectedChannel = imageChannels.find((channel) => channel.id === planInput.providerChannelId)
    ?? imageChannels.find((channel) => channel.isDefault)
  const items = useMemo(() => sortProductImages(sets.flatMap((set) => set.items)), [sets])
  const imageAssets = useMemo(() => assets.filter((asset) => asset.assetType === 'image'), [assets])
  const referenceRouteReady = planInput.references.length === 0 || (routePolicy === 'hosted_only' && selectedChannel?.capabilities.supportsReferenceImages)

  const load = useCallback(async () => {
    try {
      const [nextSets, nextChannels, nextAssets] = await Promise.all([
        api.listProductImageSets(detail.product.id),
        api.listProviderChannels(),
        api.listAssets(),
      ])
      setSets(nextSets)
      setChannels(nextChannels)
      setAssets(nextAssets)
      const defaultChannel = nextChannels.find((channel) => channel.role === 'image' && channel.isDefault)
      setPlanInput((value) => ({ ...value, providerChannelId: value.providerChannelId ?? defaultChannel?.id ?? null }))
      const assetIds = [...new Set(nextSets.flatMap((set) => set.items.map((item) => item.assetId).filter((id): id is string => Boolean(id))))]
      const entries = await Promise.all(assetIds.map(async (id) => [id, await api.readAssetPreview(id)] as const))
      setPreviews(Object.fromEntries(entries))
    } catch (error) {
      notify(t(asAppError(error).messageKey), 'error')
    }
  }, [detail.product.id, notify, t])

  useEffect(() => { void load() }, [load])

  const buildPlan = async (confirmTextCost: boolean) => {
    setBusy('plan')
    try {
      const next = await api.prepareProductImagePlan({ ...planInput, confirmTextCost })
      setPlan(next)
      notify(t('m3d.planReady'), 'success')
    } catch (error) {
      const parsed = asAppError(error)
      notify(`${t(parsed.messageKey)}${parsed.detail ? ` ${parsed.detail}` : ''}`, 'error')
    } finally {
      setBusy(null)
      setConfirmation(null)
    }
  }

  const requestPlan = () => {
    if (planInput.promptMode === 'ai_optimized') setConfirmation({ kind: 'text' })
    else void buildPlan(false)
  }

  const executePlan = async () => {
    if (!plan) return
    setBusy('execute')
    try {
      const result = await api.executeProductImagePlan(plan, routePolicy)
      setPlan(null)
      notify(t(result.failedCount > 0 ? 'm3d.partialComplete' : 'm3d.generationComplete'), result.failedCount > 0 ? 'error' : 'success')
      await load()
    } catch (error) {
      const parsed = asAppError(error)
      notify(`${t(parsed.messageKey)}${parsed.detail ? ` ${parsed.detail}` : ''}`, 'error')
      await load()
    } finally {
      setBusy(null)
      setConfirmation(null)
    }
  }

  const retry = async (item: ProductImageItemRecord, policy: ImageRoutePolicy) => {
    setBusy(item.id)
    try {
      await api.retryProductImage(item.id, policy)
      notify(t('m3d.retryComplete'), 'success')
    } catch (error) {
      const parsed = asAppError(error)
      notify(`${t(parsed.messageKey)}${parsed.detail ? ` ${parsed.detail}` : ''}`, 'error')
    } finally {
      setBusy(null)
      setConfirmation(null)
      await load()
    }
  }

  const mutate = async (operation: () => Promise<unknown>, successKey: string) => {
    setBusy('mutation')
    try {
      await operation()
      notify(t(successKey), 'success')
      await load()
    } catch (error) {
      const parsed = asAppError(error)
      notify(`${t(parsed.messageKey)}${parsed.detail ? ` ${parsed.detail}` : ''}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  const attach = async (asset: Asset) => {
    await mutate(
      () => api.attachProductAsset(detail.product.id, asset.id, attachRole),
      'm3d.assetAttached',
    )
    setAttachOpen(false)
  }

  const openManagedPath = async (path: string) => {
    try {
      if (/\.(png|jpe?g|webp|gif|pdf)$/i.test(path)) await openPath(path)
      else await api.openLocalFolder(path)
    } catch (error) {
      notify(t(asAppError(error).messageKey), 'error')
    }
  }

  if (!detail.aiContent) return <p className="history-empty">{t('m3d.imageBriefRequired')}</p>

  return <div className="product-image-workflow">
    <div className="product-image-actions">
      <ActionButton className="button button-primary" type="button" onClick={requestPlan} disabled={Boolean(busy) || !selectedChannel}>
        {busy === 'plan' ? <LoaderCircle className="spin" size={16} /> : <ImagePlus size={16} />}{t('m3d.buildPlan')}
      </ActionButton>
      <ActionButton className="button button-secondary" type="button" onClick={() => setAttachOpen(true)} disabled={Boolean(busy)}>
        <ImagePlus size={16} />{t('m3d.addAsset')}
      </ActionButton>
    </div>

    <div className="product-image-options">
      <label><span>{t('m3d.channel')}</span><select value={planInput.providerChannelId ?? ''} onChange={(event) => { setPlan(null); setRoutePolicy('direct_only'); setPlanInput({ ...planInput, providerChannelId: event.target.value || null }) }}>{imageChannels.map((channel) => <option value={channel.id} key={channel.id}>{channel.displayName} · {channel.defaultModel}</option>)}</select></label>
      <label><span>{t('m3d.coverCount')}</span><input type="number" min={1} max={3} value={planInput.coverCount} onChange={(event) => { setPlan(null); setPlanInput({ ...planInput, coverCount: Number(event.target.value) }) }} /></label>
      <label><span>{t('m3d.detailCount')}</span><input type="number" min={0} max={4} value={planInput.detailCount} onChange={(event) => { setPlan(null); setPlanInput({ ...planInput, detailCount: Number(event.target.value) }) }} /></label>
      <label><span>{t('m3d.promptMode')}</span><select value={planInput.promptMode} onChange={(event) => { setPlan(null); setPlanInput({ ...planInput, promptMode: event.target.value as ProductImagePlanInput['promptMode'] }) }}><option value="template">{t('m3d.templateMode')}</option><option value="ai_optimized">{t('m3d.aiOptimizedMode')}</option></select></label>
      <label><span>{t('m3d.overlayStrategy')}</span><select value={planInput.textOverlayStrategy} onChange={(event) => { setPlan(null); setPlanInput({ ...planInput, textOverlayStrategy: event.target.value as ProductImagePlanInput['textOverlayStrategy'] }) }}><option value="none">{t('m3d.overlayNone')}</option><option value="model_generated">{t('m3d.overlayModel')}</option></select></label>
      <label className="field-wide"><span>{t('m3d.userRequirements')}</span><textarea rows={2} maxLength={2000} value={planInput.userRequirements} onChange={(event) => { setPlan(null); setPlanInput({ ...planInput, userRequirements: event.target.value }) }} /></label>
      <fieldset className="route-selector field-wide"><legend>{t('m3e.route.label')}</legend><label><input type="radio" name="product-route" checked={routePolicy === 'direct_only'} onChange={() => setRoutePolicy('direct_only')} /><span><strong>{t('m3e.route.direct')}</strong><small>{t('m3e.route.directHint')}</small></span></label><label><input type="radio" name="product-route" checked={routePolicy === 'hosted_only'} disabled={!selectedChannel?.capabilities.supportsReferenceImages} onChange={() => setRoutePolicy('hosted_only')} /><span><strong>{t('m3e.route.hosted')}</strong><small>{t('m3e.route.hostedHint')}</small></span></label></fieldset>
      <ReferenceImageManager value={planInput.references} onChange={(references) => { setPlan(null); setPlanInput({ ...planInput, references }) }} max={Math.min(8, selectedChannel?.capabilities.maxReferenceImages || 8)} disabled={Boolean(busy)} />
    </div>
    {!referenceRouteReady ? <p className="image-error">{t('m3e.route.switchRequired')}</p> : null}
    {!selectedChannel ? <p className="image-error">{t('m3d.noImageChannel')}</p> : null}
    <p className="product-image-limit">{t('m3d.planLimit')}</p>

    {plan ? <section className="image-plan-preview">
      <div className="image-plan-summary"><div><strong>{t('m3d.planSummary')}</strong><span>{plan.providerName} · {plan.model}</span></div><span>{t('m3d.requestCount', { count: plan.items.length })}</span></div>
      <ol>{plan.items.map((item) => <li key={item.id}><span className={`image-role role-${item.role}`}>{t(`m3d.roles.${item.role}`)}</span><div><strong>{item.purpose}</strong><p>{item.visualAngle}</p><small>{item.recommendedSize} · {item.quality}</small><details><summary>{t('m3d.viewPrompt')}</summary><p>{item.prompt}</p>{item.avoidElements ? <p><strong>{t('m3d.avoidElements')}:</strong> {item.avoidElements}</p> : null}</details></div></li>)}</ol>
      <ActionButton className="button button-primary" type="button" disabled={Boolean(busy) || !referenceRouteReady} onClick={() => setConfirmation({ kind: 'images' })}><ImagePlus size={16} />{t('m3d.confirmGeneration')}</ActionButton>
    </section> : null}

    {items.length === 0 ? <p className="history-empty">{t('m3d.noImages')}</p> : <div className="product-image-grid">{items.map((item, index) => <ProductImageCard key={item.id} item={item} index={index} preview={item.assetId ? previews[item.assetId] : undefined} isDasein={isDaseinSet(item.imageSetId, sets, channels)} busy={Boolean(busy)} onRetry={(policy) => setConfirmation({ kind: 'retry', item, routePolicy: policy })} onPrimary={() => void mutate(() => api.setPrimaryProductImage(item.id), 'm3d.primarySaved')} onMove={(direction) => void mutate(() => api.moveProductImageItem(item.id, direction), 'm3d.orderSaved')} onOpen={openManagedPath} onUnlink={() => void mutate(() => api.unlinkProductImage(item.id), 'm3d.unlinked')} />)}</div>}

    {confirmation?.kind === 'text' ? <Modal title={t('m3d.textCostTitle')} onClose={() => setConfirmation(null)} footer={<><ActionButton className="button button-secondary" type="button" onClick={() => setConfirmation(null)}>{t('common.cancel')}</ActionButton><ActionButton className="button button-primary" type="button" onClick={() => void buildPlan(true)}>{t('m3d.confirmOptimize')}</ActionButton></>}><p className="confirmation-copy">{t('m3d.textCostNotice')}</p></Modal> : null}
    {confirmation?.kind === 'images' && plan ? <Modal title={t(plan.references.length ? 'm3e.route.referenceConfirmTitle' : 'm3d.costTitle')} onClose={() => setConfirmation(null)} footer={<><ActionButton className="button button-secondary" type="button" onClick={() => setConfirmation(null)}>{t('common.cancel')}</ActionButton><ActionButton className="button button-primary" type="button" onClick={() => void executePlan()}>{t('m3e.route.confirmGenerate')}</ActionButton></>}><GenerationConfirmation plan={plan} routePolicy={routePolicy} /></Modal> : null}
    {confirmation?.kind === 'retry' ? <Modal title={t(confirmation.routePolicy === 'hosted_only' ? 'm3d.hostedRetryTitle' : 'm3d.retryTitle')} onClose={() => setConfirmation(null)} footer={<><ActionButton className="button button-secondary" type="button" onClick={() => setConfirmation(null)}>{t('common.cancel')}</ActionButton><ActionButton className="button button-primary" type="button" onClick={() => void retry(confirmation.item, confirmation.routePolicy)}>{t('m3d.confirmRetry')}</ActionButton></>}><p className="confirmation-copy">{t(confirmation.routePolicy === 'hosted_only' ? 'm3d.hostedRetryNotice' : 'm3d.retryNotice')}</p></Modal> : null}
    {attachOpen ? <Modal title={t('m3d.addAsset')} onClose={() => setAttachOpen(false)}><div className="attach-role"><label><span>{t('m3d.role')}</span><select value={attachRole} onChange={(event) => setAttachRole(event.target.value as ProductImageRole)}><option value="cover">{t('m3d.roles.cover')}</option><option value="detail">{t('m3d.roles.detail')}</option></select></label></div><div className="asset-picker">{imageAssets.length === 0 ? <p>{t('m3d.noManagedAssets')}</p> : imageAssets.map((asset) => <ActionButton type="button" key={asset.id} onClick={() => void attach(asset)}><strong>{asset.originalName}</strong><span>{asset.productSku ? `${asset.productSku} · ` : ''}{asset.finalSize ?? asset.actualSize ?? ''}</span></ActionButton>)}</div></Modal> : null}
  </div>
}

function ProductImageCard({ item, index, preview, isDasein, busy, onRetry, onPrimary, onMove, onOpen, onUnlink }: {
  item: ProductImageItemRecord
  index: number
  preview?: string
  isDasein: boolean
  busy: boolean
  onRetry: (policy: ImageRoutePolicy) => void
  onPrimary: () => void
  onMove: (direction: -1 | 1) => void
  onOpen: (path: string) => Promise<void>
  onUnlink: () => void
}) {
  const { t } = useTranslation()
  return <article className={`product-image-card ${item.isSelected ? '' : 'is-candidate'}`}>
    <div className="product-image-preview">{preview ? <img src={preview} alt={item.purpose} /> : item.status === 'running' ? <LoaderCircle className="spin" size={22} /> : <ImagePlus size={24} />}{item.isPrimaryCover ? <span className="primary-badge"><Star size={12} />{t('m3d.primary')}</span> : null}</div>
    <div className="product-image-card-body">
      <div className="product-image-card-heading"><span className={`image-role role-${item.role}`}>{t(`m3d.roles.${item.role}`)}</span><span className={`status status-${item.status === 'completed' ? 'active' : item.status === 'failed' ? 'archived' : 'draft'}`}>{t(`m3d.status.${item.status}`)}</span></div>
      <strong>{item.purpose}</strong>
      <p>{item.visualAngle}</p>
      {item.status === 'completed' ? <dl><div><dt>{t('m3.image.size')}</dt><dd>{item.requestedSize}</dd></div><div><dt>{t('m3.image.actualSize')}</dt><dd>{item.actualSize ?? '—'}</dd></div><div><dt>{t('m3.image.finalSize')}</dt><dd>{item.finalSize ?? '—'}</dd></div><div><dt>{t('m3.image.postProcess')}</dt><dd>{item.postProcessed ? t('m3d.yes') : t('m3d.no')}</dd></div></dl> : null}
      {item.errorCode ? <p className="image-error">{t(`m3d.errors.${errorKey(item.errorCode)}`, { defaultValue: item.errorMessage ?? item.errorCode })}</p> : null}
      <div className="product-image-card-actions">
        {item.status === 'failed' ? <>
          <ActionButton className="button button-secondary" type="button" disabled={busy} onClick={() => onRetry('direct_only')}><RefreshCw size={14} />{t('m3d.retryImage')}</ActionButton>
          {isDasein && isHostedEligible(item.errorCode) ? <ActionButton className="button button-secondary" type="button" disabled={busy} onClick={() => onRetry('hosted_only')}>{t('m3d.retryHosted')}</ActionButton> : null}
        </> : null}
        {item.status === 'completed' ? <>
          {item.role === 'cover' && !item.isPrimaryCover ? <ActionButton className="button button-secondary" type="button" disabled={busy} onClick={onPrimary}><Star size={14} />{t('m3d.setPrimary')}</ActionButton> : null}
          <ActionButton className="icon-button" type="button" disabled={busy || item.isPrimaryCover || index === 0 || !item.isSelected} onClick={() => onMove(-1)} title={t('m3d.moveUp')}><ArrowUp size={15} /></ActionButton>
          <ActionButton className="icon-button" type="button" disabled={busy || item.isPrimaryCover || !item.isSelected} onClick={() => onMove(1)} title={t('m3d.moveDown')}><ArrowDown size={15} /></ActionButton>
          {item.finalPath ? <ActionButton className="icon-button" type="button" onClick={() => void onOpen(parentDirectory(item.finalPath!))} title={t('common.openFolder')}><FolderOpen size={15} /></ActionButton> : null}
          {item.rawPath ? <ActionButton className="button button-secondary" type="button" onClick={() => void onOpen(item.rawPath!)}>{t('m3d.viewRaw')}</ActionButton> : null}
          {item.finalPath ? <ActionButton className="button button-secondary" type="button" onClick={() => void onOpen(item.finalPath!)}>{t('m3d.viewFinal')}</ActionButton> : null}
          <ActionButton className="icon-button danger" type="button" disabled={busy || item.isPrimaryCover} onClick={onUnlink} title={t('m3d.unlink')}><Unlink size={15} /></ActionButton>
        </> : null}
      </div>
    </div>
  </article>
}

function GenerationConfirmation({ plan, routePolicy }: { plan: ProductImagePlan; routePolicy: ImageRoutePolicy }) {
  const { t } = useTranslation()
  const covers = plan.items.filter((item) => item.role === 'cover').length
  const details = plan.items.filter((item) => item.role === 'detail').length
  return <div className="generation-confirmation"><dl><div><dt>{t('m3d.coverCount')}</dt><dd>{covers}</dd></div><div><dt>{t('m3d.detailCount')}</dt><dd>{details}</dd></div><div><dt>{t('m3d.estimatedRequests')}</dt><dd>{plan.items.length}</dd></div><div><dt>{t('m3e.route.provider')}</dt><dd>{plan.providerName}</dd></div><div><dt>{t('m3e.route.route')}</dt><dd>{t(routePolicy === 'hosted_only' ? 'm3e.route.hosted' : 'm3e.route.direct')}</dd></div><div><dt>{t('m3e.route.model')}</dt><dd>{plan.model}</dd></div><div><dt>{t('m3e.route.referenceCount')}</dt><dd>{plan.references.length}</dd></div><div><dt>{t('m3e.route.outputCount')}</dt><dd>{plan.items.length}</dd></div></dl><p>{t('m3e.route.costWarning')}</p></div>
}

function defaultPlanInput(productId: string): ProductImagePlanInput {
  return { productId, providerChannelId: null, coverCount: 1, detailCount: 2, promptMode: 'template', textOverlayStrategy: 'none', userRequirements: '', confirmTextCost: false, references: [] }
}

function isDaseinSet(setId: string, sets: ProductImageSetRecord[], channels: ProviderChannel[]) {
  const channelId = sets.find((set) => set.id === setId)?.providerChannelId
  const channel = channels.find((item) => item.id === channelId)
  return channel ? isDaseinChannel(channel) : false
}

function isDaseinChannel(channel: ProviderChannel) {
  try { return ['api.daseinai.xyz', 'image.daseinai.xyz'].includes(new URL(channel.baseUrl).hostname.toLowerCase()) }
  catch { return channel.displayName.toLowerCase().startsWith('dasein') }
}

function isHostedEligible(code: string | null) {
  return code === 'UPSTREAM_ACCESS_FORBIDDEN' || code === 'UPSTREAM_UNAVAILABLE'
}

function errorKey(code: string) {
  return code === 'BATCH_ABORTED' ? 'batchAborted' : 'generationFailed'
}

function parentDirectory(path: string) {
  const index = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'))
  return index > 0 ? path.slice(0, index) : path
}

function sortProductImages(items: ProductImageItemRecord[]) {
  return [...items].sort((left, right) => {
    if (left.isPrimaryCover !== right.isPrimaryCover) return left.isPrimaryCover ? -1 : 1
    if (left.isSelected !== right.isSelected) return left.isSelected ? -1 : 1
    return left.sortOrder - right.sortOrder || left.createdAt.localeCompare(right.createdAt)
  })
}
