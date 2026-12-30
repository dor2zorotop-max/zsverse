import { http } from './api'
import { useData } from './shared'
import { useSiteLanguage } from './siteLocale'

export const readWelcomeStatus = () => http<boolean>('/v1/site/welcome')
export const welcomeTerms = ['活动期间注册并完成身份验证的新账户，登录后可领取一次 50 Credits，名额有限。','New accounts registered and verified during the offer can receive 50 Credits once at sign-in, while places remain.'] as const

export function WelcomeOffer(){
  const {copy}=useSiteLanguage()
  const {value}=useData(readWelcomeStatus)
  return value === true ? <p>{copy(welcomeTerms)}</p> : null
}
