import { canRenderGlass } from '../components/GlassControls'
import { turnGlassTheme, warmThemeSweep } from '../leibox/theme-turn'
import { Moon, Sun } from 'lucide-react'
import './zs-pixel.css'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Select } from 'antd'
import { useBeijingNight } from '../components/beijingTheme'
import { useSiteLanguage } from '../web/siteLocale'
import './theme.css'

export type ThemeMode = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'

const THEME_KEY = 'zsverse-theme-pref'
const LEGACY_KEY = 'studio-theme'

type ThemeContextValue = {
  mode: ThemeMode
  resolved: ResolvedTheme
  setMode: (next: ThemeMode, animate?: boolean) => void
  toggleTheme: () => void
}

const ThemeContext = createContext<ThemeContextValue>({
  mode: 'light',
  resolved: 'light',
  setMode: () => {},
  toggleTheme: () => {},
})

function readInitialMode(): ThemeMode {
  try {
    const primary = localStorage.getItem(THEME_KEY)
    if (primary === 'light' || primary === 'dark' || primary === 'system') return primary
    const legacy = localStorage.getItem(LEGACY_KEY)
    if (legacy === 'light' || legacy === 'dark' || legacy === 'system') {
      localStorage.setItem(THEME_KEY, legacy)
      return legacy
    }
  } catch { /* ignore storage restrictions */ }
  return 'light'
}

let waveBusy = false

function ensureWaveCurtain(): HTMLDivElement {
  let el = document.getElementById('zv-wave-curtain') as HTMLDivElement | null
  if (el) return el
  el = document.createElement('div')
  el.id = 'zv-wave-curtain'
  el.className = 'zv-wave-curtain'
  el.innerHTML = `
    <svg viewBox="0 0 1440 1200" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="zvWaveGradDark" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#0b111e"/>
          <stop offset="84%" stop-color="#102542"/>
          <stop offset="95%" stop-color="#2484ff"/>
          <stop offset="100%" stop-color="#b8e3ff" stop-opacity="0.92"/>
        </linearGradient>
        <linearGradient id="zvWaveGradLight" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#f7f9fc"/>
          <stop offset="85%" stop-color="#e8f3ff"/>
          <stop offset="96%" stop-color="#8fd0ff"/>
          <stop offset="100%" stop-color="#ffffff" stop-opacity="0.96"/>
        </linearGradient>
      </defs>
      <path id="zv-wave-path"
        d="M0,0 L1440,0 L1440,1030 C1240,1135 1040,950 760,1060 C480,1170 240,960 0,1080 Z"
        fill="url(#zvWaveGradDark)"/>
    </svg>`
  document.body.appendChild(el)
  return el
}

function triggerWaveTransition(target: ResolvedTheme, commit: () => void) {
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const isJsdom = typeof navigator !== 'undefined' && navigator.userAgent.includes('jsdom')
  if (reduced || isJsdom || typeof document === 'undefined' || !document.body) {
    commit()
    return
  }
  if (waveBusy) {
    commit()
    return
  }
  waveBusy = true
  const curtain = ensureWaveCurtain()
  const path = curtain.querySelector('#zv-wave-path')
  if (path) {
    path.setAttribute('fill', target === 'dark' ? 'url(#zvWaveGradDark)' : 'url(#zvWaveGradLight)')
  }
  curtain.classList.remove('sweeping')
  curtain.classList.add('active')
  void curtain.offsetWidth
  curtain.classList.add('sweeping')
  window.setTimeout(() => commit(), 340)
  window.setTimeout(() => {
    curtain.classList.remove('active', 'sweeping')
    waveBusy = false
  }, 780)
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(readInitialMode)
  const beijingNight = useBeijingNight()
  const resolved: ResolvedTheme = mode === 'dark' || (mode === 'system' && beijingNight) ? 'dark' : 'light'
  const resolvedRef = useRef<ResolvedTheme>(resolved)
  resolvedRef.current = resolved

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolved)
    document.documentElement.style.colorScheme = resolved
  }, [resolved])

  useEffect(() => {
    const syncStorage = (event: StorageEvent) => {
      if (event.key !== THEME_KEY && event.key !== LEGACY_KEY) return
      const next = event.newValue
      if (next === 'light' || next === 'dark' || next === 'system') setModeState(next)
    }
    window.addEventListener('storage', syncStorage)
    return () => window.removeEventListener('storage', syncStorage)
  }, [])

  const setMode = useCallback((next: ThemeMode, animate = true) => {
    const nextResolved: ResolvedTheme = next === 'dark' || (next === 'system' && beijingNight) ? 'dark' : 'light'
    const commit = () => {
      try {
        localStorage.setItem(THEME_KEY, next)
        localStorage.setItem(LEGACY_KEY, next)
      } catch { /* ignore */ }
      setModeState(next)
      document.documentElement.setAttribute('data-theme', nextResolved)
      document.documentElement.style.colorScheme = nextResolved
      window.dispatchEvent(new CustomEvent('zsverse-theme-changed', { detail: { mode: next, theme: nextResolved } }))
    }
    if (!animate || nextResolved === resolvedRef.current) {
      commit()
      return
    }
    triggerWaveTransition(nextResolved, commit)
  }, [beijingNight])

  const toggleTheme = useCallback(() => {
    setMode(resolvedRef.current === 'dark' ? 'light' : 'dark', true)
  }, [setMode])

  const value = useMemo(() => ({ mode, resolved, setMode, toggleTheme }), [mode, resolved, setMode, toggleTheme])
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme() {
  return useContext(ThemeContext)
}

export function WaveThemeToggle({ className = '' }: { className?: string }) {
  const { resolved, toggleTheme, setMode } = useTheme()
  const { copy } = useSiteLanguage()
  const label = resolved === 'dark'
    ? copy(['切换明亮模式', 'Switch to light mode'])
    : copy(['切换暗色模式', 'Switch to dark mode'])
  const dark = resolved === 'dark'
  const sweep = canRenderGlass() && typeof document.startViewTransition === 'function'
  const classNames = `zv-theme-orb zs-glass-theme-switch${dark ? ' is-dark' : ' is-light'} ${className}`.trim()

  const handleToggle = (button: HTMLButtonElement) => {
    const next: ResolvedTheme = dark ? 'light' : 'dark'
    if (sweep) {
      turnGlassTheme(next, button, () => setMode(next, false))
    } else {
      toggleTheme()
    }
  }

  return (
    <button
      type="button"
      data-theme-toggle
      className={classNames}
      aria-label={label}
      title={label}
      aria-pressed={dark}
      onPointerEnter={sweep ? warmThemeSweep : undefined}
      onFocus={sweep ? warmThemeSweep : undefined}
      onClick={event => handleToggle(event.currentTarget)}
    >
      <span className="zs-theme-track" aria-hidden="true">
        <span className="zs-theme-thumb">
          {dark ? <Moon size={13} strokeWidth={2.2} /> : <Sun size={13} strokeWidth={2.2} />}
        </span>
      </span>
    </button>
  )
}

export function ThemePicker() {
  const { mode, setMode } = useTheme()
  const { copy } = useSiteLanguage()
  return (
    <Select
      aria-label={copy(['界面主题', 'Theme'])}
      value={mode}
      virtual={false}
      onChange={value => setMode(value as ThemeMode, true)}
      options={[
        { value: 'light', label: copy(['浅色', 'Light']) },
        { value: 'dark', label: copy(['深色', 'Dark']) },
        { value: 'system', label: copy(['跟随系统', 'System']) },
      ]}
    />
  )
}
