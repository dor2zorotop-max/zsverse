import { ActionButton } from '../../components/GlassControls'
import { Eye, EyeOff, ImageIcon, KeyRound, LoaderCircle, Plus, Save, ShieldCheck, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from '../../components/Modal'
import { ChannelRuntimeStatus } from '../../components/ChannelRuntimeStatus'
import { ImageVerificationStatus } from './ImageVerificationStatus'
import { useToast } from '../../components/ToastContext'
import { api, asAppError } from '../../services/ipc'
import type { CredentialStatus, ProviderChannel, ProviderChannelInput, ProviderChannelTemplate } from '../../types'

const emptyCredential: CredentialStatus = { configured: false, maskedPreview: null }

export function ProviderSettings() {
  const { t } = useTranslation()
  const { notify } = useToast()
  const [channels, setChannels] = useState<ProviderChannel[]>([])
  const [templates, setTemplates] = useState<ProviderChannelTemplate[]>([])
  const [credentials, setCredentials] = useState<Record<string, CredentialStatus>>({})
  const [templateId, setTemplateId] = useState('')
  const [editing, setEditing] = useState<ProviderChannelInput | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ProviderChannel | null>(null)
  const [deleteCredential, setDeleteCredential] = useState(true)
  const [apiKey, setApiKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [researchTest, setResearchTest] = useState<ProviderChannel | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const [nextChannels, nextTemplates] = await Promise.all([
        api.listProviderChannels(),
        api.listProviderChannelTemplates(),
      ])
      setChannels(nextChannels)
      setTemplates(nextTemplates.filter(item => item.channel.role === 'text' && item.channel.providerFamily !== 'gemini_official'))
      if (!templateId && nextTemplates.find(item => item.channel.role === 'text')) setTemplateId(nextTemplates.find(item => item.channel.role === 'text')!.id)
      const entries = await Promise.all(nextChannels.map(async (channel) => [
        channel.id,
        await api.providerCredentialStatus(channel.id),
      ] as const))
      setCredentials(Object.fromEntries(entries))
    } catch (error) {
      notify(t(asAppError(error).messageKey), 'error')
    }
  }, [notify, t, templateId])

  useEffect(() => { void load() }, [load])

  const defaultChannel = channels.find((channel) => channel.isDefault && channel.role === 'text')

  const setUnifiedDefault = async (id: string) => {
    const selected = channels.find((channel) => channel.id === id)
    if (!selected) return
    setBusy(`default:${id}`)
    try {
      // The backend persists one AI default; image verification never gates it.
      await api.setDefaultProviderChannel(selected.id)
      await load()
      notify(t('m3.providers.defaultSaved'), 'success')
    } catch (error) { notify(t(asAppError(error).messageKey), 'error') }
    finally { setBusy(null) }
  }

  const create = () => {
    const template = templates.find(item => item.id === templateId)
    if (!template) return
    setEditing({ ...template.channel, id: null, isEnabled: true, channelKind: 'custom', presetId: null,
      capabilities: { ...template.channel.capabilities, verification: 'custom_unverified' } })
    setApiKey('')
  }

  const save = async (testConnection = false) => {
    if (!editing) return
    if (!editing.id && !apiKey.trim()) { notify(t('fresh.required'), 'error'); return }
    setBusy('save')
    try {
      const saved = await api.saveProviderChannel(editing)
      // Keep the generated identity on a failed credential write/test so retry
      // cannot create another channel or touch a legacy credential reference.
      setEditing(toInput(saved))
      if (apiKey.trim()) await api.saveProviderCredential(saved.id, apiKey)
      setApiKey('')
      if (testConnection) await api.testProviderChannel(saved.id)
      notify(t('m3.providers.channelSaved'), 'success')
      setEditing(null)
    } catch (error) { notify(providerErrorMessage(error, t), 'error') }
    finally { setBusy(null); await load() }
  }

  const saveKey = async () => {
    if (!editing?.id || !apiKey.trim()) return
    setBusy('credential')
    try {
      const status = await api.saveProviderCredential(editing.id, apiKey)
      setCredentials((current) => ({ ...current, [editing.id!]: status }))
      setApiKey('')
      await load()
      notify(t('m3.providers.keySaved'), 'success')
    } catch (error) {
      notify(t(asAppError(error).messageKey), 'error')
    } finally {
      setBusy(null)
    }
  }

  const removeKey = async () => {
    if (!editing?.id) return
    setBusy('credential')
    try {
      const status = await api.deleteProviderCredential(editing.id)
      setCredentials((current) => ({ ...current, [editing.id!]: status }))
      await load()
      notify(t('m3.providers.keyDeleted'), 'success')
    } catch (error) {
      notify(t(asAppError(error).messageKey), 'error')
    } finally {
      setBusy(null)
    }
  }

  const test = async (channel: ProviderChannel) => {
    setBusy(`test:${channel.id}`)
    try {
      if (channel.role === 'research') await api.validateResearchChannel(channel.id)
      else await api.testProviderChannel(channel.id)
      notify(t(channel.role === 'research' ? 'research.configurationValid' : channel.role === 'image' ? 'm3.providers.configurationValid' : 'm3.providers.connectionSuccess'), 'success')
    } catch (error) {
      notify(providerErrorMessage(error, t), 'error')
    } finally {
      setBusy(null); await load()
    }
  }

  const testResearch = async () => {
    if (!researchTest) return
    const id = researchTest.id
    setResearchTest(null)
    setBusy('research:' + id)
    try { await api.testResearchChannelLive(id, true); notify(t('research.verified'), 'success') }
    catch (error) { notify(providerErrorMessage(error, t), 'error') }
    finally { setBusy(null); await load() }
  }
  const testRealImage = async (id: string) => {
    setBusy(`real-test:${id}`)
    try {
      await api.testImageGeneration(id)
      notify(t('m3.providers.realImageTestSuccess'), 'success')
    } catch (error) {
      notify(providerErrorMessage(error, t), 'error')
    } finally {
      setBusy(null)
      await load()
    }
  }

  const remove = async () => {
    if (!deleteTarget) return
    setBusy('delete')
    try {
      await api.deleteProviderChannel(deleteTarget.id, deleteCredential)
      setDeleteTarget(null)
      await load()
      notify(t('m3.providers.channelDeleted'), 'success')
    } catch (error) {
      notify(t(asAppError(error).messageKey), 'error')
    } finally {
      setBusy(null)
    }
  }

  const copyCustom = async (id: string) => {
    setBusy(`copy:${id}`)
    try {
      const channel = await api.copyProviderChannelAsCustom(id)
      await load()
      setEditing(toInput(channel))
      setApiKey('')
      notify(t('m3.providers.copyCustomSuccess'), 'success')
    } catch (error) {
      notify(t(asAppError(error).messageKey), 'error')
    } finally { setBusy(null) }
  }

  return (
    <>
      <div className="settings-heading"><h2>{t('m3.providers.title')}</h2><p>{t('m3.providers.subtitle')}</p></div>
      <div className="settings-stack provider-settings">
        {channels.length === 0 ? <section className="setting-card"><h3>{t('fresh.empty')}</h3><p>{t('fresh.hint')}</p></section> : <section className="setting-card unified-default-channel"><label><span>默认 AI 通道</span><select value={defaultChannel?.id ?? ''} disabled={busy !== null} onChange={(event) => void setUnifiedDefault(event.target.value)}><option value="">未选择 AI 通道</option>{channels.filter(channel => channel.role === 'text' && channel.isEnabled).map(channel => <option value={channel.id} key={channel.id}>{channel.displayName} · {familyLabel(channel.providerFamily)}</option>)}</select></label><p>对话、联网和图片能力会分别检测；单项能力失败不会让整条通道不可用。</p></section>}

        <section className="setting-card provider-create-row">
          <div><strong>添加 AI 通道</strong><p>配置一次连接后，系统会按能力自动使用对话、联网和图片服务。</p></div>
          <div className="inline-actions">
            <select value={templateId} onChange={(event) => setTemplateId(event.target.value)}>
              {templates.map((template) => <option value={template.id} key={template.id}>{templateLabel(template)}</option>)}
            </select>
            <ActionButton className="button button-primary" type="button" disabled={busy !== null || !templateId} onClick={() => void create()}>
              {busy === 'create' ? <LoaderCircle className="spin" size={16} /> : <Plus size={16} />}{t('m3.providers.create')}
            </ActionButton>
          </div>
        </section>

        <div className="provider-list">
          {channels.filter(channel => channel.role === 'text' || !channels.some(other => other.role === 'text' && other.baseUrl === channel.baseUrl && other.providerFamily === channel.providerFamily)).map((channel) => {
            const credential = credentials[channel.id] ?? emptyCredential
            const related = channels.filter(other => other.baseUrl === channel.baseUrl && other.providerFamily === channel.providerFamily)
            const image = related.find(other => other.role === 'image')
            return <article className="provider-channel" key={channel.id}>
              {(() => {
                const researchCapability = channel.capabilities.supportsWebSearch ? channel : null
                const imageCapability = image ?? (channel.capabilities.supportsImageGeneration ? channel : null)
                return <>
              <div className="provider-channel-main">
                <div className="provider-title-row"><strong>{channel.displayName}</strong>{channel.isDefault && credentials[channel.id]?.configured ? <span className="status status-active">默认 AI 通道</span> : null}</div>
                <p>{channel.baseUrl}</p>
                <div className="provider-meta"><span>{familyLabel(channel.providerFamily)}</span><span>{channel.defaultModel}</span></div>
                <div className="capability-list"><span>{channel.capabilities.supportsStructuredText ? '已配置' : '不支持'} 对话</span><span className={researchCapability?.capabilities.researchCapabilityStatus === 'verified' ? '' : 'is-muted'}>{researchCapability?.capabilities.researchCapabilityStatus === 'verified' ? '✓' : '—'} 联网</span><span className={imageCapability?.capabilities.lastTestStatus === 'failed' ? 'is-muted' : ''}>{imageCapability?.capabilities.lastTestStatus === 'failed' ? '×' : imageCapability?.capabilities.supportsImageGeneration ? '✓' : '—'} 图片{imageCapability?.capabilities.lastTestStatus === 'failed' ? '能力当前不可用' : ''}</span></div>
                <ChannelRuntimeStatus channel={channel} />{image ? <><ImageVerificationStatus channel={image} credential={credentials[image.id] ?? credential} /><ChannelRuntimeStatus channel={image} /></> : null}
              </div>
              <div className="provider-state"><span className={`status ${channel.isEnabled ? 'status-active' : 'status-draft'}`}>{channel.isEnabled ? t('common.enabled') : t('common.disabled')}</span><span className={`status ${credential.configured ? 'status-active' : 'status-draft'}`}>{credential.configured ? credential.maskedPreview : t('common.notConfigured')}</span></div>
              <div className="provider-actions">
                <ActionButton className="button button-secondary" type="button" disabled={(channel.role === 'text' && !credential.configured) || busy !== null} onClick={() => void test(channel)}>{busy === `test:${channel.id}` ? <LoaderCircle className="spin" size={16} /> : <ShieldCheck size={16} />}{t(channel.role === 'research' ? 'research.validateConfig' : channel.role === 'image' ? 'm3.providers.validateImageConfig' : 'settings.testConnection')}</ActionButton>
                {channel.capabilities.supportsWebSearch ? <ActionButton className="button button-secondary" type="button" disabled={!credential.configured || busy !== null || !channel.isEnabled} onClick={() => setResearchTest(channel)}>{t('research.liveTest')}</ActionButton> : null}
                {channel.role === 'image' ? <ActionButton className="button button-secondary" type="button" disabled={!credential.configured || busy !== null} onClick={() => void testRealImage(channel.id)}>{busy === `real-test:${channel.id}` ? <LoaderCircle className="spin" size={16} /> : <ImageIcon size={16} />}{t('m3.providers.realImageTest')}</ActionButton> : null}
                <ActionButton className="button button-secondary" type="button" onClick={() => { setEditing(toInput(channel)); setApiKey('') }}><KeyRound size={16} />{t('common.edit')}</ActionButton>
                {channel.channelKind === 'preset' ? <ActionButton className="button button-secondary" type="button" disabled={busy !== null} onClick={() => void copyCustom(channel.id)}>{t('m3.providers.copyCustom')}</ActionButton> : null}
                <ActionButton className="icon-button danger" type="button" disabled={busy !== null} title={t('common.delete')} onClick={() => setDeleteTarget(channel)}><Trash2 size={16} /></ActionButton>
              </div>
              </>})()}
            </article>
          })}
        </div>
        <p>{t('fresh.connectionOnly')}</p><p className="privacy-note">{t('m3.providers.securityNote')}</p>
      </div>

      {editing ? <Modal title={t('m3.providers.editChannel')} onClose={() => { setEditing(null); setApiKey('') }} footer={<><ActionButton className="button button-secondary" type="button" onClick={() => { setEditing(null); setApiKey('') }}>{t('common.cancel')}</ActionButton>{editing.id ? <ActionButton className="button button-secondary" disabled={busy !== null} onClick={() => void save()}>{t('common.save')}</ActionButton> : null}<ActionButton className="button button-primary" disabled={busy !== null} onClick={() => void save(true)}><Save size={16} />{t('fresh.saveTest')}</ActionButton></>}>
        <div className="channel-editor">
          <div className="form-grid compact-form">
            <label><span>{t('m3.providers.displayName')}</span><input value={editing.displayName} onChange={event => setEditing({ ...editing, displayName: event.target.value })} /></label>
            <label><span>服务类型</span><select disabled={Boolean(editing.id)} value={templateId} onChange={event => { setTemplateId(event.target.value); const template = templates.find(item => item.id === event.target.value); if (template) setEditing({ ...template.channel, id: null, isEnabled: true, channelKind: 'custom', presetId: null, capabilities: { ...template.channel.capabilities, verification: 'custom_unverified' } }) }}>{templates.map(item => <option key={item.id} value={item.id}>{templateLabel(item)}</option>)}</select></label>
            <label className="field-wide"><span>{t('m3.providers.baseUrl')}</span><input value={editing.baseUrl} disabled={isPreset(editing)} onChange={event => setEditing({ ...editing, baseUrl: event.target.value })} /></label>
            <label><span>{t('m3.providers.defaultModel')}</span><input value={editing.defaultModel} disabled={isPreset(editing) && editing.role !== 'research'} onChange={event => setEditing({ ...editing, defaultModel: event.target.value })} /></label>
          </div>
          <label className="checkbox-line"><input type="checkbox" disabled={isPreset(editing)} checked={editing.capabilities.supportsWebSearch} onChange={event => setEditing({ ...editing, capabilities: { ...editing.capabilities, supportsWebSearch: event.target.checked, researchProtocol: event.target.checked ? 'responses_web_search' : null } })} />{t('fresh.webCapability')}</label>
          <label>{t('settings.apiKey')}<div className="secret-input"><input type={showKey ? 'text' : 'password'} value={apiKey} autoComplete="off" spellCheck={false} placeholder={editing.id ? credentials[editing.id]?.maskedPreview ?? t('m3.providers.keyPlaceholder') : t('m3.providers.keyPlaceholder')} onChange={event => setApiKey(event.target.value)} /><ActionButton className="icon-button" title={t(showKey ? 'settings.hideKey' : 'settings.showKey')} onClick={() => setShowKey(!showKey)}>{showKey ? <EyeOff size={16} /> : <Eye size={16} />}</ActionButton></div></label>
          <details><summary>{t('fresh.advanced')}</summary><div className="form-grid">
            <label><span>{t('m3.providers.textEndpoint')}</span><input value={editing.textEndpointPath ?? ''} disabled={isPreset(editing)} onChange={event => setEditing({ ...editing, textEndpointPath: event.target.value })} /></label>
            <label><span>{t('m3.providers.apiProtocol')}</span><select value={editing.config.apiProtocol ?? 'responses'} disabled={isPreset(editing)} onChange={event => setEditing({ ...editing, config: { ...editing.config, apiProtocol: event.target.value } })}><option value="responses">Responses API</option><option value="chat_completions">Chat Completions API</option></select></label>
            <label><span>{t('m3.providers.testPath')}</span><input value={editing.config.connectionTestPath ?? ''} onChange={event => setEditing({ ...editing, config: { ...editing.config, connectionTestPath: event.target.value || null } })} /></label>
          </div>{editing.id ? <div className="inline-actions"><ActionButton className="button button-secondary" disabled={!apiKey.trim() || busy !== null} onClick={() => void saveKey()}>{t('settings.saveKey')}</ActionButton>{credentials[editing.id]?.configured ? <ActionButton className="button button-danger" disabled={busy !== null} onClick={() => void removeKey()}>{t('settings.deleteKey')}</ActionButton> : null}</div> : null}</details>
        </div>
      </Modal> : null}

      {researchTest ? <Modal title={t('research.liveTest')} onClose={() => setResearchTest(null)} footer={<><ActionButton className="button button-secondary" onClick={() => setResearchTest(null)}>{t('common.cancel')}</ActionButton><ActionButton className="button button-primary" onClick={() => void testResearch()}>{t('research.confirm')}</ActionButton></>}><p>{researchTest.displayName} · {researchTest.defaultModel}</p><p>{t('research.costNotice')}</p><p>{t('research.unverifiedNotice')}</p></Modal> : null}
      {deleteTarget ? <Modal title={t('m3.providers.deleteTitle')} onClose={() => setDeleteTarget(null)} footer={<><ActionButton className="button button-secondary" type="button" onClick={() => setDeleteTarget(null)}>{t('common.cancel')}</ActionButton><ActionButton className="button button-danger" type="button" disabled={busy !== null} onClick={() => void remove()}><Trash2 size={16} />{t('common.delete')}</ActionButton></>}><p>{t('m3.providers.deleteConfirm', { name: deleteTarget.displayName })}</p><label className="checkbox-line"><input type="checkbox" checked={deleteCredential} onChange={() => setDeleteCredential(!deleteCredential)} />{t('m3.providers.deleteCredential')}</label></Modal> : null}
    </>
  )
}

function toInput(channel: ProviderChannel): ProviderChannelInput {
  const { isDefault: _isDefault, createdAt: _createdAt, updatedAt: _updatedAt, runtimeStatus: _runtimeStatus, ...input } = channel
  return input
}

function familyLabel(family: ProviderChannel['providerFamily']) {
  return family === 'dasein_ai' ? 'DaseinAI' : family === 'openai_official' ? 'OpenAI Official' : family === 'gemini_official' ? 'Gemini Official' : 'OpenAI-Compatible'
}

function templateLabel(template: ProviderChannelTemplate) {
  const name = template.displayName.toLowerCase()
  if (name.includes('dasein')) return 'DaseinAI'
  if (name.includes('openai official') || name.includes('openai 官方')) return 'OpenAI Official'
  if (name.includes('gemini')) return 'Gemini'
  return 'OpenAI Compatible'
}

function isPreset(channel: ProviderChannelInput): boolean {
  return channel.channelKind === 'preset' || Boolean(channel.id && channel.id.startsWith('openai-official'))
}

function providerErrorMessage(error: unknown, t: (key: string) => string) {
  const parsed = asAppError(error)
  const requestId = parsed.detail?.match(/request id:\s*([^\s;]+)/i)?.[1]
  return requestId
    ? `${t(parsed.messageKey)} ${t('m3.providers.requestId')}: ${requestId}`
    : t(parsed.messageKey)
}
