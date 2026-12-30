import { App as AntApp, ConfigProvider, theme } from 'antd'
import enUS from 'antd/locale/en_US'
import zhCN from 'antd/locale/zh_CN'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ThemeProvider, ThemePicker, useTheme } from '../theme/ThemeProvider'
import { darkPalette, lightPalette } from './studioTheme'

export { ThemePicker }

function AntdThemeInner({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation()
  const { resolved } = useTheme()
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const updateMotion = () => setReduced(motion.matches)
    motion.addEventListener('change', updateMotion)
    return () => { motion.removeEventListener('change', updateMotion) }
  }, [])
  const dark = resolved === 'dark'
  const palette = dark ? darkPalette : lightPalette
  useEffect(() => {
    for (const [key, value] of Object.entries(palette)) {
      document.documentElement.style.setProperty(`--studio-${key}`, value)
    }
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  }, [palette, dark])
  return (
    <ConfigProvider
      locale={i18n.resolvedLanguage === 'en-US' ? enUS : zhCN}
      button={{ autoInsertSpace: false }}
      theme={{
        algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
        token: {
          colorPrimary: palette.primary,
          colorInfo: palette.accent,
          colorSuccess: palette['feedback-success'],
          colorWarning: palette.warning,
          colorError: palette.error,
          colorInfoBg: palette.raised,
          colorInfoBorder: palette.line,
          colorSuccessBg: palette['accent-soft'],
          colorSuccessBorder: palette.line,
          colorWarningBg: palette['warning-soft'],
          colorWarningBorder: palette.line,
          colorErrorBg: palette['error-soft'],
          colorErrorBorder: palette.line,
          colorBgLayout: palette.bg,
          colorBgContainer: palette.surface,
          colorText: palette.ink,
          colorTextSecondary: palette.secondary,
          colorTextDescription: palette.muted,
          colorTextPlaceholder: palette.muted,
          colorBorder: palette.line,
          borderRadius: 10,
          fontWeightStrong: 600,
          fontSize: 14,
          controlHeight: 36,
          motion: !reduced,
          fontFamily: '"Inter", "PingFang SC", "Microsoft YaHei UI", "Segoe UI", sans-serif',
        },
        components: {
          Layout: { siderBg: palette.sidebar, bodyBg: palette.bg, headerBg: palette.surface },
          Button: { controlHeight: 36, fontWeight: 500, primaryColor: palette['on-primary'] },
          Card: { borderRadiusLG: 14, paddingLG: 20 },
        },
      }}
    >
      <AntApp>{children}</AntApp>
    </ConfigProvider>
  )
}

export function AntdProvider({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <AntdThemeInner>{children}</AntdThemeInner>
    </ThemeProvider>
  )
}
