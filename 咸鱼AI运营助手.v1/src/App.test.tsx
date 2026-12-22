import { act, render, screen, waitFor } from '@testing-library/react'
import { useCallback, useMemo, useRef, useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { AI_CHANNELS_CHANGED } from './services/channelEvents'

const mocks = vi.hoisted(() => ({
  bootstrapStatus: vi.fn(),
  getSettings: vi.fn(),
  changeLanguage: vi.fn(),
  initialLanguage: 'zh-CN',
  notify: vi.fn(),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => {
    const [language, setLanguage] = useState(mocks.initialLanguage)
    const languageRef = useRef(language)
    languageRef.current = language
    const t = useCallback((key: string) => {
      void language
      return key
    }, [language])
    const i18n = useMemo(
      () => ({
        get resolvedLanguage() {
          return languageRef.current
        },
        changeLanguage: async (nextLanguage: string) => {
          mocks.changeLanguage(nextLanguage)
          setLanguage(nextLanguage)
        },
        t: (key: string) => key,
      }),
      [],
    )
    return { i18n, t }
  },
}))

vi.mock('./components/FirstRunWizard', () => ({
  FirstRunWizard: () => <div>first-run-ready</div>,
}))

vi.mock('./components/ToastContext', () => ({
  useToast: () => ({ notify: mocks.notify }),
}))

vi.mock('./services/ipc', () => ({
  api: {
    bootstrapStatus: mocks.bootstrapStatus,
    getSettings: mocks.getSettings,
  },
  asAppError: (error: unknown) => error,
}))

vi.mock('./components/AppShell', () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }))
vi.mock('./pages/UXWorkspaces', () => ({ DiscoveryPage: () => <div>discovery-ready</div> }))

describe('App startup', () => {
  beforeEach(() => {
    mocks.bootstrapStatus.mockReset()
    mocks.getSettings.mockReset()
    mocks.changeLanguage.mockReset()
    mocks.notify.mockReset()
    mocks.initialLanguage = 'zh-CN'
    mocks.bootstrapStatus.mockResolvedValue({
      dataRoot: null,
      firstRunComplete: false,
      language: 'zh-CN',
      recommendedDataRoot: 'D:\\咸鱼AI运营助手数据',
      startupErrorKey: null,
    })
  })

  it('enters first run without changing an already matching language', async () => {
    render(<App />)

    expect(await screen.findByText('first-run-ready')).toBeInTheDocument()
    expect(mocks.changeLanguage).not.toHaveBeenCalled()
    expect(mocks.bootstrapStatus).toHaveBeenCalledTimes(1)
  })

  it('finishes startup when restoring a different persisted language', async () => {
    mocks.initialLanguage = 'en-US'

    render(<App />)

    expect(await screen.findByText('first-run-ready')).toBeInTheDocument()
    await waitFor(() => expect(mocks.changeLanguage).toHaveBeenCalledWith('zh-CN'))
    expect(mocks.bootstrapStatus).toHaveBeenCalledTimes(1)
  })
  it('refreshes app-level settings after a channel mutation without restarting', async () => {
    mocks.bootstrapStatus.mockResolvedValue({ firstRunComplete: true, language: 'zh-CN' })
    mocks.getSettings.mockResolvedValue({ models: { operationsModel: 'initial' } })
    render(<App />)
    await screen.findByText('discovery-ready')
    expect(mocks.getSettings).toHaveBeenCalledTimes(1)
    mocks.getSettings.mockResolvedValue({ models: { operationsModel: 'saved-model' } })
    act(() => { window.dispatchEvent(new Event(AI_CHANNELS_CHANGED)) })
    await waitFor(() => expect(mocks.getSettings).toHaveBeenCalledTimes(2))
    expect(mocks.bootstrapStatus).toHaveBeenCalledTimes(1)
  })

})
