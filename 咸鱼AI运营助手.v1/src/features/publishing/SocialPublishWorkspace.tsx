import { ActionButton } from '../../components/GlassControls'
import { SocialMetricModal } from '../performance/SocialMetricModal'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { openUrl } from '@tauri-apps/plugin-opener'
import { Modal } from '../../components/Modal'
import { UserFacingError } from '../../components/UserFacingError'
import { api, asAppError } from '../../services/ipc'
import type { Asset, SocialPublishDetail, SocialPublishStatus } from '../../types'
import { formatDate } from '../../utils/format'
import { safeSourceUrl } from '../research/sourceUrl'
import { SocialAssetPicker } from './SocialAssetPicker'

export function SocialPublishWorkspace({ focusedId, onView }: { focusedId?: string | null; onView?: (id: string) => void }) {
  const { t, i18n } = useTranslation()
  const [metricPost, setMetricPost] = useState<SocialPublishDetail | null>(null)
  const [posts, setPosts] = useState<SocialPublishDetail[]>([])
  const [assets, setAssets] = useState<Asset[]>([])
  const [filter, setFilter] = useState<'all' | SocialPublishStatus>('all')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [error, setError] = useState<unknown>(null)
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState<SocialPublishDetail | null>(null)
  const [reverting, setReverting] = useState<SocialPublishDetail | null>(null)
  const [viewing, setViewing] = useState<SocialPublishDetail | null>(null)
  const [carouselIndex, setCarouselIndex] = useState(0)
  const [carouselPaused, setCarouselPaused] = useState(false)
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({})
  const run = async (action: () => Promise<void>) => {
    if (lock.current) return
    lock.current = true; setBusy(true); setError(null); setNotice('')
    try { await action() } catch (reason) { setError(reason) }
    finally { lock.current = false; setBusy(false) }
  }
  const remember = (post: SocialPublishDetail) => setPosts(values => values.map(value => value.item.id === post.item.id ? post : value))
  useEffect(() => {
    let active = true
    void Promise.all([api.listSocialPublishPosts(), api.listAssets()]).then(([values, allAssets]) => { if (active) { setPosts(values); setAssets(allAssets) } }).catch(reason => { if (active) setError(reason) })
    return () => { active = false }
  }, [t])
  const copy = (text: string) => void run(async () => { await navigator.clipboard.writeText(text); setNotice(t('c2.copied')) })
  const saveAsTemplate = (post: SocialPublishDetail) => void run(async () => { await api.saveContentTemplate({ id: null, title: post.item.title, platform: 'xiaohongshu', body: `${post.body}\n\n${post.hashtags}` }); setNotice('已保存为素材模板') })
  const shown = posts.filter(post => filter === 'all' || post.status === filter).sort((a, b) => Number(b.item.id === focusedId) - Number(a.item.id === focusedId))
  useEffect(() => {
    if (!viewing || carouselPaused || viewing.assets.length < 2) return
    const timer = window.setInterval(() => setCarouselIndex(index => (index + 1) % viewing.assets.length), 1000)
    return () => window.clearInterval(timer)
  }, [carouselPaused, viewing])
  useEffect(() => {
    setCarouselIndex(0)
    setCarouselPaused(false)
    if (!viewing) return
    let active = true
    void Promise.all(viewing.assets.map(async (linked) => {
      try { return [linked.assetId, await api.readAssetPreview(linked.assetId)] as const } catch { return null }
    })).then((entries) => {
      if (!active) return
      const next = Object.fromEntries(entries.filter((entry): entry is readonly [string, string] => Boolean(entry)))
      setPreviewUrls((current) => ({ ...current, ...next }))
    })
    return () => { active = false }
  }, [viewing])
  return <section className="social-publish-workspace">
    <div className="publish-mode-band"><div><h2>{t('c2.manualOnly')}</h2><p>{t('c2.manualHint')}</p></div></div>
    <label className="social-publish-filter">{t('c2.filter')}<select value={filter} onChange={e => setFilter(e.target.value as typeof filter)}>{(['all', 'draft', 'ready', 'queued', 'published', 'archived'] as const).map(status => <option key={status} value={status}>{t('c2.statuses.' + status)}</option>)}</select></label>
    {error ? <UserFacingError error={error} /> : null}{notice ? <p role="status">{notice}</p> : null}
    {!shown.length ? <p className="empty-state">{t('c2.empty')}</p> : null}
    <div className="social-publish-list">{shown.map(post => <article className={`ai-panel social-publish-card ${post.item.id === focusedId ? 'focused' : ''}`} key={post.item.id} aria-label={post.item.title}>
      <div className="section-heading"><div><h3>{post.item.title}</h3><p>{post.item.topic ?? '—'}</p></div><span className="status">{t('c2.statuses.' + post.status)}</span></div>
      <p className="field-hint">{formatDate(post.item.updatedAt, i18n.language)} · {t('c2.imageCount', { count: post.assets.length })} · {t('c1.sources.' + post.item.sourceType)} · {t('researchWorkspace.provenance', { count: post.sources.length })}</p>
      {!post.assets.length ? <p className="field-hint">{t('c2.noImages')}</p> : null}{!post.assets.some(asset => asset.role === 'xhs_cover') ? <p className="field-hint">{t('c2.noCover')}</p> : null}
      {post.exportOutdated ? <p>{t('c2.exportOutdated')}</p> : null}
      {post.publishedAt ? <p>{t('c2.publishedAt')}: {formatDate(post.publishedAt, i18n.language)}{post.publishedUrl && safeSourceUrl(post.publishedUrl) ? <> · <a href={post.publishedUrl} onClick={e => { e.preventDefault(); void run(() => openUrl(post.publishedUrl!)) }}>{post.publishedUrl}</a></> : null}</p> : null}
      <div className="inline-actions">
        {post.status === 'published' ? <ActionButton className="button button-secondary" onClick={() => setMetricPost(post)}>{t('d1.enterMetrics')}</ActionButton> : null}
        <ActionButton className="button button-secondary" onClick={() => onView ? onView(post.item.id) : setViewing(post)}>{t('c2.view')}</ActionButton>
        <ActionButton className="button button-secondary" disabled={busy} onClick={() => copy(post.item.title)}>{t('c2.copyTitle')}</ActionButton>
        <ActionButton className="button button-secondary" disabled={busy} onClick={() => copy(post.body)}>{t('c2.copyBody')}</ActionButton>
        <ActionButton className="button button-secondary" disabled={busy} onClick={() => copy(post.hashtags)}>{t('c2.copyTags')}</ActionButton>
        <ActionButton className="button button-secondary" disabled={busy} onClick={() => saveAsTemplate(post)}>保存为模板</ActionButton>
        <ActionButton className="button button-secondary" disabled={busy || post.status === 'archived'} onClick={() => void run(async () => { const result = await api.exportSocialPublishPackage(post.item.id); try { remember(await api.getSocialPublishPost(post.item.id)) } catch { /* export succeeded; refresh can be retried by reloading the workspace */ } setNotice(t('c2.exported', { path: result.directory })) })}>{t('c2.export')}</ActionButton>
        <ActionButton className="button button-secondary" disabled={busy} onClick={() => void run(async () => { const directory = await api.getSocialExportDirectory(post.item.id); await api.openLocalFolder(directory) })}>{t('c2.openDirectory')}</ActionButton>
        {post.status === 'draft' ? <ActionButton className="button button-primary" disabled={busy} onClick={() => void run(async () => remember(await api.transitionSocialPublish(post.item.id, 'prepare', true)))}>{t('c2.prepare')}</ActionButton> : null}
        {post.status === 'ready' ? <ActionButton className="button button-primary" disabled={busy} onClick={() => void run(async () => remember(await api.transitionSocialPublish(post.item.id, 'queue', true)))}>{t('c2.queue')}</ActionButton> : null}
        {['ready', 'queued', 'published'].includes(post.status) ? <ActionButton className="button button-primary" disabled={busy} onClick={() => setEditing(post)}>{t(post.status === 'published' ? 'c2.correct' : 'c2.markPublished')}</ActionButton> : null}
        {post.status === 'published' ? <ActionButton className="button button-secondary" disabled={busy} onClick={() => setReverting(post)}>{t('c2.revert')}</ActionButton> : null}
      </div>
      <details><summary>{t('c2.sources')}</summary>{post.sources.length ? post.sources.map(source => <div key={source.id}><strong>{source.title}</strong><p>{source.sourceDomain} · {source.publishedAt ?? t('researchWorkspace.unknownDate')}</p>{safeSourceUrl(source.canonicalUrl) ? <a href={source.canonicalUrl} onClick={e => { e.preventDefault(); void run(() => openUrl(source.canonicalUrl)) }}>{source.canonicalUrl}</a> : null}</div>) : <p>{t('c2.noSources')}</p>}</details>
      <SocialAssetPicker assets={assets} linked={post.assets} disabled={busy || ['published', 'archived'].includes(post.status)} onChange={(id, role) => void run(async () => remember(await api.setSocialPublishAsset(post.item.id, id, role)))} />
      <details><summary>{t('c2.history')}</summary>{post.events.map(event => <p key={event.id}>{t('c2.events.' + event.eventType)} · {formatDate(event.eventAt, i18n.language)}{event.publishedUrl ? <> · {event.publishedUrl}</> : null}{typeof event.metadata?.publishedAt === 'string' ? <> · {t('c2.publishedAt')}: {formatDate(event.metadata.publishedAt, i18n.language)}</> : null}</p>)}</details>
    </article>)}</div>
    {metricPost ? <SocialMetricModal id={metricPost.item.id} title={metricPost.item.title} onClose={() => setMetricPost(null)} /> : null}
    {editing ? <PublicationDialog post={editing} busy={busy} error={error ? t(asAppError(error).messageKey) : ''} onClose={() => { if (!busy) setEditing(null) }} onConfirm={(publishedAt, publishedUrl) => void run(async () => { remember(await api.recordSocialPublication({ id: editing.item.id, publishedAt, publishedUrl, confirmed: true })); setEditing(null) })} /> : null}
    {reverting ? <Modal title={t('c2.revert')} onClose={() => { if (!busy) setReverting(null) }} footer={<ActionButton className="button button-primary" disabled={busy} onClick={() => void run(async () => { remember(await api.transitionSocialPublish(reverting.item.id, 'revert_publication', true)); setReverting(null) })}>{t('c2.confirmRevert')}</ActionButton>}><p>{t('c2.revertHint')}</p></Modal> : null}
    {viewing ? <Modal title={viewing.item.title} onClose={() => setViewing(null)}><div onMouseEnter={() => setCarouselPaused(true)} onMouseLeave={() => setCarouselPaused(false)}><p className="social-copy-preview">{viewing.body}</p><p>{viewing.hashtags}</p>{viewing.assets.length ? <div className="social-carousel"><img src={previewUrls[viewing.assets[carouselIndex % viewing.assets.length]?.assetId ?? ''] ?? assets.find(asset => asset.id === viewing.assets[carouselIndex % viewing.assets.length]?.assetId)?.localPath} alt="预览素材" /><div className="inline-actions"><ActionButton className="button button-secondary" type="button" onClick={() => setCarouselIndex(index => (index - 1 + viewing.assets.length) % viewing.assets.length)}>上一张</ActionButton><ActionButton className="button button-secondary" type="button" onClick={() => setCarouselPaused(value => !value)}>{carouselPaused ? '继续' : '暂停'}</ActionButton><ActionButton className="button button-secondary" type="button" onClick={() => setCarouselIndex(index => (index + 1) % viewing.assets.length)}>下一张</ActionButton></div><div className="carousel-dots">{viewing.assets.map((asset, index) => <ActionButton key={asset.assetId} className={index === carouselIndex ? 'active' : ''} type="button" aria-label={`第 ${index + 1} 张`} onClick={() => setCarouselIndex(index)} />)}</div></div> : null}</div></Modal> : null}
  </section>
}

function PublicationDialog({ post, busy, error, onClose, onConfirm }: { post: SocialPublishDetail; busy: boolean; error: string; onClose: () => void; onConfirm: (date: string, url: string | null) => void }) {
  const { t } = useTranslation()
  const date = new Date(post.publishedAt ?? Date.now())
  const [time, setTime] = useState(new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16))
  const [url, setUrl] = useState(post.publishedUrl ?? '')
  const [confirmed, setConfirmed] = useState(false)
  return <Modal title={t(post.status === 'published' ? 'c2.correct' : 'c2.markPublished')} onClose={onClose}>
    <form className="form-grid" onSubmit={e => { e.preventDefault(); if (confirmed && !Number.isNaN(new Date(time).getTime())) onConfirm(new Date(time).toISOString(), url.trim() || null) }}>
      {error ? <p className="field-wide" role="alert">{error}</p> : null}
      <label>{t('c2.publishedAt')}<input required type="datetime-local" value={time} onChange={e => setTime(e.target.value)} /></label>
      <label>{t('c2.publishedUrl')}<input type="url" maxLength={2000} value={url} onChange={e => setUrl(e.target.value)} /></label>
      <label className="checkbox-line field-wide"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{t(post.status === 'published' ? 'c2.confirmCorrection' : 'c2.alreadyPublished')}</label>
      <ActionButton className="button button-primary" disabled={busy || !confirmed || !time}>{t('common.confirm')}</ActionButton>
    </form>
  </Modal>
}
