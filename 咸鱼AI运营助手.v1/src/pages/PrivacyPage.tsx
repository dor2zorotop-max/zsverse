import { ActionButton } from '../components/GlassControls'
import { FolderOpen, KeyRound, ShieldCheck } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PageHeader } from '../components/PageHeader'
import { useToast } from '../components/ToastContext'
import { api, asAppError } from '../services/ipc'
import type { AppSettings, ProviderChannel } from '../types'

const sections = [
  'overview',
  'local',
  'credentials',
  'providers',
  'discovery',
  'research',
  'text',
  'images',
  'chat',
  'logs',
  'deletion',
  'backup',
  'network',
  'sensitive',
  'changes',
] as const

export function PrivacyPage({ settings, onManageCredentials }: { settings: AppSettings; onManageCredentials: () => void }) {
  const { t } = useTranslation()
  const { notify } = useToast()
  const [channels, setChannels] = useState<ProviderChannel[]>([])

  useEffect(() => {
    let active = true
    void api.listProviderChannels()
      .then(async (result) => {
        const configured = await Promise.all(result.map(async channel => (await api.providerCredentialStatus(channel.id)).configured ? channel : null))
        if (active) setChannels(configured.filter((channel): channel is ProviderChannel => channel !== null))
      })
      .catch((error) => { if (active) notify(t(asAppError(error).messageKey), 'error') })
    return () => { active = false }
  }, [notify, t])

  const providers = useMemo(
    () => [...new Set(channels.filter((channel) => channel.isEnabled).map((channel) => channel.displayName))].join(', '),
    [channels],
  )

  const openDirectory = async (path: string) => {
    try { await api.openLocalFolder(path) }
    catch (error) { notify(t(asAppError(error).messageKey), 'error') }
  }

  return <div className="page privacy-page">
    <PageHeader title={t('privacy.title')} subtitle={t('privacy.subtitle')} />
    <div className="privacy-actions">
      <ActionButton className="button button-secondary" type="button" onClick={() => void openDirectory(settings.dataRoot)}><FolderOpen size={16} />{t('privacy.openData')}</ActionButton>
      <ActionButton className="button button-secondary" type="button" onClick={() => void openDirectory(settings.logPath)}><FolderOpen size={16} />{t('privacy.openLogs')}</ActionButton>
      <ActionButton className="button button-primary" type="button" onClick={onManageCredentials}><KeyRound size={16} />{t('privacy.manageCredentials')}</ActionButton>
    </div>
    <section className="privacy-summary" aria-label={t('privacy.title')}>
      <ShieldCheck size={22} />
      <div><span>{t('privacy.currentDataRoot')}</span><code>{settings.dataRoot}</code></div>
      <div><span>{t('privacy.currentProviders')}</span><strong>{providers || t('common.notConfigured')}</strong></div>
      <small>{t('privacy.updated', { version: settings.appVersion })}</small>
    </section>
    <div className="privacy-sections">{sections.map((section) => <section key={section}>
        <h2>{t(`privacy.sections.${section}.title`)}</h2>
        <p>{t(`privacy.sections.${section}.body`)}</p>
      </section>)}</div>

  </div>
}
