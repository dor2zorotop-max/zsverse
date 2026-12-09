import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsPage } from './SettingsPage'
import type { AppSettings } from '../types'

const mocks = vi.hoisted(() => ({ notify: vi.fn() }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { changeLanguage: vi.fn() } }) }))
vi.mock('../components/ToastContext', () => ({ useToast: () => ({ notify: mocks.notify }) }))
vi.mock('../services/ipc', () => ({ api: {}, asAppError: (error: unknown) => error }))
vi.mock('../features/providers/ProviderSettings', () => ({ ProviderSettings: () => <div>provider settings</div> }))
vi.mock('@tauri-apps/plugin-autostart', () => ({ disable: vi.fn(), enable: vi.fn(), isEnabled: vi.fn() }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }))
vi.mock('@tauri-apps/plugin-opener', () => ({ openPath: vi.fn() }))

const settings: AppSettings = {
  language: 'zh-CN', dataRoot: 'D:\\BusinessData', databasePath: 'D:\\BusinessData\\database\\xianyu-ai.db', assetPath: 'D:\\BusinessData\\assets', generatedPath: 'D:\\BusinessData\\generated', browserProfilePath: 'D:\\BusinessData\\browser', browserBinariesPath: 'D:\\BusinessData\\browser\\browsers', logPath: 'D:\\BusinessData\\logs', backupPath: 'D:\\BusinessData\\backups', dataSizeBytes: 100, freeSpaceBytes: 1000, schemaVersion: 18, appVersion: '0.9.0', models: { operationsModel: 'text', advancedModel: 'advanced', imageModel: 'image' }, launchMinimized: false, defaultResearchChannelId: null,
}

describe('Settings appearance controls', () => {
  beforeEach(() => { localStorage.clear(); document.documentElement.removeAttribute('data-theme'); document.documentElement.removeAttribute('data-skin'); document.documentElement.removeAttribute('data-density'); document.documentElement.removeAttribute('data-font-size') })

  it('persists theme and skin as design tokens', () => {
    render(<SettingsPage settings={settings} initialSection="appearance" onSettingsChange={vi.fn()} />)
    const controls = screen.getAllByRole('combobox')
    fireEvent.change(controls[0]!, { target: { value: 'dark' } })
    fireEvent.change(controls[1]!, { target: { value: 'teal' } })
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.dataset.skin).toBe('teal')
    expect(document.documentElement.dataset.density).toBeUndefined()
    expect(document.documentElement.dataset.fontSize).toBeUndefined()
    expect(localStorage.getItem('ux-skin')).toBe('teal')
  })

  it('exposes the complete settings navigation', () => {
    render(<SettingsPage settings={settings} initialSection="general" onSettingsChange={vi.fn()} />)
    for (const key of ['settings.general', 'settings.appearance', 'settings.storage', 'm3.providers.title', 'settings.platforms', 'settings.safety', 'settings.advanced']) expect(screen.getByRole('button', { name: key })).toBeInTheDocument()
  })
})
