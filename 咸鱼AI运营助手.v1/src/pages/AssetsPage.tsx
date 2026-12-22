import { ActionButton } from '../components/GlassControls'
import { openPath } from '@tauri-apps/plugin-opener'
import { open } from '@tauri-apps/plugin-dialog'
import { FileImage, FileText, FolderOpen, Image, Import, Library } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/PageHeader'
import { useToast } from '../components/ToastContext'
import { api, asAppError } from '../services/ipc'
import type { Asset } from '../types'
import { formatBytes, formatDate } from '../utils/format'

export function AssetsPage() {
  const { t, i18n } = useTranslation()
  const { notify } = useToast()
  const [assets, setAssets] = useState<Asset[]>([])
  const [importing, setImporting] = useState(false)

  const load = useCallback(async () => {
    try {
      const nextAssets = await api.listAssets()
      setAssets(nextAssets)
    } catch (error) {
      notify(t(asAppError(error).messageKey), 'error')
    }
  }, [notify, t])

  useEffect(() => { void load() }, [load])

  const importFiles = async () => {
    const selected = await open({
      multiple: true,
      directory: false,
      filters: [{ name: 'Assets', extensions: ['png', 'jpg', 'jpeg', 'webp', 'pdf'] }],
    })
    if (!selected) return
    const sources = Array.isArray(selected) ? selected : [selected]
    setImporting(true)
    try {
      const imported = await api.importAssets(sources)
      notify(t('assets.imported', { count: imported.length }), 'success')
      await load()
    } catch (error) {
      notify(t(asAppError(error).messageKey), 'error')
    } finally {
      setImporting(false)
    }
  }

  const openManagedPath = async (path: string) => {
    try {
      if (/\.(png|jpe?g|webp|gif|pdf)$/i.test(path)) await openPath(path)
      else await api.openLocalFolder(path)
    } catch (error) {
      const parsed = asAppError(error)
      notify(t(parsed.messageKey || 'errors.fileOperationFailed'), 'error')
    }
  }

  return (
    <div className="page">
      <PageHeader title={t('assets.title')} subtitle={t('assets.subtitle')} actions={<ActionButton className="button button-primary" type="button" disabled={importing} onClick={() => void importFiles()}><Import size={16} /> {t('assets.import')}</ActionButton>} />
      {assets.length === 0 ? <EmptyState icon={Library} title={t('assets.emptyTitle')} body={t('assets.emptyBody')} action={<ActionButton className="button button-primary" type="button" onClick={() => void importFiles()}><Import size={16} /> {t('assets.import')}</ActionButton>} /> : (
        <section className="asset-grid">
          {assets.map((asset) => <AssetCard key={asset.id} asset={asset} language={i18n.language} onOpen={openManagedPath} />)}
        </section>
      )}
    </div>
  )
}

function AssetCard({ asset, language, onOpen }: { asset: Asset; language: string; onOpen: (path: string) => Promise<void> }) {
  const { t } = useTranslation()
  const preview = useLazyAssetPreview(asset)
  const Icon = asset.assetType === 'image' ? Image : FileText
  const folderPath = parentDirectory(asset.finalPath ?? asset.localPath)
  const product = [asset.productSku, asset.productTitle].filter(Boolean).join(' · ')

  return <article className="asset-card">
    <div className="asset-preview" ref={preview.ref}>
      {preview.value ? <img src={preview.value} alt={asset.originalName} /> : <><Icon size={28} /><small>{preview.unavailable ? t('m3d.assets.previewUnavailable') : t(`assets.${asset.assetType}`)}</small></>}
    </div>
    <div className="asset-card-body">
      <div className="asset-card-heading">
        <h2 title={asset.originalName}>{asset.originalName}</h2>
        <span>{t(asset.origin === 'ai_generated' ? 'm3d.assets.aiGenerated' : 'm3d.assets.imported')}</span>
      </div>
      <dl className="asset-metadata">
        {asset.provider ? <div><dt>{t('m3d.assets.provider')}</dt><dd>{asset.provider}</dd></div> : null}
        {asset.model ? <div><dt>{t('m3d.assets.model')}</dt><dd>{asset.model}</dd></div> : null}
        {product ? <div><dt>{t('m3d.assets.product')}</dt><dd>{product}</dd></div> : null}
        {asset.productImageRole ? <div><dt>{t('m3d.assets.role')}</dt><dd>{t(`m3d.roles.${asset.productImageRole}`)}</dd></div> : null}
        {asset.actualSize ? <div><dt>{t('m3d.assets.actualSize')}</dt><dd>{asset.actualSize}</dd></div> : null}
        {asset.finalSize ? <div><dt>{t('m3d.assets.finalSize')}</dt><dd>{asset.finalSize}</dd></div> : null}
        {asset.postProcessed ? <div><dt>{t('m3d.assets.postProcessed')}</dt><dd>{t('m3d.yes')}</dd></div> : null}
      </dl>
      <p>{formatBytes(asset.sizeBytes)} · {formatDate(asset.createdAt, language)}</p>
      <div className="asset-actions">
        <ActionButton className="icon-button" type="button" onClick={() => void onOpen(folderPath)} title={t('common.openFolder')} aria-label={t('common.openFolder')}><FolderOpen size={15} /></ActionButton>
        {asset.rawPath ? <ActionButton className="button button-secondary" type="button" onClick={() => void onOpen(asset.rawPath!)}><FileImage size={14} />{t('m3d.assets.viewRaw')}</ActionButton> : null}
        {asset.finalPath ? <ActionButton className="button button-secondary" type="button" onClick={() => void onOpen(asset.finalPath!)}><FileImage size={14} />{t('m3d.assets.viewFinal')}</ActionButton> : null}
      </div>
    </div>
  </article>
}

function useLazyAssetPreview(asset: Asset) {
  const container = useRef<HTMLDivElement>(null)
  const [preview, setPreview] = useState<string>()
  const [unavailable, setUnavailable] = useState(false)

  useEffect(() => {
    if (asset.assetType !== 'image') return
    let active = true
    let loaded = false
    const load = () => {
      if (loaded) return
      loaded = true
      void api.readAssetPreview(asset.id)
        .then((value) => { if (active) setPreview(value) })
        .catch(() => { if (active) setUnavailable(true) })
    }
    const observer = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer?.disconnect()
        load()
      }
    }, { rootMargin: '240px' })
    if (observer && container.current) observer.observe(container.current)
    else load()
    return () => { active = false; observer?.disconnect() }
  }, [asset.assetType, asset.id])

  return { value: preview, unavailable, ref: container }
}

function parentDirectory(path: string) {
  const index = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'))
  return index > 0 ? path.slice(0, index) : path
}
