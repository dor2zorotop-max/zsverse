import { ActionButton } from '../../components/GlassControls'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AcquisitionContentDraft, ImageBrief, ImageStudioSeed, ResearchContentRecord, SaveResearchContentInput } from '../../types'

export function ResearchDraftEditor({ record, busy, onSave, onGenerateImage, onViewProduct, onCopy, onDirtyChange }: {
  onDirtyChange?: (dirty: boolean) => void
  record: ResearchContentRecord
  busy: boolean
  onSave: (input: SaveResearchContentInput) => Promise<ResearchContentRecord | null>
  onGenerateImage: (seed: ImageStudioSeed) => void
  onViewProduct: (id: string) => void
  onCopy: (text: string) => void
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState(record.draft)
  const [tags, setTags] = useState(draft.tags.join('\n'))
  const [keywords, setKeywords] = useState(draft.keywords.join('\n'))
  const [sku, setSku] = useState('')
  const [price, setPrice] = useState('')
  const [reviewed, setReviewed] = useState(false)
  useEffect(() => { onDirtyChange?.(JSON.stringify(draft) !== JSON.stringify(record.draft) || tags !== record.draft.tags.join('\n') || keywords !== record.draft.keywords.join('\n')) }, [draft, tags, keywords, record.draft, onDirtyChange])
  const cleanDraft = (): AcquisitionContentDraft => ({ ...draft,  tags: tags.split('\n').map(x => x.trim()).filter(Boolean), keywords: keywords.split('\n').map(x => x.trim()).filter(Boolean) })
  const save = (materialize: boolean) => onSave({ id: record.id, draft: cleanDraft(), materialize, sku: sku || null, price: price === '' ? null : Number(price) })
  const openImages = async () => {
    const saved = await save(false)
    if (saved?.draft.imageBrief) onGenerateImage({ sourceProductId: saved.draft.kind === 'xianyu' ? saved.productId ?? saved.sourceProductId : null, sourceGenerationId: null, productTitle: saved.draft.title, imageBrief: saved.draft.imageBrief })
  }
  const setBrief = (key: keyof ImageBrief, value: string | string[]) => {
    if (draft.imageBrief) setDraft({ ...draft, imageBrief: { ...draft.imageBrief, [key]: value } })
  }
  const needsProduct = draft.kind === 'xianyu' && !record.productId
  const textFields = ['purpose', 'recommendedAspectRatio', 'visualDirection', 'mainSubject', 'composition', 'environment', 'lighting'] as const
  const listFields = ['textOverlaySuggestions', 'requiredAssets', 'avoidElements'] as const
  return <article className="content-draft">
    <div className="draft-heading"><strong>{t(`researchWorkspace.kinds.${draft.kind}`)}</strong><span>{record.providerName} · {record.model}</span></div>
    <fieldset disabled={busy} className="research-editor-fields">
      <div className="form-grid">
        {draft.kind === 'xiaohongshu' ? <><label className="field-wide">{t('c1.titles')}<div className="inline-actions">{(draft.titles ?? []).map((title, index) => <ActionButton type="button" className="button button-secondary" key={index} onClick={() => setDraft({ ...draft, title, titles: [title, ...(draft.titles ?? []).filter(x => x !== title)] })}>{title}</ActionButton>)}</div></label><label>{t('c1.hook')}<textarea value={draft.hook ?? ''} maxLength={1000} onChange={e => setDraft({ ...draft, hook: e.target.value })} /></label><label>{t('c1.coverTitle')}<input maxLength={240} value={draft.coverTitle ?? ''} onChange={e => setDraft({ ...draft, coverTitle: e.target.value })} /></label></> : null}
        <label className="field-wide">{t('researchWorkspace.draftTitle')}<input maxLength={240} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
        <label className="field-wide">{t('researchWorkspace.body')}<textarea rows={8} maxLength={20000} value={draft.body} onChange={e => setDraft({ ...draft, body: e.target.value })} /></label>
        <label>{t('researchWorkspace.tags')}<textarea rows={3} value={tags} onChange={e => setTags(e.target.value)} /></label>
        <label>{t('researchWorkspace.keywords')}<textarea rows={3} value={keywords} onChange={e => setKeywords(e.target.value)} /></label>
        <label className="field-wide">{t(draft.kind === 'xianyu' ? 'researchWorkspace.strategy' : 'researchWorkspace.cta')}<textarea rows={2} maxLength={1000} value={draft.cta ?? ''} onChange={e => setDraft({ ...draft, cta: e.target.value || null })} /></label>
        <label className="field-wide">{t('researchWorkspace.cover')}<textarea rows={2} maxLength={2000} value={draft.coverSuggestion ?? ''} onChange={e => setDraft({ ...draft, coverSuggestion: e.target.value || null })} /></label>
      </div>
      {!draft.imageBrief ? <ActionButton className="button button-secondary" type="button" onClick={() => setDraft({ ...draft, imageBrief: { purpose: '', recommendedAspectRatio: '3:4', visualDirection: '', mainSubject: '', composition: '', environment: '', lighting: '', textOverlaySuggestions: [], requiredAssets: [], avoidElements: [] } })}>{t('c1.addBrief')}</ActionButton> : null}
      {draft.imageBrief ? <details><summary>{t('researchWorkspace.imageBrief')}</summary><div className="form-grid research-form">
        {textFields.map(key => <label key={key}>{t(`researchWorkspace.brief.${key}`)}<textarea rows={2} value={draft.imageBrief![key]} onChange={e => setBrief(key, e.target.value)} /></label>)}
        {listFields.map(key => <label key={key}>{t(`researchWorkspace.brief.${key}`)}<textarea rows={2} value={draft.imageBrief![key].join('\n')} onChange={e => setBrief(key, e.target.value.split('\n'))} /></label>)}
      </div></details> : null}
      {needsProduct ? <div className="form-grid research-form"><label>{t('researchWorkspace.sku')}<input value={sku} onChange={e => setSku(e.target.value)} /></label><label>{t('researchWorkspace.price')}<input type="number" min={0} step="0.01" value={price} onChange={e => setPrice(e.target.value)} /></label></div> : null}
      <p className="field-hint">{t('researchWorkspace.provenance', { count: draft.sourceResultIds.length })} · {draft.sourceSessionId}</p>
      {record.socialPostId ? <p>{t('researchWorkspace.socialSaved')}: <code>{record.socialPostId}</code></p> : null}
      {record.productId ? <ActionButton className="button button-secondary" type="button" onClick={() => onViewProduct(record.productId!)}>{t('researchWorkspace.viewProduct')}</ActionButton> : null}
      <label className="checkbox-line"><input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} />{t('researchWorkspace.reviewed')}</label>
      <div className="inline-actions">
        <ActionButton className="button button-secondary" type="button" onClick={() => void save(false)}>{t('researchWorkspace.saveEdits')}</ActionButton>
        {draft.kind !== 'private_circle' ? <ActionButton className="button button-primary" type="button" disabled={!reviewed || (needsProduct && (!sku.trim() || price === '' || Number(price) < 0))} onClick={() => void save(true)}>{t(draft.kind === 'xiaohongshu' ? 'researchWorkspace.saveDraft' : 'researchWorkspace.saveProduct')}</ActionButton> : null}
        <ActionButton className="button button-secondary" type="button" disabled={!reviewed || !draft.imageBrief} onClick={() => void openImages()}>{t('researchWorkspace.openImages')}</ActionButton>
        <ActionButton className="button button-secondary" type="button" disabled={!reviewed} onClick={() => { const value = cleanDraft(); onCopy([value.title, value.body, value.tags.map(x => `#${x.replace(/^#/, '')}`).join(' '), value.keywords.join(', '), value.cta].filter(Boolean).join('\n\n')) }}>{t('researchWorkspace.copy')}</ActionButton>
      </div>
    </fieldset>
    <p className="field-hint">{t('researchWorkspace.manualBoundary')}</p>
  </article>
}
