import { GlassTabs } from './GlassControls'
import { useSiteLanguage } from '../web/siteLocale'

export type Quality = 'medium'|'high'

export function ImageQuality({value,onChange}:{value:Quality; onChange:(quality:Quality)=>void}) {
  const {copy}=useSiteLanguage()
  return <GlassTabs<Quality> aria-label={copy(['画质','Quality'])} size="sm" value={value}
    onValueChange={onChange} options={[
      {value:'medium', label:copy(['标准','Standard'])},
      {value:'high', label:copy(['高清','High'])},
    ]}/>
}
