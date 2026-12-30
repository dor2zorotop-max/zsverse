import { ActionButton } from './GlassControls'
import { open } from '@tauri-apps/plugin-dialog'
import { Check, Database, FolderOpen, HardDrive, LoaderCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api, asAppError } from '../services/ipc'
import type { AppSettings, BootstrapStatus, Language, PathValidation } from '../types'
import { formatBytes } from '../utils/format'
import { useToast } from './ToastContext'

export function FirstRunWizard({
  bootstrap,
  onComplete,
}: {
  bootstrap: BootstrapStatus
  onComplete: (settings: AppSettings) => void
}) {
  const { t, i18n } = useTranslation()
  const { notify } = useToast()
  const [step, setStep] = useState(0)
  const [path, setPath] = useState(bootstrap.recommendedDataRoot ?? '')
  const [validation, setValidation] = useState<PathValidation | null>(null)
  const [initializing, setInitializing] = useState(false)
  const language = (i18n.language === 'en-US' ? 'en-US' : 'zh-CN') as Language

  useEffect(() => {
    void i18n.changeLanguage(bootstrap.language)
  }, [bootstrap.language, i18n])

  const validate = async (value: string) => {
    if (!value.trim()) {
      setValidation(null)
      return
    }
    try {
      setValidation(await api.validateDataRoot(value))
    } catch (error) {
      const parsed = asAppError(error)
      notify(t(parsed.messageKey), 'error')
    }
  }

  const browse = async () => {
    const selected = await open({ directory: true, multiple: false, defaultPath: path || undefined })
    if (typeof selected === 'string') {
      setPath(selected)
      await validate(selected)
    }
  }

  const initialize = async () => {
    setInitializing(true)
    try {
      const result = await api.validateDataRoot(path)
      setValidation(result)
      if (!result.valid) {
        notify(t(result.errorKey ?? 'errors.pathNotWritable'), 'error')
        return
      }
      const settings = await api.initializeApp(path, language)
      setStep(2)
      window.setTimeout(() => onComplete(settings), 350)
    } catch (error) {
      const parsed = asAppError(error)
      notify(`${t(parsed.messageKey)}${parsed.detail ? ` ${parsed.detail}` : ''}`, 'error')
    } finally {
      setInitializing(false)
    }
  }

  return (
    <main className="first-run">
      <section className="wizard-panel">
        <div className="wizard-progress" aria-label="Setup progress">
          {[t('firstRun.stepWelcome'), t('firstRun.stepStorage'), t('firstRun.stepInitialize')].map(
            (label, index) => (
              <div className={`wizard-step ${step >= index ? 'active' : ''}`} key={label}>
                <span>{step > index ? <Check size={14} /> : index + 1}</span>
                <small>{label}</small>
              </div>
            ),
          )}
        </div>

        {step === 0 ? (
          <div className="wizard-content wizard-welcome">
            <span className="wizard-hero-icon"><Database size={30} /></span>
            <h1>{t('firstRun.welcomeTitle')}</h1>
            <p>{t('firstRun.welcomeBody')}</p>
            <ActionButton className="button button-primary" type="button" onClick={() => setStep(1)}>
              {t('firstRun.start')}
            </ActionButton>
          </div>
        ) : null}

        {step === 1 ? (
          <div className="wizard-content">
            <span className="eyebrow"><HardDrive size={15} /> {t('firstRun.stepStorage')}</span>
            <h1>{t('firstRun.storageTitle')}</h1>
            <p>{t('firstRun.storageBody')}</p>
            <label className="field-label" htmlFor="data-root">{t('firstRun.pathLabel')}</label>
            <div className="path-picker">
              <input
                id="data-root"
                value={path}
                onChange={(event) => {
                  setPath(event.target.value)
                  setValidation(null)
                }}
                onBlur={() => void validate(path)}
                spellCheck={false}
              />
              <ActionButton className="button button-secondary" type="button" onClick={() => void browse()}>
                <FolderOpen size={16} /> {t('common.browse')}
              </ActionButton>
            </div>
            {bootstrap.recommendedDataRoot === path ? (
              <span className="field-hint">{t('firstRun.recommended')}</span>
            ) : null}
            {validation ? (
              <div className={`path-status ${validation.valid ? 'valid' : 'invalid'}`}>
                <span>{t('firstRun.spaceAvailable', { value: formatBytes(validation.availableBytes) })}</span>
                {validation.warnings.map((warning) => <span key={warning}>{t(warning)}</span>)}
                {validation.errorKey ? <span>{t(validation.errorKey)}</span> : null}
              </div>
            ) : null}
            <p className="privacy-note">{t('firstRun.privacy')}</p>
            <div className="wizard-actions">
              <ActionButton className="button button-primary" type="button" disabled={!path || initializing} onClick={() => void initialize()}>
                {initializing ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />}
                {initializing ? t('firstRun.initializing') : t('firstRun.confirmStart')}
              </ActionButton>
            </div>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="wizard-content wizard-welcome">
            <span className="wizard-hero-icon success"><Check size={30} /></span>
            <h1>{t('firstRun.ready')}</h1>
            <p>{path}</p>
          </div>
        ) : null}
      </section>
    </main>
  )
}
