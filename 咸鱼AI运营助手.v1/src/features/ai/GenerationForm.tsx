import { ActionButton } from '../../components/GlassControls'
import { KeyRound, LoaderCircle, Sparkles } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type {
  CredentialStatus,
  ModelSettings,
  Product,
  ProductGenerationInput,
  ServiceType,
} from '../../types'

interface GenerationFormProps {
  credential: CredentialStatus
  input: ProductGenerationInput
  models: ModelSettings
  products: Product[]
  running: boolean
  onChange: (input: ProductGenerationInput) => void
  onConfigure: () => void
  onGenerate: () => void
}

export function GenerationForm({
  credential,
  input,
  models,
  products,
  running,
  onChange,
  onConfigure,
  onGenerate,
}: GenerationFormProps) {
  const { t } = useTranslation()
  const model = input.modelMode === 'standard' ? models.operationsModel : models.advancedModel
  const sourceMissing = input.mode === 'optimize' && !input.sourceProductId
  const disabled = running || !credential.configured || input.brief.trim().length < 5 || sourceMissing

  const set = <K extends keyof ProductGenerationInput>(key: K, value: ProductGenerationInput[K]) => {
    onChange({ ...input, [key]: value })
  }

  return (
    <section className="ai-panel ai-form-panel" aria-labelledby="generation-form-title">
      <div className="ai-panel-heading">
        <div>
          <h2 id="generation-form-title">{t('m2.ai.formTitle')}</h2>
          <p>{t('m2.ai.modelUsing', { model })}</p>
        </div>
      </div>

      <div className="segmented-control" aria-label={t('m2.ai.formTitle')}>
        <ActionButton
          type="button"
          className={input.mode === 'create' ? 'active' : ''}
          aria-pressed={input.mode === 'create'}
          onClick={() => onChange({ ...input, mode: 'create', sourceProductId: null })}
        >
          {t('m2.ai.modeCreate')}
        </ActionButton>
        <ActionButton
          type="button"
          className={input.mode === 'optimize' ? 'active' : ''}
          aria-pressed={input.mode === 'optimize'}
          onClick={() => set('mode', 'optimize')}
        >
          {t('m2.ai.modeOptimize')}
        </ActionButton>
      </div>

      {!credential.configured ? (
        <div className="ai-config-state" role="status">
          <KeyRound size={18} aria-hidden="true" />
          <div>
            <strong>{t('m2.ai.keyTitle')}</strong>
            <p>{t('m2.ai.keyBody')}</p>
          </div>
          <ActionButton className="button button-secondary" type="button" onClick={onConfigure}>
            {t('m2.ai.openSettings')}
          </ActionButton>
        </div>
      ) : null}

      <div className="ai-form-grid">
        {input.mode === 'optimize' ? (
          <label className="field-wide">
            <span>{t('m2.ai.sourceProduct')} *</span>
            <select
              value={input.sourceProductId ?? ''}
              onChange={(event) => set('sourceProductId', event.target.value || null)}
            >
              <option value="">{t('m2.ai.sourceProductPlaceholder')}</option>
              {products.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.sku} · {product.title}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <label>
          <span>{t('m2.ai.serviceType')} *</span>
          <select value={input.serviceType} onChange={(event) => set('serviceType', event.target.value as ServiceType)}>
            <option value="store_poster">{t('m2.ai.storePoster')}</option>
            <option value="pdf_image_editing">{t('m2.ai.pdfEditing')}</option>
            <option value="ai_portrait">{t('m2.ai.aiPortrait')}</option>
            <option value="custom">{t('m2.ai.custom')}</option>
          </select>
        </label>

        <label>
          <span>{t('m2.ai.tone')} *</span>
          <input list="tone-options" value={input.tone} onChange={(event) => set('tone', event.target.value)} />
          <datalist id="tone-options">
            <option value={t('m2.ai.toneProfessional')} />
            <option value={t('m2.ai.toneConcise')} />
            <option value={t('m2.ai.toneValue')} />
            <option value={t('m2.ai.tonePremium')} />
            <option value={t('m2.ai.toneFriendly')} />
          </datalist>
        </label>

        <label className="field-wide">
          <span>{t('m2.ai.brief')} *</span>
          <textarea
            rows={5}
            maxLength={4000}
            value={input.brief}
            placeholder={t('m2.ai.briefPlaceholder')}
            onChange={(event) => set('brief', event.target.value)}
          />
        </label>

        <label className="field-wide">
          <span>{t('m2.ai.targetCustomer')}</span>
          <input
            maxLength={500}
            value={input.targetCustomer}
            placeholder={t('m2.ai.targetCustomerPlaceholder')}
            onChange={(event) => set('targetCustomer', event.target.value)}
          />
        </label>

        <label>
          <span>{t('m2.ai.sellingPoints')}</span>
          <textarea
            rows={4}
            value={input.sellingPoints.join('\n')}
            placeholder={t('m2.ai.sellingPointsHint')}
            onChange={(event) => set('sellingPoints', splitLines(event.target.value))}
          />
        </label>

        <label>
          <span>{t('m2.ai.seedKeywords')}</span>
          <textarea
            rows={4}
            value={input.seedKeywords.join('\n')}
            placeholder={t('m2.ai.seedKeywordsHint')}
            onChange={(event) => set('seedKeywords', splitLines(event.target.value))}
          />
        </label>

        <fieldset className="price-range field-wide">
          <legend>{t('m2.ai.expectedPrice')}</legend>
          <label>
            <span>{t('m2.ai.priceMin')}</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={input.expectedPriceMin ?? ''}
              onChange={(event) => set('expectedPriceMin', optionalNumber(event.target.value))}
            />
          </label>
          <label>
            <span>{t('m2.ai.priceMax')}</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={input.expectedPriceMax ?? ''}
              onChange={(event) => set('expectedPriceMax', optionalNumber(event.target.value))}
            />
          </label>
        </fieldset>

        <label className="field-wide">
          <span>{t('m2.ai.notes')}</span>
          <textarea rows={3} maxLength={2000} value={input.notes} onChange={(event) => set('notes', event.target.value)} />
        </label>
      </div>

      <fieldset className="model-mode">
        <legend>{t('m2.ai.modelMode')}</legend>
        <label>
          <input type="radio" name="model-mode" checked={input.modelMode === 'standard'} onChange={() => set('modelMode', 'standard')} />
          <span><strong>{t('m2.ai.standard')}</strong><small>{models.operationsModel}</small></span>
        </label>
        <label>
          <input type="radio" name="model-mode" checked={input.modelMode === 'advanced'} onChange={() => set('modelMode', 'advanced')} />
          <span><strong>{t('m2.ai.advanced')}</strong><small>{models.advancedModel}</small></span>
        </label>
      </fieldset>

      <div className="ai-submit-row">
        <ActionButton className="button button-primary" type="button" disabled={disabled} onClick={onGenerate}>
          {running ? <LoaderCircle className="spin" size={16} /> : <Sparkles size={16} />}
          {running ? t('m2.ai.generating') : t('m2.ai.generate')}
        </ActionButton>
        <p>{running ? t('m2.ai.loadingHint') : t('m2.ai.costNotice')}</p>
      </div>
    </section>
  )
}

function splitLines(value: string): string[] {
  return value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean)
}

function optionalNumber(value: string): number | null {
  return value === '' ? null : Number(value)
}
