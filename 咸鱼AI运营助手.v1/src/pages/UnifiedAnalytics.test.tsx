import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AnalyticsPage } from './AnalyticsPage'
import { TodayPage } from './TodayPage'
import { SocialPublishWorkspace } from '../features/publishing/SocialPublishWorkspace'
import { UnifiedAnalytics } from '../features/performance/UnifiedAnalytics'
import { SocialMetricModal } from '../features/performance/SocialMetricModal'
import { FeedbackPreviewModal } from '../features/performance/FeedbackPreviewModal'
import { blankMetrics } from '../features/performance/socialMetrics'
import type { FeedbackPreview, FeedbackRecommendation, FunnelTotals, SubjectPerformance, SubjectSnapshot, UnifiedDashboard } from '../types'
import zh from '../locales/d1-zh-CN.json'
import en from '../locales/d1-en-US.json'

const mocks = vi.hoisted(() => ({ getUnifiedAnalytics: vi.fn(), getPerformanceDashboard: vi.fn(), listSocialMetricSnapshots: vi.fn(), createSocialMetricSnapshot: vi.fn(), previewAnalyticsFeedback: vi.fn(), applyAnalyticsFeedback: vi.fn(), exportUnifiedAnalytics: vi.fn(), getDailyStrategy: vi.fn(), getTodayPlan: vi.fn(), listTodayAcquisitionCandidates: vi.fn(), listSocialPublishPosts: vi.fn(), listAssets: vi.fn(), notify: vi.fn(), syncXianyuMetrics: vi.fn(), t: (key: string) => key }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: mocks.t, i18n: { language: 'en-US' } }) }))
vi.mock('../services/ipc', () => ({ api: mocks, asAppError: (e: unknown) => e }))
vi.mock('../components/ToastContext', () => ({ useToast: () => ({ notify: mocks.notify }) }))
vi.mock('@tauri-apps/plugin-opener', () => ({ openPath: vi.fn(), openUrl: vi.fn() }))

const known = (value: number | null) => ({ value, known: value === null ? 0 : 1, total: 1 })
const totals: FunnelTotals = { exposure: known(1000), inquiries: known(3), orders: known(1), revenue: known(500) }
const snapshot: SubjectSnapshot = { id: 's1', subject: { kind: 'xiaohongshu_post', id: 'post' }, capturedAt: '2026-10-01T10:00:00Z', source: 'manual', metrics: { ...blankMetrics, impressions: 1000, likes: 50, favorites: 20, comments: 5, inquiries: 3, orders: 1, revenue: 500 }, notes: null }
const post: SubjectPerformance = { subject: snapshot.subject, platform: 'xiaohongshu', title: 'Beauty post', publishedAt: '2026-09-30T00:00:00Z', serviceType: null, topic: 'Beauty', contentGoal: 'inquiry', contentStyle: 'tutorial', sourceType: 'trend_research', researchSessions: ['research-session'], researchResults: ['source'], trendClusters: ['cluster'], snapshots: [snapshot], funnel: { exposure: 1000, exposureBasis: 'impressions', engagement: 75, inquiries: 3, orders: 1, revenue: 500, engagementRate: 0.075, inquiryRate: 0.003, conversionRate: 1 / 3 }, previousFunnel: null }
const recommendation: FeedbackRecommendation = { id: 'rec', platform: 'xiaohongshu', dimension: 'topic', key: 'Beauty', topic: 'Beauty', action: 'increase', reason: 'aboveMedianStable', window: 'days30', publishedCount: 5, knownRateCount: 5, stableCount: 3, confidence: 'preliminary', meanInquiryRate: 0.003, platformMedian: 0.001, totals }
const preview: FeedbackPreview = { recommendation, additions: [{ platform: 'xiaohongshu', topic: 'Beauty', exploration: false }, { platform: 'xiaohongshu', topic: 'Travel', exploration: true }], removeCount: 0, lockedSkipped: 1, existingCount: 10, explorationTargetPercent: 15, token: 'bound-preview-token' }
let dashboard: UnifiedDashboard
let history: SubjectSnapshot[]
beforeEach(() => {
  vi.clearAllMocks(); history = [structuredClone(snapshot)]
  dashboard = { window: 'days30', publishedCount: 1, totals, subjects: [structuredClone(post)], groups: ['topic', 'source_type', 'research_session', 'trend_cluster'].map(dimension => ({ dimension, key: dimension === 'topic' ? 'Beauty' : dimension === 'source_type' ? 'trend_research' : dimension === 'research_session' ? 'research-session' : 'cluster', platform: 'xiaohongshu', publishedCount: 1, totals, knownRateCount: 1, meanInquiryRate: 0.003, confidence: 'insufficient_data' })), recommendations: [recommendation] }
  mocks.getUnifiedAnalytics.mockImplementation(async () => dashboard)
  mocks.listSocialMetricSnapshots.mockImplementation(async () => history)
  mocks.createSocialMetricSnapshot.mockImplementation(async input => { const next = { ...snapshot, id: `s${history.length + 1}`, metrics: input.metrics, capturedAt: input.capturedAt }; history = [next, ...history]; return next })
  mocks.previewAnalyticsFeedback.mockResolvedValue(preview); mocks.applyAnalyticsFeedback.mockResolvedValue([])
  mocks.exportUnifiedAnalytics.mockResolvedValue({ path: 'D:\\data\\exports\\metrics.csv', rowCount: 1 })
  mocks.getPerformanceDashboard.mockResolvedValue({ products: [], overview: {}, recommendations: [], serviceTypes: [], themes: [] })
  mocks.getDailyStrategy.mockResolvedValue({ targetCount: 10, storePosterRatio: 40, pdfRatio: 30, portraitRatio: 30 })
  mocks.getTodayPlan.mockResolvedValue(null); mocks.listTodayAcquisitionCandidates.mockResolvedValue([])
  mocks.listAssets.mockResolvedValue([])
})

describe('D1 analytics and feedback UI smoke', () => {
  it('keeps the product analytics tabs focused on user-facing performance', async () => {
    render(<AnalyticsPage />); await screen.findByText('d1.publishedCount')
    expect(screen.getAllByRole('tab')).toHaveLength(4); expect(mocks.getPerformanceDashboard).not.toHaveBeenCalled()
    expect(screen.queryByRole('tab', { name: 'd1.tabs.xianyu' })).not.toBeInTheDocument()
    expect(mocks.syncXianyuMetrics).not.toHaveBeenCalled()
  })

  it('supports 7/30/90/all and exports the summary without conflating raw metrics', async () => {
    render(<UnifiedAnalytics tab="overview" />); await screen.findByText('d1.publishedCount')
    for (const value of ['days7', 'days90', 'all']) { fireEvent.change(screen.getByLabelText('d1.window'), { target: { value } }); await waitFor(() => expect(mocks.getUnifiedAnalytics).toHaveBeenLastCalledWith(value)) }
    await screen.findByText('d1.publishedCount')
    fireEvent.click(screen.getByRole('button', { name: 'm6.export' }))
    await waitFor(() => expect(mocks.exportUnifiedAnalytics).toHaveBeenCalledWith('all', 'summary'))
    expect(screen.getAllByText('d1.coverage')).toHaveLength(4)
  })

  it('saves two manual snapshots, preserving blanks and known zero', async () => {
    history = []
    render(<SocialMetricModal id="post" title="Beauty" onClose={vi.fn()} />)
    await screen.findByText('d1.noData')
    expect(mocks.createSocialMetricSnapshot).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('d1.metrics.impressions'), { target: { value: '1000' } })
    fireEvent.change(screen.getByLabelText('d1.metrics.likes'), { target: { value: '0' } })
    fireEvent.change(screen.getByLabelText('d1.metrics.revenue'), { target: { value: '500' } })
    fireEvent.click(screen.getByRole('button', { name: 'd1.saveSnapshot' }))
    await waitFor(() => expect(history).toHaveLength(1))
    expect(mocks.createSocialMetricSnapshot).toHaveBeenCalledWith(expect.objectContaining({ metrics: { ...blankMetrics, impressions: 1000, likes: 0, revenue: 500 } }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'd1.saveSnapshot' })).not.toBeDisabled())
    fireEvent.change(screen.getByLabelText('d1.metrics.comments'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'd1.saveSnapshot' }))
    await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(3))
    expect(history[1]?.metrics.likes).toBe(0); expect(history[0]?.metrics.impressions).toBeNull()
    expect(screen.getAllByText('m6.unknown').length).toBeGreaterThan(0)
  })

  it('shows raw social metrics, rates and history and opens manual entry', async () => {
    render(<UnifiedAnalytics tab="xiaohongshu" />); await screen.findByText('Beauty post')
    expect(screen.getByText(/7.50%/)).toBeInTheDocument()
    fireEvent.click(screen.getByText('d1.trend'))
    expect(screen.getByRole('table')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'd1.enterMetrics' }))
    await screen.findByRole('dialog'); expect(mocks.createSocialMetricSnapshot).not.toHaveBeenCalled()
    expect(mocks.syncXianyuMetrics).not.toHaveBeenCalled()
  })

  it('shows no data for an unsampled post rather than zero', async () => {
    dashboard.subjects[0]!.snapshots = []
    render(<UnifiedAnalytics tab="xiaohongshu" />)
    await screen.findByText('d1.noData')
    expect(screen.queryByText('0')).not.toBeInTheDocument()
  })

  it('groups topics, research sources and clusters with confidence', async () => {
    render(<UnifiedAnalytics tab="topics" />); await screen.findByText('Beauty')
    expect(screen.getByText('d1.confidences.insufficient_data')).toBeInTheDocument()
    for (const value of ['source_type', 'research_session', 'trend_cluster']) { fireEvent.change(screen.getByLabelText('d1.dimension'), { target: { value } }); expect(screen.getAllByRole('row')).toHaveLength(2) }
    expect(screen.getByText('cluster')).toBeInTheDocument(); expect(screen.getByText('d1.sourceCaution')).toBeInTheDocument()
  })

  it('hands recommendations to Today preview without applying automatically', async () => {
    const onPreview = vi.fn()
    render(<UnifiedAnalytics tab="recommendations" onPreview={onPreview} />)
    await screen.findByText(/d1.reasons.aboveMedianStable/)
    expect(screen.getByText(/d1.evidence/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'd1.applyToday' }))
    await waitFor(() => expect(onPreview).toHaveBeenCalledWith(preview))
    expect(mocks.applyAnalyticsFeedback).not.toHaveBeenCalled()
  })

  it('requires confirmation in Today and refreshes the plan after applying', async () => {
    const close = vi.fn()
    render(<TodayPage onOpenAI={vi.fn()} onViewProduct={vi.fn()} feedbackPreview={preview} onCloseFeedback={close} />)
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'common.confirm' })).toBeDisabled()
    expect(within(dialog).getByText('d1.locks')).toBeInTheDocument()
    expect(within(dialog).getByText(/Travel/)).toHaveTextContent('d1.exploration')
    fireEvent.click(within(dialog).getByLabelText('d1.confirmPlan'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'common.confirm' }))
    await waitFor(() => expect(close).toHaveBeenCalled())
    expect(mocks.applyAnalyticsFeedback).toHaveBeenCalledWith({ recommendationId: 'rec', window: 'days30', previewToken: 'bound-preview-token', confirmed: true })
    expect(mocks.getTodayPlan.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('keeps a failed or stale preview visible without silently applying changes', async () => {
    mocks.applyAnalyticsFeedback.mockRejectedValueOnce({ messageKey: 'd1.errors.stale' })
    const applied = vi.fn()
    render(<FeedbackPreviewModal preview={preview} onClose={vi.fn()} onApplied={applied} />)
    fireEvent.click(screen.getByLabelText('d1.confirmPlan')); fireEvent.click(screen.getByRole('button', { name: 'common.confirm' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('d1.errors.stale'); expect(applied).not.toHaveBeenCalled()
  })

  it('offers metrics only on published cards in the publish center', async () => {
    const base = { item: { id: 'post', title: 'Published post', sourceType: 'manual_topic', updatedAt: '2026-10-01' }, body: 'Body', hashtags: '', status: 'published', assets: [], events: [], sources: [] }
    mocks.listSocialPublishPosts.mockResolvedValue([base, { ...base, item: { ...base.item, id: 'draft', title: 'Draft post' }, status: 'draft' }])
    render(<SocialPublishWorkspace />)
    const published = await screen.findByRole('article', { name: 'Published post' })
    expect(within(screen.getByRole('article', { name: 'Draft post' })).queryByRole('button', { name: 'd1.enterMetrics' })).not.toBeInTheDocument()
    fireEvent.click(within(published).getByRole('button', { name: 'd1.enterMetrics' }))
    await screen.findByRole('dialog'); expect(mocks.listSocialMetricSnapshots).toHaveBeenCalledWith('post')
  })

  it('keeps Chinese and English keys aligned', () => {
    const keys = (value: object, prefix = ''): string[] => Object.entries(value).flatMap(([key, item]) => typeof item === 'object' ? keys(item, `${prefix}${key}.`) : [`${prefix}${key}`]).sort()
    expect(keys(zh)).toEqual(keys(en))
  })
})
