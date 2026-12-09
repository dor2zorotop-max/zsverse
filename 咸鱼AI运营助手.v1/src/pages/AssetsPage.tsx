import { openPath } from '@tauri-apps/plugin-opener'
import { open } from '@tauri-apps/plugin-dialog'
import { FileImage, FileText, FolderOpen, Image, Import, Library } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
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
  const [previews, setPreviews] = useState<Record<string, string>>({})
  const [previewUnavailable, setPreviewUnavailable] = useState<Set<string>>(new Set())
  const [importing, setImporting] = useState(false)

  const load = useCallback(async () => {
    try {
      const nextAssets = await api.listAssets()
      setAssets(nextAssets)
      const imageAssets = nextAssets.filter((asset) => asset.assetType === 'image')
      const results = await Promise.allSettled(
        imageAssets.map(async (asset) => [asset.id, await api.readAssetPreview(asset.id)] as const),
      )
      const nextPreviews: Record<string, string> = {}
      const unavailable = new Set<string>()
      results.forEach((result, index) => {
        const assetId = imageAssets[index]?.id
        if (!assetId) return
        if (result.status === 'fulfilled') nextPreviews[result.value[0]] = result.value[1]
        else unavailable.add(assetId)
      })
      setPreviews(nextPreviews)
      setPreviewUnavailable(unavailable)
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
      <PageHeader title={t('assets.title')} subtitle={t('assets.subtitle')} actions={<button className="button button-primary" type="button" disabled={importing} onClick={() => void importFiles()}><Import size={16} /> {t('assets.import')}</button>} />
      {assets.length === 0 ? <EmptyState icon={Library} title={t('assets.emptyTitle')} body={t('assets.emptyBody')} action={<button className="button button-primary" type="button" onClick={() => void importFiles()}><Import size={16} /> {t('assets.import')}</button>} /> : (
        <section className="asset-grid">
          {assets.map((asset) => <AssetCard key={asset.id} asset={asset} preview={previews[asset.id]} previewUnavailable={previewUnavailable.has(asset.id)} language={i18n.language} onOpen={openManagedPath} />)}
        </section>
      )}
    </div>
  )
}

function AssetCard({ asset, preview, previewUnavailable, language, onOpen }: { asset: Asset; preview?: string; previewUnavailable: boolean; language: string; onOpen: (path: string) => Promise<void> }) {
  const { t } = useTranslation()
  const Icon = asset.assetType === 'image' ? Image : FileText
  const folderPath = parentDirectory(asset.finalPath ?? asset.localPath)
  const product = [asset.productSku, asset.productTitle].filter(Boolean).join(' · ')

  return <article className="asset-card">
    <div className="asset-preview">
      {preview ? <img src={preview} alt={asset.originalName} /> : <><Icon size={28} /><small>{previewUnavailable ? t('m3d.assets.previewUnavailable') : t(`assets.${asset.assetType}`)}</small></>}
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
        <button className="icon-button" type="button" onClick={() => void onOpen(folderPath)} title={t('common.openFolder')} aria-label={t('common.openFolder')}><FolderOpen size={15} /></button>
        {asset.rawPath ? <button className="button button-secondary" type="button" onClick={() => void onOpen(asset.rawPath!)}><FileImage size={14} />{t('m3d.assets.viewRaw')}</button> : null}
        {asset.finalPath ? <button className="button button-secondary" type="button" onClick={() => void onOpen(asset.finalPath!)}><FileImage size={14} />{t('m3d.assets.viewFinal')}</button> : null}
      </div>
    </div>
  </article>
}

function parentDirectory(path: string) {
  const index = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'))
  return index > 0 ? path.slice(0, index) : path
}
