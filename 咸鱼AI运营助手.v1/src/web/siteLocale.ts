import studioEnglish from '../locales/studio-en.json'
import {useEffect, useSyncExternalStore} from 'react'

export type SiteLanguage = 'zh-CN' | 'en-US'
export type Translation = readonly [string, string]
const key = 'studio-language'
const event = 'zsverse-language-change'
let regionalLanguage: SiteLanguage | undefined
let account: string | undefined
let onSelection: (() => void) | undefined
const isLanguage = (value: unknown): value is SiteLanguage => value === 'zh-CN' || value === 'en-US'
const notify = () => window.dispatchEvent(new Event(event))

export type LanguageService = {
  load: () => Promise<{accountId:string; language:SiteLanguage|null}>
  save: (id:string, language:SiteLanguage) => Promise<unknown>
}

export function readLanguage(): SiteLanguage {
  const preference = (account && localStorage.getItem(key + ':' + account)) || localStorage.getItem(key)
  if (preference === 'zh-CN' || preference === 'en-US') return preference
  if (regionalLanguage) return regionalLanguage
  return navigator.language?.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US'
}

// The server maps the connection peer locally. No client-supplied IP or location permission.
export async function loadRegionalLanguage(native = false) {
  if (isLanguage(localStorage.getItem(key))) return
  const path = native ? 'https://zhishuverse.cn/v1/site/locale' : '/v1/site/locale'
  try {
    const response = await fetch(path, {credentials:'omit', cache:'no-store', redirect:'error',
      signal:AbortSignal.timeout(900)})
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return
    const result = await response.json()
    if (isLanguage(result.language)) regionalLanguage = result.language
  } catch { /* Offline and unknown regions use the system language. */ }
}

export function label(source: keyof typeof studioEnglish) {
  return readLanguage() === 'en-US' ? studioEnglish[source] : source
}

export function selectLanguage(value: SiteLanguage) {
  if (account) {
    localStorage.setItem(key + ':' + account,value)
    localStorage.setItem(key + ':pending:' + account,value)
    onSelection?.()
  } else localStorage.setItem(key,value)
  notify()
}

export function useAccountLanguage(id: string | undefined, service: LanguageService) {
  useEffect(() => {
    if (!id) return
    account = id
    const cache = key + ':' + id
    const pending = key + ':pending:' + id
    let active = true
    let queue = Promise.resolve()
    const sync = () => {
      queue = queue.then(async () => {
        if (!active) return
        const next = localStorage.getItem(pending)
        if (isLanguage(next)) {
          await service.save(id,next)
          if (active && localStorage.getItem(pending) === next) localStorage.removeItem(pending)
        } else {
          const result = await service.load()
          if (!active || result.accountId !== id || localStorage.getItem(pending)) return
          if (isLanguage(result.language)) localStorage.setItem(cache,result.language)
          else {
            const guest = localStorage.getItem(key)
            if (isLanguage(guest)) {
              localStorage.setItem(cache,guest)
              localStorage.setItem(pending,guest)
              sync()
            }
          }
          notify()
        }
      }).catch(() => { /* Keep explicit choices on this device until reconnect. */ })
    }
    onSelection = sync
    notify()
    sync()
    window.addEventListener('focus',sync)
    window.addEventListener('online',sync)
    return () => {
      active = false
      account = undefined
      onSelection = undefined
      window.removeEventListener('focus',sync)
      window.removeEventListener('online',sync)
      notify()
    }
  },[id,service])
}

function subscribe(update: () => void) {
  window.addEventListener(event,update)
  window.addEventListener('storage',update)
  return () => {
    window.removeEventListener(event,update)
    window.removeEventListener('storage',update)
  }
}

const copyZh = ([zh]: Translation) => zh
const copyEn = ([, en]: Translation) => en

export function useSiteLanguage() {
  const language = useSyncExternalStore(subscribe,readLanguage)
  return {language, copy: language === 'zh-CN' ? copyZh : copyEn}
}
