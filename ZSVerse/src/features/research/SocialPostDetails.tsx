import { ActionButton } from '../../components/GlassControls'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { openUrl } from '@tauri-apps/plugin-opener'
import { Modal } from '../../components/Modal'
import { api, asAppError } from '../../services/ipc'
import type { Asset, ImageStudioSeed, SocialContentDetail, SocialPublishDetail, SocialAssetRole } from '../../types'
import { ResearchDraftEditor } from './ResearchDraftEditor'
import { SocialAssetPicker } from '../publishing/SocialAssetPicker'
import { safeSourceUrl } from './sourceUrl'

export function SocialPostDetails({ id, onClose, onChanged, onGenerateImage, onOpenPublish }: {
  onOpenPublish?: (id: string) => void
  id: string; onClose: () => void; onChanged: () => Promise<void>; onGenerateImage?: (seed: ImageStudioSeed) => void
}) {
  const { t } = useTranslation()
  const [value, setValue] = useState<SocialContentDetail | null>(null)
  const [publication, setPublication] = useState<SocialPublishDetail | null>(null)
  const [dirty, setDirty] = useState(false)
  const [assets, setAssets] = useState<Asset[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    void Promise.all([api.getSocialContentDetail(id), api.listAssets(), api.getSocialPublishPost(id)]).then(([detail, items, publish]) => { if (active) { setValue(detail); setAssets(items); setPublication(publish) } }).catch(reason => { if (active) setError(t(asAppError(reason).messageKey)) })
    return () => { active = false }
  }, [id, t])
  const link = async (assetId: string, role: SocialAssetRole | null) => {
    setBusy(true); setError('')
    try { setPublication(await api.setSocialPublishAsset(id, assetId, role)); setValue(await api.getSocialContentDetail(id)) }
    catch (reason) { setError(t(asAppError(reason).messageKey)) } finally { setBusy(false) }
  }
  const transition = async (action: 'prepare' | 'queue' | 'reopen_draft') => {
    setBusy(true); setError('')
    try { setPublication(await api.transitionSocialPublish(id, action, true)); setValue(await api.getSocialContentDetail(id)); await onChanged(); if (action === 'queue') onOpenPublish?.(id) }
    catch (reason) { setError(t(asAppError(reason).messageKey)) } finally { setBusy(false) }
  }
  return <Modal title={t('c1.socialDetail')} onClose={onClose}>
    {error ? <p role="alert">{error}</p> : null}
    {value ? <>
      <p>{t('c2.statuses.' + (publication?.status ?? value.detail.post.status))} · {value.detail.post.topic} · {t(`c1.sources.${value.detail.post.sourceType}`)}</p>
      {publication ? <div className="inline-actions">
        {publication.status === 'draft' ? <><p>{t('c2.saveBeforeReady')}</p><ActionButton className="button button-primary" disabled={busy || dirty} onClick={() => void transition('prepare')}>{t('c2.prepare')}</ActionButton></> : null}
        {publication.status === 'ready' ? <ActionButton className="button button-primary" disabled={busy} onClick={() => void transition('queue')}>{t('c2.queue')}</ActionButton> : null}
        {['ready', 'queued'].includes(publication.status) ? <ActionButton className="button button-secondary" disabled={busy} onClick={() => void transition('reopen_draft')}>{t('c2.reopenDraft')}</ActionButton> : null}
        {onOpenPublish ? <ActionButton className="button button-secondary" onClick={() => onOpenPublish(id)}>{t('c2.goPublish')}</ActionButton> : null}
        {publication.publishedAt ? <p>{t('c2.publishedAt')}: {publication.publishedAt}</p> : null}
        {publication.publishedUrl && safeSourceUrl(publication.publishedUrl) ? <a href={publication.publishedUrl} onClick={e => { e.preventDefault(); void openUrl(publication.publishedUrl!).catch(reason => setError(t(asAppError(reason).messageKey))) }}>{publication.publishedUrl}</a> : null}
      </div> : null}
      <ResearchDraftEditor onDirtyChange={setDirty} key={`${value.record.id}:${value.record.updatedAt}`} record={value.record} busy={busy || value.detail.post.status !== 'draft'} onSave={async input => {
        setBusy(true); setError('')
        try { const saved = await api.saveSocialContent(id, input.draft); setValue(await api.getSocialContentDetail(id)); await onChanged(); return saved }
        catch (reason) { setError(t(asAppError(reason).messageKey)); return null } finally { setBusy(false) }
      }} onGenerateImage={onGenerateImage ?? (() => {})} onViewProduct={() => {}} onCopy={text => { void navigator.clipboard.writeText(text).catch(reason => setError(t(asAppError(reason).messageKey))) }} />
      <details><summary>{t('researchWorkspace.provenance', { count: value.sources.length })}</summary>{value.sources.map(source => <article key={source.id}><h3>{source.title}</h3><p>{source.sourceDomain} · {source.publishedAt ?? t('researchWorkspace.unknownDate')}</p>{safeSourceUrl(source.canonicalUrl) ? <a href={source.canonicalUrl} onClick={e => { e.preventDefault(); void openUrl(source.canonicalUrl).catch(reason => setError(t(asAppError(reason).messageKey))) }}>{source.canonicalUrl}</a> : <p>{t('researchWorkspace.invalidSource')}</p>}</article>)}</details>
      {publication ? <SocialAssetPicker assets={assets} linked={publication.assets} disabled={busy || ['published', 'archived'].includes(publication.status)} onChange={(assetId, role) => void link(assetId, role)} /> : null}
    </> : <p>{t('common.loading')}</p>}
  </Modal>
}
