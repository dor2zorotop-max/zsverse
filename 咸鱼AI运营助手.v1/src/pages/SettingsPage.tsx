import { ActionButton } from '../components/GlassControls'
import {label as uiLabel} from '../web/siteLocale'
import { open } from '@tauri-apps/plugin-dialog'
import { OpenFolderButton } from '../components/OpenFolderButton'
import {
  Braces,
  FolderCog,
  HardDrive,
  KeyRound,
  LoaderCircle,
  MonitorCog,
  Settings2,
  SlidersHorizontal,
} from 'lucide-react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { PageHeader } from '../components/PageHeader'
import { useToast } from '../components/ToastContext'
import { ProviderSettings } from '../features/providers/ProviderSettings'
import { api, asAppError } from '../services/ipc'
import type {
  AppSettings,
  Language,
  SettingsSection,
} from '../types'
import { formatBytes } from '../utils/format'
import { CreditsPanel } from '../features/billing/CreditsPanel'

const sections: Array<{ id: SettingsSection; key: string; icon: typeof Settings2 }> = [
  { id: 'general', key: 'settings.general', icon: Settings2 },
  { id: 'appearance', key: 'settings.appearance', icon: MonitorCog },
  { id: 'storage', key: 'settings.storage', icon: HardDrive },
  { id: 'api', key: 'm3.providers.title', icon: KeyRound },
  { id: 'platforms', key: 'settings.platforms', icon: SlidersHorizontal },
  { id: 'safety', key: 'settings.safety', icon: FolderCog },
  { id: 'advanced', key: 'settings.advanced', icon: Braces },
]

export function SettingsPage({
  settings,
  initialSection,
  onSettingsChange,
}: {
  settings: AppSettings
  initialSection: SettingsSection
  onSettingsChange: (settings: AppSettings) => void
}) {
  const { t } = useTranslation()
  const [section, setSection] = useState<SettingsSection>(initialSection)
  useEffect(() => setSection(initialSection), [initialSection])

  return (
    <div className="page settings-page">
      <PageHeader title={t('settings.title')} subtitle={t('settings.subtitle')} />
      <div className="settings-layout">
        <nav className="settings-nav" aria-label={t('settings.title')}>
          {sections.map(({ id, key, icon: Icon }) => <ActionButton className={section === id ? 'active' : ''} type="button" key={id} onClick={() => setSection(id)}><Icon size={16} /> {t(key)}</ActionButton>)}
        </nav>
        <section className="settings-content">
          {section === 'general' ? <GeneralSettings settings={settings} onSettingsChange={onSettingsChange} /> : null}
          {section === 'appearance' ? <AppearanceSettings /> : null}
          {section === 'storage' ? <StorageSettings settings={settings} onSettingsChange={onSettingsChange} /> : null}
          {section === 'api' ? <ApiSettings /> : null}
          {section === 'platforms' ? <PlatformSettings /> : null}
          {section === 'safety' ? <SafetySettings /> : null}
          {section === 'advanced' ? <AdvancedSettings settings={settings} /> : null}
        </section>
      </div>
    </div>
  )
}

function AppearanceSettings() {
  const { t } = useTranslation()
  const [theme, setTheme] = useState(() => localStorage.getItem('ux-theme') || 'system')
  const [skin, setSkin] = useState(() => localStorage.getItem('ux-skin') || 'white')
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.dataset.skin = skin
    localStorage.setItem('ux-theme', theme); localStorage.setItem('ux-skin', skin)
  }, [theme, skin])
  return <SettingSection title={t('settings.appearance')} description="选择明暗模式和界面配色，偏好会保存在本机。"><SettingCard><div className="setting-row"><div><strong>{t('settings.theme')}</strong><p>{t('settings.appearanceHint')}</p></div><select value={theme} onChange={event => setTheme(event.target.value)}><option value="system">{t('settings.themeSystem')}</option><option value="light">{t('settings.themeLight')}</option><option value="dark">{t('settings.themeDark')}</option></select></div><div className="setting-row"><div><strong>配色</strong></div><select value={skin} onChange={event => setSkin(event.target.value)}><option value="white">简洁白</option><option value="teal">青绿</option><option value="graphite">石墨</option><option value="midnight">深夜</option></select></div></SettingCard></SettingSection>
}

function SettingSection({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return <><div className="settings-heading"><h2>{title}</h2><p>{description}</p></div><div className="settings-stack">{children}</div></>
}

function SettingCard({ children }: { children: ReactNode }) {
  return <section className="setting-card">{children}</section>
}

function GeneralSettings({ settings, onSettingsChange }: { settings: AppSettings; onSettingsChange: (settings: AppSettings) => void }) {
  const { t, i18n } = useTranslation()
  const { notify } = useToast()
  const changeLanguage = async (language: Language) => {
    try {
      await api.setLanguage(language)
      await i18n.changeLanguage(language)
      onSettingsChange({ ...settings, language })
    } catch (error) { notify(t(asAppError(error).messageKey), 'error') }
  }
  return <SettingSection title={t('settings.general')} description={t('settings.languageHint')}><SettingCard><div className="setting-row"><div><strong>{t('settings.language')}</strong><p>{t('settings.languageHint')}</p></div><select value={settings.language} onChange={(event) => void changeLanguage(event.target.value as Language)}><option value="zh-CN">简体中文</option><option value="en-US">English</option></select></div></SettingCard><SettingCard><CreditsPanel /></SettingCard></SettingSection>
}

function StorageSettings({ settings, onSettingsChange }: { settings: AppSettings; onSettingsChange: (settings: AppSettings) => void }) {
  const { t } = useTranslation()
  const { notify } = useToast()
  const [destination, setDestination] = useState('')
  const [migrating, setMigrating] = useState(false)
  const [templatePath, setTemplatePath] = useState(() => localStorage.getItem('templates-path') || `${settings.dataRoot}\\templates`)
  const [templatePreview, setTemplatePreview] = useState<{ currentPath: string; destination: string; availableBytes: number; requiredBytes: number; fileCount: number; verified: boolean } | null>(null)
  useEffect(() => { void api.getTemplateStoragePath().then(path => { setTemplatePath(path); localStorage.setItem('templates-path', path) }).catch(() => undefined) }, [])
  const browse = async () => {
    const selected = await open({ directory: true, multiple: false, defaultPath: settings.dataRoot })
    if (typeof selected === 'string') setDestination(selected)
  }
  const browseTemplatePath = async () => {
    const selected = await open({ directory: true, multiple: false, defaultPath: templatePath || `${settings.dataRoot}\\templates` })
    if (typeof selected === 'string') setTemplatePath(selected)
  }
  const migrate = async () => {
    if (!destination) return
    setMigrating(true)
    try {
      const result = await api.migrateDataRoot(destination)
      const refreshed = await api.getSettings()
      onSettingsChange(refreshed)
      setDestination('')
      notify(t('settings.migrationSuccess', { path: result.oldRootRetained }), 'success')
    } catch (error) { notify(t(asAppError(error).messageKey), 'error') }
    finally { setMigrating(false) }
  }
  const previewTemplates = async () => { if (!templatePath) return; try { setTemplatePreview(await api.previewTemplateStorage(templatePath)) } catch (error) { notify(t(asAppError(error).messageKey), 'error') } }
  const migrateTemplates = async () => { if (!templatePath) return; setMigrating(true); try { const result = await api.migrateTemplateStorage(templatePath); setTemplatePreview(result); localStorage.setItem('templates-path', templatePath); notify('模板路径迁移并校验完成', 'success') } catch (error) { notify(t(asAppError(error).messageKey), 'error') } finally { setMigrating(false) } }
  const rollbackTemplates = async () => { setMigrating(true); try { const path = await api.rollbackTemplateStorage(); setTemplatePath(path); localStorage.setItem('templates-path', path); notify('模板路径已回滚', 'success') } catch (error) { notify(t(asAppError(error).messageKey), 'error') } finally { setMigrating(false) } }
  const paths = [
    [t('settings.managedAssets'), settings.assetPath], ['导出位置', `${settings.dataRoot}\\exports`], ['浏览器数据位置', settings.browserProfilePath],
  ]
  return <SettingSection title={t('settings.storage')} description={t('firstRun.storageBody')}>
    <SettingCard><div className="setting-row"><div><strong>{t('settings.currentDataRoot')}</strong><code>{settings.dataRoot}</code></div><OpenFolderButton path={settings.dataRoot} /></div><div className="storage-metrics"><span><small>{t('settings.dataUsage')}</small><strong>{formatBytes(settings.dataSizeBytes)}</strong></span><span><small>{t('settings.freeSpace')}</small><strong>{formatBytes(settings.freeSpaceBytes)}</strong></span></div></SettingCard>
    <SettingCard><strong>{t('settings.changeStorage')}</strong><p>{t('settings.migrationWarning')}</p><div className="path-picker"><input value={destination} onChange={(event) => setDestination(event.target.value)} placeholder={t('settings.migrationDestination')} /><ActionButton className="button button-secondary" type="button" onClick={() => void browse()}><FolderCog size={16} /> {t('common.browse')}</ActionButton></div>{destination ? <div className="migration-confirm"><span>{destination}</span><ActionButton className="button button-primary" type="button" disabled={migrating} onClick={() => void migrate()}>{migrating ? <LoaderCircle className="spin" size={16} /> : <HardDrive size={16} />}{t('settings.startMigration')}</ActionButton></div> : null}</SettingCard>
    <SettingCard><strong>{t('settings.directoryPurpose')}</strong><div className="detail-list">{paths.map(([label, value]) => <div key={label}><span>{label}</span><code>{value}</code><OpenFolderButton path={value!} /></div>)}</div></SettingCard>
    <SettingCard><strong>模板存储路径</strong><OpenFolderButton path={templatePath} /><p>默认位于数据根目录的 templates。迁移前先预览空间和文件数量，复制后逐文件校验。</p><div className="path-picker"><input value={templatePath} onChange={event => { setTemplatePath(event.target.value); localStorage.setItem('templates-path', event.target.value) }} placeholder="D:\\咸鱼AI运营助手数据\\templates" /><ActionButton className="button button-secondary" type="button" onClick={() => void browseTemplatePath()}>选择路径</ActionButton></div><div className="inline-actions"><ActionButton className="button button-secondary" type="button" disabled={!templatePath} onClick={() => void previewTemplates()}>预览迁移</ActionButton><ActionButton className="button button-primary" type="button" disabled={!templatePreview || migrating} onClick={() => void migrateTemplates()}>复制并切换</ActionButton><ActionButton className="button button-secondary" type="button" disabled={migrating} onClick={() => void rollbackTemplates()}>回滚到上一路径</ActionButton></div>{templatePreview ? <p className="field-hint">文件 {templatePreview.fileCount} 个 · 需要 {formatBytes(templatePreview.requiredBytes)} · 可用 {formatBytes(templatePreview.availableBytes)} · {templatePreview.verified ? '已校验' : '待迁移'}</p> : null}</SettingCard>
  </SettingSection>
}

function ApiSettings() {
  return <ProviderSettings />
}

function PlatformSettings() {
  const { t } = useTranslation()
  const { notify } = useToast()
  const [statuses, setStatuses] = useState<Array<{ id: string; state: string }>>([])
  const [checking, setChecking] = useState(false)
  const refresh = useCallback(async () => { setChecking(true); try { setStatuses(await api.detectPlatformStatus()) } catch (error) { notify(t(asAppError(error).messageKey), 'error') } finally { setChecking(false) } }, [notify, t])
  useEffect(() => { void refresh() }, [refresh])
  return <SettingSection title={uiLabel("平台与数据源")} description="保留独立浏览器登录；状态以当前页面检测为准。"><SettingCard><div className="detail-list">{[['qianfan', '小红书千帆'], ['xiaohongshu', '小红书'], ['xianyu', '闲鱼']].map(([id, title]) => <div key={id}><span>{title}</span><strong>{checking ? '正在检测' : statuses.find(item => item.id === id)?.state === 'authenticated' ? uiLabel("已登录") : statuses.find(item => item.id === id)?.state === 'auth_required' ? uiLabel("未登录") : '打开平台后可检测登录状态'}</strong><ActionButton className="text-button" disabled={checking} onClick={() => void refresh()}>重新验证</ActionButton><ActionButton className="text-button" onClick={() => void api.openPlatform(id!).catch(error => notify(t(asAppError(error).messageKey), 'error'))}>打开平台</ActionButton></div>)}</div></SettingCard></SettingSection>
}

function SafetySettings() {
  return <SettingSection title={uiLabel("发布安全")} description="发布前必须人工确认，应用不会替你提交最终发布。"><SettingCard><div className="detail-list"><div><span>{uiLabel("闲鱼")}</span><strong>最终提交始终由你确认</strong></div><div><span>{uiLabel("小红书")}</span><strong>仅支持人工发布</strong></div><div><span>自动发布</span><strong>已关闭</strong></div></div></SettingCard></SettingSection>
}

function AdvancedSettings({ settings }: { settings: AppSettings }) {
  const { t } = useTranslation()
  return <SettingSection title={t('settings.advanced')} description={t('settings.diagnostics')}><SettingCard><div className="detail-list"><div><span>{t('settings.appVersion')}</span><strong>{settings.appVersion}</strong></div><div><span>{t('settings.schemaVersion')}</span><strong>{settings.schemaVersion}</strong></div><div><span>{t('settings.dataRoot')}</span><code>{settings.dataRoot}</code></div><div><span>{t('settings.logDirectory')}</span><code>{settings.logPath}</code></div></div><OpenFolderButton path={settings.logPath} label={t('settings.openLogs')} /></SettingCard></SettingSection>
}
