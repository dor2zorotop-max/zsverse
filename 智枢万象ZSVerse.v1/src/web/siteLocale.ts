import {useSyncExternalStore} from 'react'

export type SiteLanguage = 'zh-CN' | 'en-US'
export type Translation = readonly [string, string]
const key = 'studio-language'
const event = 'zsverse-language-change'

export function readLanguage(): SiteLanguage {
  const preference = localStorage.getItem(key)
  if (preference === 'zh-CN' || preference === 'en-US') return preference
  return navigator.language?.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US'
}

export function selectLanguage(value: SiteLanguage) {
  localStorage.setItem(key,value)
  window.dispatchEvent(new Event(event))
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
