import { ActionButton } from './GlassControls'
import { Boxes, CalendarDays, Compass, LayoutTemplate, MessageCircle, Send, Settings, ShieldCheck } from 'lucide-react'
import type { ReactNode } from 'react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { version } from '../../package.json'
import type { PageId } from '../types'

const primaryNavigation: Array<{ id: PageId; key: string; icon: typeof CalendarDays }> = [
  { id: 'discovery', key: 'nav.discovery', icon: Compass },
  { id: 'today', key: 'nav.today', icon: CalendarDays },
  { id: 'templates', key: 'nav.templates', icon: LayoutTemplate },
  { id: 'center', key: 'nav.center', icon: Send },
  { id: 'assistant', key: 'nav.assistant', icon: MessageCircle },
]

export function AppShell({ page, onNavigate, children }: { page: PageId; onNavigate: (page: PageId) => void; children: ReactNode }) {
  const { t } = useTranslation()
  const contentRef = useRef<HTMLElement>(null)
  useEffect(() => { if (contentRef.current) contentRef.current.scrollTop = 0 }, [page])
  useEffect(() => {
    document.documentElement.dataset.theme = localStorage.getItem('ux-theme') || 'system'
    document.documentElement.dataset.skin = localStorage.getItem('ux-skin') || 'white'
    const media = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null
    const syncSystemTheme = () => { document.documentElement.dataset.systemDark = media?.matches ? 'true' : 'false' }
    syncSystemTheme()
    media?.addEventListener?.('change', syncSystemTheme)
    return () => media?.removeEventListener?.('change', syncSystemTheme)
  }, [])
  return <div className="app-shell ux-shell"><aside className="sidebar"><div className="brand"><span className="brand-mark"><Boxes size={20} /></span><span>{t('app.shortName')}</span></div><nav className="nav-list" aria-label={t('app.shortName')}>{primaryNavigation.map(({ id, key, icon: Icon }) => <ActionButton key={id} type="button" className={`nav-item ${page === id ? 'active' : ''}`} onClick={() => onNavigate(id)} aria-current={page === id ? 'page' : undefined}><Icon size={18} strokeWidth={1.8} /><span>{t(key)}</span></ActionButton>)}</nav><div className="sidebar-bottom"><ActionButton type="button" className={`nav-item ${page === 'privacy' ? 'active' : ''}`} onClick={() => onNavigate('privacy')}><ShieldCheck size={18} /><span>{t('nav.privacy')}</span></ActionButton><ActionButton type="button" className={`nav-item ${page === 'settings' ? 'active' : ''}`} onClick={() => onNavigate('settings')}><Settings size={18} /><span>{t('nav.settings')}</span></ActionButton><span className="version-label">{version}</span></div></aside><main className="content-area" ref={contentRef}>{children}</main></div>
}
