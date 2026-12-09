import { useTranslation } from 'react-i18next'
import type { Asset, SocialAssetRole, SocialPublishAsset } from '../../types'

export function SocialAssetPicker({ assets, linked, disabled, onChange }: {
  assets: Asset[]; linked: SocialPublishAsset[]; disabled: boolean
  onChange: (id: string, role: SocialAssetRole | null) => void
}) {
  const { t } = useTranslation()
  return <details className="social-publish-assets"><summary>{t('c1.sharedAssets')}</summary><p>{t('c2.assetHint')}</p>
    {assets.filter(asset => asset.assetType === 'image').map(asset => <label key={asset.id}>{asset.originalName}<select disabled={disabled} value={linked.find(item => item.assetId === asset.id)?.role ?? ''} onChange={e => onChange(asset.id, (e.target.value || null) as SocialAssetRole | null)}>
      <option value="">{t('c2.notLinked')}</option><option value="xhs_cover">{t('c2.cover')}</option><option value="xhs_carousel">{t('c2.carousel')}</option>
    </select></label>)}
  </details>
}
