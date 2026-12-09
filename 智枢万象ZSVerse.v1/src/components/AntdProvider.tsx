import { App as AntApp, ConfigProvider, Select, theme } from 'antd'
import enUS from 'antd/locale/en_US'
import zhCN from 'antd/locale/zh_CN'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { tx } from '../mvp/locale'
import { darkPalette, lightPalette } from './studioTheme'
import { useBeijingNight } from './beijingTheme'

type ThemeMode = 'system' | 'light' | 'dark'
const ThemeContext = createContext({mode: 'system' as ThemeMode, setMode: (_value: ThemeMode) => {}})
export function ThemePicker() {
  const {mode, setMode} = useContext(ThemeContext)
  return <Select aria-label={tx('界面主题')} value={mode} virtual={false} onChange={setMode} options={[{value:'system',label:tx('跟随系统')},{value:'light',label:tx('浅色')},{value:'dark',label:tx('深色')}]} />
}
export function AntdProvider({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation()
  const [mode, setMode] = useState<ThemeMode>(() => { const saved = localStorage.getItem('studio-theme'); return saved === 'dark' || saved === 'light' ? saved : 'system' })
  const beijingNight = useBeijingNight()
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const updateMotion = () => setReduced(motion.matches)
    motion.addEventListener('change', updateMotion)
    return () => { motion.removeEventListener('change', updateMotion) }
  }, [])
  const dark = mode === 'dark' || (mode === 'system' && beijingNight)
  const palette = dark ? darkPalette : lightPalette
  useEffect(() => {
    for (const [key, value] of Object.entries(palette)) document.documentElement.style.setProperty(`--studio-${key}`, value)
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  }, [palette, dark])
  return <ThemeContext.Provider value={{mode, setMode: value => {localStorage.setItem('studio-theme', value);setMode(value)}}}><ConfigProvider locale={i18n.resolvedLanguage === 'en-US' ? enUS : zhCN} button={{ autoInsertSpace: false }} theme={{
    algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: { colorPrimary: palette.primary, colorInfo: palette.accent, colorSuccess: palette['feedback-success'],
      colorWarning: palette.warning, colorError: palette.error,
      colorInfoBg: palette.raised, colorInfoBorder: palette.line,
      colorSuccessBg: palette['accent-soft'], colorSuccessBorder: palette.line,
      colorWarningBg: palette['warning-soft'], colorWarningBorder: palette.line,
      colorErrorBg: palette['error-soft'], colorErrorBorder: palette.line,
      colorBgLayout: palette.bg, colorBgContainer: palette.surface, colorText: palette.ink,
      colorTextSecondary: palette.secondary, colorTextDescription: palette.muted,
      colorTextPlaceholder: palette.muted, colorBorder: palette.line, borderRadius: 8,
      fontWeightStrong: 600, fontSize: 14, controlHeight: 36, motion: !reduced,
      fontFamily: '"Microsoft YaHei UI", "Segoe UI", Arial, sans-serif' },
    components: { Layout: { siderBg: palette.sidebar, bodyBg: palette.bg, headerBg: palette.surface },
      Button: { controlHeight: 36, fontWeight: 500, primaryColor: palette['on-primary'] }, Card: { borderRadiusLG: 12, paddingLG: 20 } },
  }}><AntApp>{children}</AntApp></ConfigProvider></ThemeContext.Provider>
}
