import { ActionButton } from '../../components/GlassControls'
import { open } from '@tauri-apps/plugin-dialog'
import { openPath } from '@tauri-apps/plugin-opener'
import { ArrowDown, ArrowUp, FolderOpen, ImagePlus, Link, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { DragEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from '../../components/Modal'
import { useToast } from '../../components/ToastContext'
import { api, asAppError } from '../../services/ipc'
import type { Asset, ReferenceImageInput, ReferenceRole } from '../../types'

const roles: ReferenceRole[] = ['subject', 'style', 'clothing', 'scene', 'composition', 'product', 'other']
const supportedMimeTypes = new Set(['image/png', 'image/jpeg', 'image/webp'])

export function ReferenceImageManager({
  value,
  onChange,
  max = 8,
  disabled = false,
}: {
  value: ReferenceImageInput[]
  onChange: (references: ReferenceImageInput[]) => void
  max?: number
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const { notify } = useToast()
  const [assets, setAssets] = useState<Asset[]>([])
  const [previews, setPreviews] = useState<Record<string, string>>({})
  const [assetPickerOpen, setAssetPickerOpen] = useState(false)

  const loadAssets = useCallback(async () => {
    const next = (await api.listAssets()).filter((asset) => asset.assetType === 'image' && supportedMimeTypes.has(asset.mimeType))
    setAssets(next)
  }, [])

  useEffect(() => { void loadAssets().catch((error) => notify(t(asAppError(error).messageKey), 'error')) }, [loadAssets, notify, t])

  const selectedAssets = useMemo(
    () => value.map((reference) => ({ reference, asset: assets.find((asset) => asset.id === reference.assetId) })).filter((entry): entry is { reference: ReferenceImageInput; asset: Asset } => Boolean(entry.asset)),
    [assets, value],
  )

  useEffect(() => {
    const missing = selectedAssets.filter(({ asset }) => !previews[asset.id])
    if (missing.length === 0) return
    let active = true
    void Promise.all(missing.map(async ({ asset }) => [asset.id, await api.readAssetPreview(asset.id)] as const))
      .then((entries) => { if (active) setPreviews((current) => ({ ...current, ...Object.fromEntries(entries) })) })
      .catch((error) => { if (active) notify(t(asAppError(error).messageKey), 'error') })
    return () => { active = false }
  }, [notify, previews, selectedAssets, t])

  const appendAssets = (nextAssets: Asset[]) => {
    const existing = new Set(value.map((reference) => reference.assetId))
    const available = nextAssets.filter((asset) => !existing.has(asset.id)).slice(0, Math.max(0, max - value.length))
    onChange(normalize([...value, ...available.map((asset) => ({ assetId: asset.id, role: 'other' as const, sortOrder: 0, note: '' }))]))
  }

  const importSources = async (paths: string[]) => {
    if (paths.length === 0) return
    const capacity = Math.max(0, max - value.length)
    if (capacity === 0) return
    const imported = await api.importAssets(paths.slice(0, capacity))
    await loadAssets()
    appendAssets(imported.filter((asset) => supportedMimeTypes.has(asset.mimeType)))
  }

  const importFromComputer = async () => {
    try {
      const selected = await open({ multiple: true, directory: false, filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] })
      const paths = Array.isArray(selected) ? selected : selected ? [selected] : []
      await importSources(paths)
    } catch (error) { notify(t(asAppError(error).messageKey), 'error') }
  }

  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    if (disabled) return
    const paths = Array.from(event.dataTransfer.files)
      .filter((file) => supportedMimeTypes.has(file.type) && file.size <= 50 * 1024 * 1024)
      .map((file) => (file as File & { path?: string }).path)
      .filter((path): path is string => Boolean(path))
    if (paths.length === 0) {
      notify(t('m3e.errors.referenceFileInvalid'), 'error')
      return
    }
    try { await importSources(paths) } catch (error) { notify(t(asAppError(error).messageKey), 'error') }
  }

  const update = (index: number, patch: Partial<ReferenceImageInput>) => onChange(normalize(value.map((reference, itemIndex) => itemIndex === index ? { ...reference, ...patch } : reference)))
  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction
    if (target < 0 || target >= value.length) return
    const next = [...value]
    const current = next[index]
    const replacement = next[target]
    if (!current || !replacement) return
    next[index] = replacement
    next[target] = current
    onChange(normalize(next))
  }

  return <section className="reference-manager">
    <div className="reference-heading"><div><strong>{t('m3e.references.title')}</strong><p>{t('m3e.references.hint')}</p></div><span>{value.length} / {max}</span></div>
    <div className="inline-actions reference-dropzone" aria-label={t('m3e.references.dropHint')} onDragOver={(event) => event.preventDefault()} onDrop={(event) => void handleDrop(event)}>
      <span className="reference-drop-hint">{t('m3e.references.dropHint')}</span>
      <ActionButton className="button button-secondary" type="button" disabled={disabled || value.length >= max} onClick={() => void importFromComputer()}><ImagePlus size={16} />{t('m3e.references.addComputer')}</ActionButton>
      <ActionButton className="button button-secondary" type="button" disabled={disabled || value.length >= max} onClick={() => setAssetPickerOpen(true)}><Link size={16} />{t('m3e.references.addAssets')}</ActionButton>
    </div>
    {selectedAssets.length === 0 ? <p className="reference-empty">{t('m3e.references.empty')}</p> : <div className="reference-grid">
      {selectedAssets.map(({ reference, asset }, index) => <article key={asset.id}>
        <div className="reference-thumb">{previews[asset.id] ? <img src={previews[asset.id]} alt={asset.originalName} /> : null}</div>
        <div className="reference-fields"><strong title={asset.originalName}>{asset.originalName}</strong><label><span>{t('m3e.references.role')}</span><select disabled={disabled} value={reference.role} onChange={(event) => update(index, { role: event.target.value as ReferenceRole })}>{roles.map((role) => <option key={role} value={role}>{t(`m3e.references.roles.${role}`)}</option>)}</select></label><label><span>{t('m3e.references.note')}</span><input disabled={disabled} value={reference.note} maxLength={500} placeholder={t('m3e.references.notePlaceholder')} onChange={(event) => update(index, { note: event.target.value })} /></label></div>
        <div className="reference-actions"><ActionButton className="icon-button" type="button" disabled={disabled || index === 0} title={t('m3e.references.moveUp')} onClick={() => move(index, -1)}><ArrowUp size={15} /></ActionButton><ActionButton className="icon-button" type="button" disabled={disabled || index === value.length - 1} title={t('m3e.references.moveDown')} onClick={() => move(index, 1)}><ArrowDown size={15} /></ActionButton><ActionButton className="icon-button" type="button" title={t('m3e.references.openOriginal')} onClick={() => void openPath(asset.localPath).catch(error => notify(t(asAppError(error).messageKey), 'error'))}><FolderOpen size={15} /></ActionButton><ActionButton className="icon-button danger" type="button" disabled={disabled} title={t('m3e.references.remove')} onClick={() => onChange(normalize(value.filter((item) => item.assetId !== asset.id)))}><Trash2 size={15} /></ActionButton></div>
      </article>)}
    </div>}
    {assetPickerOpen ? <Modal title={t('m3e.references.addAssets')} onClose={() => setAssetPickerOpen(false)} footer={<ActionButton className="button button-secondary" type="button" onClick={() => setAssetPickerOpen(false)}><X size={16} />{t('common.close')}</ActionButton>}><div className="reference-asset-picker">{assets.filter((asset) => !value.some((reference) => reference.assetId === asset.id)).map((asset) => <ActionButton type="button" key={asset.id} onClick={() => { appendAssets([asset]); setAssetPickerOpen(false) }}><strong>{asset.originalName}</strong><small>{asset.mimeType}</small></ActionButton>)}</div></Modal> : null}
  </section>
}

function normalize(references: ReferenceImageInput[]) {
  return references.map((reference, index) => ({ ...reference, sortOrder: index }))
}
