import studioEnglish from '../locales/studio-en.json'
import {useEffect, useSyncExternalStore} from 'react'

export type SiteLanguage = 'zh-CN' | 'en-US'
export type Translation = readonly [string, string]
const key = 'studio-language'
const event = 'zsverse-language-change'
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
  return navigator.language?.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US'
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

export function useSiteLanguage() {
  const language = useSyncExternalStore(subscribe,readLanguage)
  return {language, copy: ([zh,en]: Translation) => language === 'zh-CN' ? zh : en}
}
