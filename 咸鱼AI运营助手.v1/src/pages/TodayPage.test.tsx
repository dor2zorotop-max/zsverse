import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TodayPage } from './TodayPage'

const mocks = vi.hoisted(() => ({
  listTodayAcquisitionCandidates: vi.fn(),
  addAcquisitionCandidate: vi.fn(),
  getDailyStrategy: vi.fn(),
  getTodayPlan: vi.fn(),
  generateDailyPlan: vi.fn(),
  notify: vi.fn(),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values?.value === undefined ? key : `${key}:${String(values.value)}`,
  }),
}))
vi.mock('../components/ToastContext', () => ({ useToast: () => ({ notify: mocks.notify }) }))
vi.mock('../services/ipc', () => ({
  api: mocks,
  asAppError: (error: unknown) => error,
}))

const strategy = {
  targetCount: 10,
  storePosterRatio: 40,
  pdfRatio: 30,
  portraitRatio: 30,
  cooldownDays: 7,
  autoGenerateImages: false,
  pdfSkipImages: true,
  portraitRequiresReference: true,
  allowAiExpansion: true,
  historicalSimilarityEnabled: true,
}

const emptyPlan = {
  id: 'plan',
  date: '2026-08-12',
  targetCount: 10,
  status: 'draft',
  notes: '',
  createdAt: '',
  updatedAt: '',
  items: [],
}

describe('TodayPage candidate workflow', () => {
  beforeEach(() => {
    mocks.listTodayAcquisitionCandidates.mockResolvedValue([])
    mocks.getDailyStrategy.mockResolvedValue(strategy)
    mocks.getTodayPlan.mockResolvedValue(null)
    mocks.generateDailyPlan.mockResolvedValue(emptyPlan)
  })

  it('uses candidate planning without legacy quota controls', async () => {
    render(<TodayPage onOpenAI={vi.fn()} onViewProduct={vi.fn()} />)
    expect(await screen.findByText('今日候选计划')).toBeInTheDocument()
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
    expect(screen.queryByText('门店海报')).not.toBeInTheDocument()
    expect(screen.queryByText('恢复默认分配')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '主动找选题' })).toBeInTheDocument()
  })
})

  it('allows a manual topic with no channel or credential dependency', async () => {
    mocks.getTodayPlan.mockResolvedValue(null); mocks.listTodayAcquisitionCandidates.mockResolvedValue([])
    mocks.addAcquisitionCandidate.mockResolvedValue({ id: 'candidate' })
    render(<TodayPage onOpenAI={vi.fn()} onViewProduct={vi.fn()} />)
    await screen.findByText('今日候选计划')
    const input = screen.getByPlaceholderText(/APP/)
    fireEvent.change(input, { target: { value: 'APP定制' } })
    fireEvent.click(screen.getByRole('button', { name: '加入今日候选计划' }))
    await waitFor(() => expect(mocks.addAcquisitionCandidate).toHaveBeenCalled())
  })
