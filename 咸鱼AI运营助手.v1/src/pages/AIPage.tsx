import { ActionButton } from '../components/GlassControls'
import { ImageIcon, KeyRound, TextCursorInput } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PageHeader } from '../components/PageHeader'
import { useToast } from '../components/ToastContext'
import { GenerationForm } from '../features/ai/GenerationForm'
import { GenerationHistory } from '../features/ai/GenerationHistory'
import { GenerationPreview } from '../features/ai/GenerationPreview'
import { AcquisitionComposer } from '../features/research/AcquisitionComposer'
import type { AcquisitionCandidate } from '../types'
import { ImageStudio } from '../features/ai/ImageStudio'
import { api, asAppError } from '../services/ipc'
import type {
  CredentialStatus,
  GenerationDetail,
  GenerationSummary,
  ModelSettings,
  Product,
  ProductContentPackage,
  ProductGenerationInput,
  ImageStudioSeed,
} from '../types'

interface AIPageProps {
  onResearch?: () => void
  onGenerateImage?: (seed: ImageStudioSeed) => void
  candidate?: AcquisitionCandidate | null
  models: ModelSettings
  onConfigure: () => void
  onViewProduct: (productId: string) => void
  imageSeed: ImageStudioSeed | null
}

export function AIPage({ models, onConfigure, onViewProduct, imageSeed, onResearch, onGenerateImage, candidate }: AIPageProps) {
  const { t } = useTranslation()
  const { notify } = useToast()
  const [credential, setCredential] = useState<CredentialStatus>({ configured: false, maskedPreview: null })
  const [tab, setTab] = useState<'content' | 'social' | 'image'>(imageSeed ? 'image' : candidate?.platform === 'xiaohongshu' ? 'social' : 'content')
  const [textModels, setTextModels] = useState(models)
  const [products, setProducts] = useState<Product[]>([])
  const [history, setHistory] = useState<GenerationSummary[]>([])
  const [input, setInput] = useState<ProductGenerationInput>(() => ({ ...initialInput(t('m2.ai.toneProfessional')), serviceType: candidate?.platform === 'xianyu' ? 'custom' : 'store_poster', brief: candidate?.platform === 'xianyu' ? candidate.topic : '', notes: candidate?.contentGoal ?? '' }))
  const [detail, setDetail] = useState<GenerationDetail | null>(null)
  const [draft, setDraft] = useState<ProductContentPackage | null>(null)
  const [selectedTitleIndex, setSelectedTitleIndex] = useState(0)
  const [savedProductId, setSavedProductId] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const [saving, setSaving] = useState(false)
  const [historyLoading, setHistoryLoading] = useState(true)
  const runningRef = useRef(false)
  const savingRef = useRef(false)

  useEffect(() => {
    if (imageSeed) setTab('image')
  }, [imageSeed])

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true)
    try {
      setHistory(await api.listAiGenerations())
    } catch (error) {
      notify(t(asAppError(error).messageKey), 'error')
    } finally {
      setHistoryLoading(false)
    }
  }, [notify, t])

  const loadProducts = useCallback(async () => {
    try {
      setProducts(await api.listProducts())
    } catch (error) {
      notify(t(asAppError(error).messageKey), 'error')
    }
  }, [notify, t])

  useEffect(() => {
    let active = true
    void api.credentialStatus()
      .then((status) => { if (active) setCredential(status) })
      .catch((error) => { if (active) notify(t(asAppError(error).messageKey), 'error') })
    void api.listProviderChannels()
      .then((channels) => {
        const channel = channels.find((item) => item.role === 'text' && item.isDefault)
        if (active && channel) setTextModels({ operationsModel: channel.defaultModel, advancedModel: channel.config.advancedModel ?? channel.defaultModel, imageModel: models.imageModel })
      })
    void loadProducts()
    void loadHistory()
    return () => { active = false }
  }, [loadHistory, loadProducts, models.imageModel, notify, t])

  const generate = async (nextInput: ProductGenerationInput = input) => {
    if (!credential.configured || runningRef.current) return
    if (nextInput.brief.trim().length < 5) {
      notify(t('m2.ai.briefRequired'), 'error')
      return
    }
    if (nextInput.mode === 'optimize' && !nextInput.sourceProductId) {
      notify(t('m2.ai.selectSourceRequired'), 'error')
      return
    }

    runningRef.current = true
    setInput(nextInput)
    setRunning(true)
    setErrorMessage(null)
    setDetail(null)
    setDraft(null)
    setSavedProductId(null)
    try {
      const generated = await api.generateProductContent(nextInput)
      setDetail(generated)
      setDraft(generated.package)
      setSelectedTitleIndex(0)
      setSavedProductId(generated.productId)
    } catch (error) {
      const message = t(asAppError(error).messageKey)
      setErrorMessage(message)
      notify(message, 'error')
    } finally {
      runningRef.current = false
      setRunning(false)
      await loadHistory()
    }
  }

  const openGeneration = async (id: string) => {
    try {
      const selected = await api.getAiGeneration(id)
      setDetail(selected)
      setInput(selected.requestData)
      setDraft(selected.package)
      setSelectedTitleIndex(0)
      setSavedProductId(selected.productId)
      setErrorMessage(selected.errorCode ? t(generationErrorKey(selected.errorCode)) : null)
    } catch (error) {
      notify(t(asAppError(error).messageKey), 'error')
    }
  }

  const loadGenerationInput = async (id: string) => {
    try {
      return (await api.getAiGeneration(id)).requestData
    } catch (error) {
      notify(t(asAppError(error).messageKey), 'error')
      return null
    }
  }

  const save = async () => {
    if (!detail || !draft || savingRef.current || savedProductId) return
    savingRef.current = true
    setSaving(true)
    try {
      const product = await api.saveAiGenerationProduct({
        generationId: detail.id,
        candidateId: candidate?.platform === 'xianyu' && !candidate.researchSessionId ? candidate.id : null,
        selectedTitleIndex,
        finalPackage: draft,
      })
      setSavedProductId(product.product.id)
      setDetail({ ...detail, productId: product.product.id })
      notify(t('m2.ai.saveSuccess'), 'success')
      await Promise.all([loadProducts(), loadHistory()])
    } catch (error) {
      notify(t(asAppError(error).messageKey), 'error')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return (
    <div className="page ai-page">
      <PageHeader
        title={t('m2.ai.title')}
        subtitle={t('m2.ai.subtitle')}
        actions={
          <ActionButton className="button button-secondary" type="button" onClick={onConfigure}>
            <KeyRound size={16} /> {t('m2.ai.configureApi')}
          </ActionButton>
        }
      />
      <div className="ai-mode-tabs" role="tablist"><ActionButton className={tab === 'content' ? 'active' : ''} type="button" role="tab" aria-selected={tab === 'content'} onClick={() => setTab('content')}><TextCursorInput size={16} />{t('c1.xianyuTab')}</ActionButton><ActionButton className={tab === 'social' ? 'active' : ''} type="button" role="tab" aria-selected={tab === 'social'} onClick={() => setTab('social')}>{t('c1.socialTab')}</ActionButton><ActionButton className={tab === 'image' ? 'active' : ''} type="button" role="tab" aria-selected={tab === 'image'} onClick={() => setTab('image')}><ImageIcon size={16} />{t('m3.ai.imageTab')}</ActionButton></div>
      <div className="inline-actions"><ActionButton className="button button-secondary" onClick={onResearch}>{t('c1.startTrends')}</ActionButton><ActionButton className="button button-secondary" onClick={onResearch}>{t('c1.history')}</ActionButton></div>
      {tab === 'social' || (tab === 'content' && candidate?.platform === 'xianyu' && candidate.researchSessionId) ? <AcquisitionComposer key={candidate?.id ?? 'manual'} candidate={candidate?.platform === (tab === 'social' ? 'xiaohongshu' : 'xianyu') ? candidate : null} onGenerateImage={onGenerateImage ?? (() => {})} onViewProduct={onViewProduct} /> : tab === 'content' ? <>
        <div className="ai-workspace">
          <GenerationForm credential={credential} input={input} models={textModels} products={products} running={running} onChange={setInput} onConfigure={onConfigure} onGenerate={() => void generate()} />
          <GenerationPreview detail={detail} draft={draft} errorMessage={errorMessage} running={running} saving={saving} savedProductId={savedProductId} selectedTitleIndex={selectedTitleIndex} onChange={setDraft} onRegenerate={() => void generate()} onSave={() => void save()} onSelectTitle={setSelectedTitleIndex} onViewProduct={onViewProduct} />
        </div>
        <GenerationHistory items={history} loading={historyLoading} disabled={running} onOpen={(id) => void openGeneration(id)} loadDetail={loadGenerationInput} onAgain={(nextInput) => void generate(nextInput)} />
      </> : <ImageStudio seed={imageSeed} onConfigure={onConfigure} />}
    </div>
  )
}

function initialInput(tone: string): ProductGenerationInput {
  return {
    mode: 'create',
    serviceType: 'store_poster',
    brief: '',
    targetCustomer: '',
    sellingPoints: [],
    tone,
    seedKeywords: [],
    expectedPriceMin: null,
    expectedPriceMax: null,
    notes: '',
    modelMode: 'standard',
    sourceProductId: null,
  }
}

function generationErrorKey(code: string): string {
  const keys: Record<string, string> = {
    API_KEY_NOT_CONFIGURED: 'errors.apiNotConfigured',
    UNAUTHORIZED: 'm2.errors.apiUnauthorized',
    FORBIDDEN: 'm2.errors.apiForbidden',
    BILLING_OR_QUOTA: 'm2.errors.apiBillingOrQuota',
    RATE_LIMITED: 'm2.errors.apiRateLimited',
    MODEL_NOT_FOUND: 'm2.errors.apiModelNotFound',
    TIMEOUT: 'm2.errors.apiTimeout',
    NETWORK_ERROR: 'm2.errors.networkError',
    REFUSAL: 'm2.errors.aiRefused',
    INVALID_STRUCTURED_OUTPUT: 'm2.errors.aiStructuredOutputInvalid',
    VALIDATION_ERROR: 'm2.errors.aiValidationFailed',
    CANCELLED: 'm2.errors.aiCancelled',
  }
  return keys[code] ?? 'm2.errors.apiError'
}
