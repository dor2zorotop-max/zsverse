import { ActionButton } from '../../components/GlassControls'
import { AlertTriangle, CheckCircle2, ExternalLink, RefreshCw, Save } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  GenerationDetail,
  ProductContentPackage,
  RiskLevel,
  ServiceType,
} from '../../types'
import { formatDate } from '../../utils/format'

interface GenerationPreviewProps {
  detail: GenerationDetail | null
  draft: ProductContentPackage | null
  errorMessage: string | null
  running: boolean
  saving: boolean
  savedProductId: string | null
  selectedTitleIndex: number
  onChange: (draft: ProductContentPackage) => void
  onRegenerate: () => void
  onSave: () => void
  onSelectTitle: (index: number) => void
  onViewProduct: (productId: string) => void
}

export function GenerationPreview({
  detail,
  draft,
  errorMessage,
  running,
  saving,
  savedProductId,
  selectedTitleIndex,
  onChange,
  onRegenerate,
  onSave,
  onSelectTitle,
  onViewProduct,
}: GenerationPreviewProps) {
  const { t, i18n } = useTranslation()

  if (!detail || !draft) {
    return (
      <section className="ai-panel ai-preview-panel ai-preview-empty" aria-live="polite">
        {errorMessage ? <AlertTriangle className="preview-error-icon" size={28} aria-hidden="true" /> : <span className="startup-mark" aria-hidden="true" hidden={!running} />}
        <h2>{errorMessage ? t('m2.ai.errorTitle') : running ? t('m2.ai.generating') : t('m2.ai.previewEmptyTitle')}</h2>
        <p>{errorMessage ?? (running ? t('m2.ai.loadingHint') : t('m2.ai.previewEmptyBody'))}</p>
        {errorMessage ? <ActionButton className="button button-secondary" type="button" disabled={running} onClick={onRegenerate}><RefreshCw size={16} /> {t('m2.ai.retry')}</ActionButton> : null}
      </section>
    )
  }

  const update = (next: Partial<ProductContentPackage>) => onChange({ ...draft, ...next })
  const totalTokens = detail.usage.totalTokens

  return (
    <section className="ai-panel ai-preview-panel" aria-labelledby="generation-preview-title">
      <div className="ai-panel-heading sticky-heading">
        <div>
          <h2 id="generation-preview-title">{t('m2.ai.previewTitle')}</h2>
          <p>{detail.model} · {detail.promptVersion}</p>
        </div>
        {savedProductId ? <span className="status status-active">{t('m2.ai.saved')}</span> : null}
      </div>

      <div className="preview-scroll">
        <PreviewSection title={t('m2.ai.concept')}>
          <div className="preview-grid">
            <Field label={t('m2.ai.conceptName')} value={draft.concept.name} onChange={(value) => update({ concept: { ...draft.concept, name: value } })} />
            <Field label={t('m2.ai.category')} value={draft.concept.category} onChange={(value) => update({ concept: { ...draft.concept, category: value } })} />
            <label>
              <span>{t('m2.ai.serviceType')}</span>
              <select value={draft.concept.serviceType} onChange={(event) => update({ concept: { ...draft.concept, serviceType: event.target.value as ServiceType } })}>
                <option value="store_poster">{t('m2.ai.storePoster')}</option>
                <option value="pdf_image_editing">{t('m2.ai.pdfEditing')}</option>
                <option value="ai_portrait">{t('m2.ai.aiPortrait')}</option>
                <option value="custom">{t('m2.ai.custom')}</option>
              </select>
            </label>
            <Field label={t('m2.ai.targetCustomer')} value={draft.concept.targetCustomer} onChange={(value) => update({ concept: { ...draft.concept, targetCustomer: value } })} />
            <Field wide multiline label={t('m2.ai.positioning')} value={draft.concept.positioning} onChange={(value) => update({ concept: { ...draft.concept, positioning: value } })} />
          </div>
        </PreviewSection>

        <PreviewSection title={t('m2.ai.titleVariants')}>
          <div className="title-variants">
            {draft.titles.map((title, index) => (
              <article className={selectedTitleIndex === index ? 'selected' : ''} key={`${detail.id}-${index}`}>
                <label className="title-choice">
                  <input type="radio" name="primary-title" checked={selectedTitleIndex === index} onChange={() => onSelectTitle(index)} />
                  <strong>{String.fromCharCode(65 + index)}</strong>
                  <span>{t('m2.ai.setPrimary')}</span>
                </label>
                <textarea
                  aria-label={`${t('m2.ai.titleVariants')} ${String.fromCharCode(65 + index)}`}
                  rows={2}
                  value={title.text}
                  onChange={(event) => {
                    const titles = [...draft.titles]
                    titles[index] = { ...title, text: event.target.value }
                    update({ titles })
                  }}
                />
                <small>{t('m2.ai.characters', { count: title.text.length })}</small>
                <Field label={t('m2.ai.angle')} value={title.angle} onChange={(value) => {
                  const titles = [...draft.titles]
                  titles[index] = { ...title, angle: value }
                  update({ titles })
                }} />
                <ListField label={t('m2.ai.primaryKeywords')} values={title.primaryKeywords} onChange={(values) => {
                  const titles = [...draft.titles]
                  titles[index] = { ...title, primaryKeywords: values }
                  update({ titles })
                }} />
              </article>
            ))}
          </div>
        </PreviewSection>

        <PreviewSection title={t('m2.ai.keywords')}>
          <div className="preview-grid">
            <ListField label={t('m2.ai.coreKeywords')} values={draft.keywords.core} onChange={(core) => update({ keywords: { ...draft.keywords, core } })} />
            <ListField label={t('m2.ai.longTailKeywords')} values={draft.keywords.longTail} onChange={(longTail) => update({ keywords: { ...draft.keywords, longTail } })} />
            <ListField wide label={t('m2.ai.sceneKeywords')} values={draft.keywords.scene} onChange={(scene) => update({ keywords: { ...draft.keywords, scene } })} />
          </div>
        </PreviewSection>

        <PreviewSection title={t('m2.ai.description')}>
          <div className="preview-grid">
            <Field wide multiline label={t('m2.ai.summary')} value={draft.description.summary} onChange={(summary) => update({ description: { ...draft.description, summary } })} />
            <ListField label={t('m2.ai.serviceScope')} values={draft.description.serviceScope} onChange={(serviceScope) => update({ description: { ...draft.description, serviceScope } })} />
            <ListField label={t('m2.ai.deliverables')} values={draft.description.deliverables} onChange={(deliverables) => update({ description: { ...draft.description, deliverables } })} />
            <ListField label={t('m2.ai.workflow')} values={draft.description.workflow} onChange={(workflow) => update({ description: { ...draft.description, workflow } })} />
            <ListField label={t('m2.ai.buyerNotes')} values={draft.description.buyerNotes} onChange={(buyerNotes) => update({ description: { ...draft.description, buyerNotes } })} />
            <Field wide multiline label={t('m2.ai.revisionNotes')} value={draft.description.revisionNotes} onChange={(revisionNotes) => update({ description: { ...draft.description, revisionNotes } })} />
            <Field wide multiline rows={9} label={t('m2.ai.body')} value={draft.description.body} onChange={(body) => update({ description: { ...draft.description, body } })} />
          </div>
        </PreviewSection>

        <PreviewSection title={t('m2.ai.pricing')}>
          <div className="preview-grid pricing-grid">
            <NumberField label={t('m2.ai.entryPrice')} value={draft.pricing.suggestedEntryPrice} onChange={(suggestedEntryPrice) => update({ pricing: { ...draft.pricing, suggestedEntryPrice } })} />
            <NumberField label={t('m2.ai.suggestedMin')} value={draft.pricing.suggestedMin} onChange={(suggestedMin) => update({ pricing: { ...draft.pricing, suggestedMin } })} />
            <NumberField label={t('m2.ai.suggestedMax')} value={draft.pricing.suggestedMax} onChange={(suggestedMax) => update({ pricing: { ...draft.pricing, suggestedMax } })} />
            <Field wide multiline label={t('m2.ai.pricingNote')} value={draft.pricing.note} onChange={(note) => update({ pricing: { ...draft.pricing, note } })} />
          </div>
        </PreviewSection>

        <PreviewSection title={t('m2.ai.imageBrief')}>
          <div className="preview-grid">
            <Field label={t('m2.ai.purpose')} value={draft.imageBrief.purpose} onChange={(purpose) => update({ imageBrief: { ...draft.imageBrief, purpose } })} />
            <Field label={t('m2.ai.aspectRatio')} value={draft.imageBrief.recommendedAspectRatio} onChange={(recommendedAspectRatio) => update({ imageBrief: { ...draft.imageBrief, recommendedAspectRatio } })} />
            <Field wide multiline label={t('m2.ai.visualDirection')} value={draft.imageBrief.visualDirection} onChange={(visualDirection) => update({ imageBrief: { ...draft.imageBrief, visualDirection } })} />
            <Field wide multiline label={t('m2.ai.mainSubject')} value={draft.imageBrief.mainSubject} onChange={(mainSubject) => update({ imageBrief: { ...draft.imageBrief, mainSubject } })} />
            <Field multiline label={t('m2.ai.composition')} value={draft.imageBrief.composition} onChange={(composition) => update({ imageBrief: { ...draft.imageBrief, composition } })} />
            <Field multiline label={t('m2.ai.environment')} value={draft.imageBrief.environment} onChange={(environment) => update({ imageBrief: { ...draft.imageBrief, environment } })} />
            <Field wide multiline label={t('m2.ai.lighting')} value={draft.imageBrief.lighting} onChange={(lighting) => update({ imageBrief: { ...draft.imageBrief, lighting } })} />
            <ListField label={t('m2.ai.textOverlays')} values={draft.imageBrief.textOverlaySuggestions} onChange={(textOverlaySuggestions) => update({ imageBrief: { ...draft.imageBrief, textOverlaySuggestions } })} />
            <ListField label={t('m2.ai.requiredAssets')} values={draft.imageBrief.requiredAssets} onChange={(requiredAssets) => update({ imageBrief: { ...draft.imageBrief, requiredAssets } })} />
            <ListField wide label={t('m2.ai.avoidElements')} values={draft.imageBrief.avoidElements} onChange={(avoidElements) => update({ imageBrief: { ...draft.imageBrief, avoidElements } })} />
          </div>
        </PreviewSection>

        <PreviewSection title={t('m2.ai.compliance')}>
          <div className={`compliance-band ${draft.compliance.needsReview ? 'needs-review' : ''}`}>
            {draft.compliance.needsReview ? <AlertTriangle size={19} /> : <CheckCircle2 size={19} />}
            <div>
              <label className="checkbox-line">
                <input type="checkbox" checked={draft.compliance.needsReview} onChange={(event) => update({ compliance: { ...draft.compliance, needsReview: event.target.checked } })} />
                <strong>{t('m2.ai.needsReview')}</strong>
              </label>
              {!draft.compliance.needsReview && draft.compliance.notes.length === 0 ? <p>{t('m2.ai.complianceSafe')}</p> : null}
            </div>
            <label>
              <span>{t('m2.ai.riskLevel')}</span>
              <select value={draft.compliance.riskLevel} onChange={(event) => update({ compliance: { ...draft.compliance, riskLevel: event.target.value as RiskLevel } })}>
                <option value="low">{t('m2.ai.riskLow')}</option>
                <option value="medium">{t('m2.ai.riskMedium')}</option>
                <option value="high">{t('m2.ai.riskHigh')}</option>
              </select>
            </label>
          </div>
          <ListField wide label={t('m2.ai.compliance')} values={draft.compliance.notes} onChange={(notes) => update({ compliance: { ...draft.compliance, notes } })} />
        </PreviewSection>

        <PreviewSection title={t('m2.ai.generationInfo')}>
          <dl className="generation-meta">
            <div><dt>{t('m2.ai.model')}</dt><dd>{detail.model}</dd></div>
            <div><dt>{t('m2.ai.generatedAt')}</dt><dd>{formatDate(detail.createdAt, i18n.language)}</dd></div>
            <div><dt>{t('m2.ai.promptVersion')}</dt><dd>{detail.promptVersion}</dd></div>
            <div><dt>{t('m2.ai.requestId')}</dt><dd>{detail.openaiRequestId ?? '—'}</dd></div>
          </dl>
          <p className="token-note">{totalTokens === null ? t('m2.ai.tokenUnavailable') : t('m2.ai.tokenUsage', { count: totalTokens })} · {t('m2.ai.costActual')}</p>
        </PreviewSection>
      </div>

      <div className="preview-actions">
        <ActionButton className="button button-secondary" type="button" disabled={running || saving} onClick={onRegenerate}>
          <RefreshCw size={16} /> {t('m2.ai.regenerate')}
        </ActionButton>
        {savedProductId ? (
          <ActionButton className="button button-primary" type="button" onClick={() => onViewProduct(savedProductId)}>
            <ExternalLink size={16} /> {t('m2.ai.viewProduct')}
          </ActionButton>
        ) : (
          <ActionButton className="button button-primary" type="button" disabled={saving || running} onClick={onSave}>
            <Save size={16} /> {saving ? t('common.saving') : detail.mode === 'optimize' ? t('m2.ai.applyExisting') : t('m2.ai.saveDraft')}
          </ActionButton>
        )}
      </div>
    </section>
  )
}

function PreviewSection({ title, children }: { title: string; children: ReactNode }) {
  return <section className="preview-section"><h3>{title}</h3>{children}</section>
}

interface FieldProps {
  label: string
  value: string
  onChange: (value: string) => void
  multiline?: boolean
  rows?: number
  wide?: boolean
}

function Field({ label, value, onChange, multiline = false, rows = 3, wide = false }: FieldProps) {
  return (
    <label className={wide ? 'field-wide' : ''}>
      <span>{label}</span>
      {multiline ? <textarea rows={rows} value={value} onChange={(event) => onChange(event.target.value)} /> : <input value={value} onChange={(event) => onChange(event.target.value)} />}
    </label>
  )
}

function ListField({ label, values, onChange, wide = false }: { label: string; values: string[]; onChange: (values: string[]) => void; wide?: boolean }) {
  return (
    <label className={wide ? 'field-wide' : ''}>
      <span>{label}</span>
      <textarea rows={Math.max(3, Math.min(values.length + 1, 6))} value={values.join('\n')} onChange={(event) => onChange(event.target.value.split(/\r?\n/).map((value) => value.trim()).filter(Boolean))} />
    </label>
  )
}

function NumberField({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return <label><span>{label}</span><input type="number" min="0" step="0.01" value={value} onChange={(event) => onChange(Number(event.target.value))} /></label>
}
