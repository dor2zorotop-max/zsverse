import { ActionButton } from '../../components/GlassControls'
import { ImageIcon } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from '../../components/Modal'
import type { ImageStudioSeed, ProductDetail, ProductKeywordRecord } from '../../types'
import { ProductImageWorkflow } from './ProductImageWorkflow'

export function ProductDetailsModal({ detail, onClose, onGenerateImage }: { detail: ProductDetail; onClose: () => void; onGenerateImage?: (seed: ImageStudioSeed) => void }) {
  const { t } = useTranslation()
  const keywordGroups = useMemo(() => groupKeywords(detail.keywords), [detail.keywords])
  const { product, aiContent } = detail

  return (
    <Modal title={t('m2.products.details')} onClose={onClose} className="product-detail-modal">
      <div className="product-details">
        <div className="product-detail-heading">
          <div>
            <span className="mono-cell">{product.sku}</span>
            <h3>{product.title}</h3>
          </div>
          {aiContent ? <span className="status status-active">{t('m2.products.aiGenerated')}</span> : null}
        </div>

        <dl className="product-facts">
          <div><dt>{t('products.category')}</dt><dd>{product.category || '—'}</dd></div>
          <div><dt>{t('products.price')}</dt><dd>¥ {product.price.toFixed(2)}</dd></div>
          <div><dt>{t('products.status')}</dt><dd>{t(`products.${product.status}`)}</dd></div>
          {aiContent ? <div><dt>{t('m2.products.sourceGeneration')}</dt><dd className="mono-cell">{aiContent.sourceGenerationId}</dd></div> : null}
        </dl>

        <DetailSection title={t('products.description')}>
          <p className="product-description">{product.description || '—'}</p>
        </DetailSection>

        {aiContent ? (
          <>
            <DetailSection title={t('m2.products.titleVariants')}>
              <ol className="product-variants">
                {detail.variants.map((variant) => (
                  <li className={variant.isSelected ? 'selected' : ''} key={variant.id}>
                    <strong>{variant.label || String.fromCharCode(65 + variant.sortOrder)}</strong>
                    <span>{variant.content}</span>
                    {variant.isSelected ? <small>{t('m2.ai.setPrimary')}</small> : null}
                  </li>
                ))}
              </ol>
            </DetailSection>

            <DetailSection title={t('m2.products.keywords')}>
              <KeywordGroup label={t('m2.ai.coreKeywords')} values={keywordGroups.core} />
              <KeywordGroup label={t('m2.ai.longTailKeywords')} values={keywordGroups.longTail} />
              <KeywordGroup label={t('m2.ai.sceneKeywords')} values={keywordGroups.scene} />
            </DetailSection>

            <DetailSection title={t('m2.products.imageBrief')}>
              {onGenerateImage ? <ActionButton className="button button-secondary image-brief-action" type="button" onClick={() => onGenerateImage({ sourceProductId: product.id, sourceGenerationId: aiContent.sourceGenerationId, productTitle: product.title, imageBrief: aiContent.imageBrief })}><ImageIcon size={16} />{t('m3.image.fromImageBrief')}</ActionButton> : null}
              <dl className="image-brief-details">
                <div><dt>{t('m2.ai.purpose')}</dt><dd>{aiContent.imageBrief.purpose}</dd></div>
                <div><dt>{t('m2.ai.aspectRatio')}</dt><dd>{aiContent.imageBrief.recommendedAspectRatio}</dd></div>
                <div><dt>{t('m2.ai.visualDirection')}</dt><dd>{aiContent.imageBrief.visualDirection}</dd></div>
                <div><dt>{t('m2.ai.mainSubject')}</dt><dd>{aiContent.imageBrief.mainSubject}</dd></div>
                <div><dt>{t('m2.ai.composition')}</dt><dd>{aiContent.imageBrief.composition}</dd></div>
                <div><dt>{t('m2.ai.environment')}</dt><dd>{aiContent.imageBrief.environment}</dd></div>
                <div><dt>{t('m2.ai.lighting')}</dt><dd>{aiContent.imageBrief.lighting}</dd></div>
              </dl>
            </DetailSection>

            <DetailSection title={t('m3d.title')}>
              <ProductImageWorkflow detail={detail} />
            </DetailSection>

            <p className="provenance-note">
              {aiContent.userEdited ? t('m2.products.userEdited') : t('m2.products.aiOriginal')} · {aiContent.promptVersion}
            </p>
          </>
        ) : <p className="history-empty">{t('m2.products.noAiMetadata')}</p>}
      </div>
    </Modal>
  )
}

function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return <section className="product-detail-section"><h4>{title}</h4>{children}</section>
}

function KeywordGroup({ label, values }: { label: string; values: string[] }) {
  if (values.length === 0) return null
  return <div className="keyword-group"><strong>{label}</strong><div>{values.map((value) => <span key={value}>{value}</span>)}</div></div>
}

function groupKeywords(keywords: ProductKeywordRecord[]) {
  return {
    core: keywords.filter((item) => item.keywordType === 'core').map((item) => item.keyword),
    longTail: keywords.filter((item) => item.keywordType === 'long_tail').map((item) => item.keyword),
    scene: keywords.filter((item) => item.keywordType === 'scene').map((item) => item.keyword),
  }
}
