import { AI_CHANNELS_CHANGED } from './services/channelEvents'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AppShell } from './components/AppShell'
import { FirstRunWizard } from './components/FirstRunWizard'
import { useToast } from './components/ToastContext'
import { PrivacyPage } from './pages/PrivacyPage'
import { SettingsPage } from './pages/SettingsPage'
import { ProductsPage } from './pages/ProductsPage'
import { DiscoveryPage, TodayWorkspace, TemplateLibraryPage, CenterPage, AssistantPage } from './pages/UXWorkspaces'
import { AIPage } from './pages/AIPage'
import { api, asAppError } from './services/ipc'
import type { AppSettings, BootstrapStatus, FeedbackPreview, ImageStudioSeed, PageId, SettingsSection } from './types'

type Startup = { state: 'loading' } | { state: 'firstRun'; bootstrap: BootstrapStatus } | { state: 'ready'; settings: AppSettings } | { state: 'failed' }

export default function App() {
  const { t, i18n } = useTranslation(); const { notify } = useToast()
  const [startup, setStartup] = useState<Startup>({ state: 'loading' })
  const [page, setPage] = useState<PageId>('discovery')
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('general')
  const [productToView, setProductToView] = useState<string | null>(null)
  const [socialToView, setSocialToView] = useState<string | null>(null)
  const [imageSeed, setImageSeed] = useState<ImageStudioSeed | null>(null)
  const [feedbackPreview, setFeedbackPreview] = useState<FeedbackPreview | null>(null)
  useEffect(() => { let active = true; void (async () => { try { const bootstrap = await api.bootstrapStatus(); if (i18n.resolvedLanguage !== bootstrap.language) await i18n.changeLanguage(bootstrap.language); document.documentElement.lang = bootstrap.language; if (!bootstrap.firstRunComplete) { if (active) setStartup({ state: 'firstRun', bootstrap }); return }; const settings = await api.getSettings(); if (active) { setStartup({ state: 'ready', settings }); if (bootstrap.startupErrorKey) notify(i18n.t(bootstrap.startupErrorKey), 'error') } } catch (error) { if (active) { setStartup({ state: 'failed' }); notify(i18n.t(asAppError(error).messageKey), 'error') } } })(); return () => { active = false } }, [i18n, notify])
  useEffect(() => {
    let active = true
    let revision = 0
    const refresh = () => {
      const request = ++revision
      void api.getSettings().then(settings => {
        if (active && request === revision) setStartup(current => current.state === 'ready' ? { state: 'ready', settings } : current)
      }).catch(error => notify(i18n.t(asAppError(error).messageKey), 'error'))
    }
    window.addEventListener(AI_CHANNELS_CHANGED, refresh)
    return () => { active = false; window.removeEventListener(AI_CHANNELS_CHANGED, refresh) }
  }, [i18n, notify])
  const configure = () => { setSettingsSection('api'); setPage('settings') }
  const openProduct = (id: string) => { setProductToView(id); setSocialToView(null); setPage('products') }
  const openSocial = (id: string) => { setSocialToView(id); setProductToView(null); setPage('products') }
  const openImageStudio = (seed: ImageStudioSeed) => { setImageSeed(seed); setPage('ai') }
  if (startup.state === 'loading') return <main className="startup-screen"><span className="startup-mark" /><p>{t('app.loading')}</p></main>
  if (startup.state === 'failed') return <main className="fatal-state"><h1>{t('errors.startup')}</h1><p>{t('errors.unknown')}</p></main>
  if (startup.state === 'firstRun') return <FirstRunWizard bootstrap={startup.bootstrap} onComplete={settings => setStartup({ state: 'ready', settings })} />
  const settings = startup.settings
  const navigate = (next: PageId) => { if (next !== 'products') setProductToView(null); if (next !== 'ai') setImageSeed(null); setSocialToView(null); if (next !== 'settings') setFeedbackPreview(null); setPage(next); if (next === 'settings') setSettingsSection('general') }
  return <AppShell page={page} onNavigate={navigate}>
    {page === 'discovery' ? <DiscoveryPage onToday={() => setPage('today')} onConfigure={configure} /> : null}
    {page === 'today' ? <TodayWorkspace feedbackPreview={feedbackPreview} onCloseFeedback={() => setFeedbackPreview(null)} onOpenAI={() => setPage('assistant')} onResearch={() => setPage('discovery')} onViewProduct={openProduct} onOpenPublish={id => { setSocialToView(id); setPage('center') }} onOpenCandidate={() => setPage('assistant')} /> : null}
    {page === 'templates' ? <TemplateLibraryPage onUseTemplate={() => setPage('today')} /> : null}
    {page === 'center' ? <CenterPage socialPostId={socialToView} onViewSocial={openSocial} onViewProduct={openProduct} onPreviewFeedback={preview => { setFeedbackPreview(preview); setPage('today') }} /> : null}
    {page === 'assistant' ? <AssistantPage models={settings.models} onConfigure={configure} onViewProduct={openProduct} /> : null}
    {page === 'ai' ? <AIPage models={settings.models} imageSeed={imageSeed} onConfigure={configure} onViewProduct={openProduct} onResearch={() => setPage('discovery')} onGenerateImage={openImageStudio} /> : null}
    {page === 'products' ? <ProductsPage openProductId={productToView} openSocialId={socialToView} onOpenPublish={id => { setSocialToView(id); setPage('center') }} onGenerateImage={openImageStudio} /> : null}
    {page === 'privacy' ? <PrivacyPage settings={settings} onManageCredentials={configure} /> : null}
    {page === 'settings' ? <SettingsPage settings={settings} initialSection={settingsSection} onSettingsChange={next => setStartup({ state: 'ready', settings: next })} /> : null}
  </AppShell>
}
