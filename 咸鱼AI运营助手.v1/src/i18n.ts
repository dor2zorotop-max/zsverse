import d1ZhCN from './locales/d1-zh-CN.json'
import d1EnUS from './locales/d1-en-US.json'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import enUS from './locales/en-US.json'
import m2EnUS from './locales/m2-en-US.json'
import m2ZhCN from './locales/m2-zh-CN.json'
import m3EnUS from './locales/m3-en-US.json'
import m3ZhCN from './locales/m3-zh-CN.json'
import m3dEnUS from './locales/m3d-en-US.json'
import m3dZhCN from './locales/m3d-zh-CN.json'
import m3eEnUS from './locales/m3e-en-US.json'
import m3eZhCN from './locales/m3e-zh-CN.json'
import m4EnUS from './locales/m4-en-US.json'
import m4ZhCN from './locales/m4-zh-CN.json'
import m5EnUS from './locales/m5-en-US.json'
import m5ZhCN from './locales/m5-zh-CN.json'
import m6EnUS from './locales/m6-en-US.json'
import m6ZhCN from './locales/m6-zh-CN.json'
import b2EnUS from './locales/b2-en-US.json'
import b2ZhCN from './locales/b2-zh-CN.json'
import c1ZhCN from './locales/c1-zh-CN.json'
import c1EnUS from './locales/c1-en-US.json'
import c2ZhCN from './locales/c2-zh-CN.json'
import c2EnUS from './locales/c2-en-US.json'
import zhCN from './locales/zh-CN.json'

void i18n.use(initReactI18next).init({
  resources: {
    'zh-CN': { translation: { ...zhCN, ...m2ZhCN, ...m3ZhCN, ...m3dZhCN, ...m3eZhCN, ...m4ZhCN, ...m5ZhCN, ...m6ZhCN, ...b2ZhCN, ...c1ZhCN, ...c2ZhCN, ...d1ZhCN, nav: { ...zhCN.nav, ...m3eZhCN.nav, ...b2ZhCN.nav, products: c1ZhCN.c1.library } } },
    'en-US': { translation: { ...enUS, ...m2EnUS, ...m3EnUS, ...m3dEnUS, ...m3eEnUS, ...m4EnUS, ...m5EnUS, ...m6EnUS, ...b2EnUS, ...c1EnUS, ...c2EnUS, ...d1EnUS, nav: { ...enUS.nav, ...m3eEnUS.nav, ...b2EnUS.nav, products: c1EnUS.c1.library } } },
  },
  lng: 'zh-CN',
  fallbackLng: 'zh-CN',
  interpolation: { escapeValue: false },
  returnNull: false,
})

export default i18n
