import { quoteFields } from '../test/quote'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ThemeProvider } from '../theme/ThemeProvider'
import { SiteShowcase } from './SiteShowcase'
import { Billing } from './Billing'
import { AssistantView } from './AssistantView'
import { CopywritingView } from './CopywritingView'
import { ImageStudioView } from './ImageStudioView'
import type { TaskAccessEntry } from '../features/billing/wallet'
import * as webApi from './api'

vi.mock('./api', async () => {
  const actual = await vi.importActual<typeof import('./api')>('./api')
  return {
    ...actual,
    accountApi: {
      ...actual.accountApi,
      wallet: vi.fn(),
    },
    assetsApi: {
      ...actual.assetsApi,
      list: vi.fn(async () => ({ entries: [] })),
    },
    workspaceApi: {
      ...actual.workspaceApi,
      list: vi.fn(async () => ({ entries: [] })),
      save: vi.fn(),
    },
    http: vi.fn(async () => ({ entries: [] })),
    post: vi.fn(),
    createTask: vi.fn(),
    quoteTask: vi.fn(),
  }
})

describe('v3 QA phase2 closure regressions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    sessionStorage.clear()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('automatically writes legacy studio-theme back into zsverse-theme-pref on mount', () => {
    localStorage.setItem('studio-theme', 'dark')
    render(<ThemeProvider><div>ok</div></ThemeProvider>)
    expect(localStorage.getItem('zsverse-theme-pref')).toBe('dark')
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
  })

  it('blocks Web Copywriting submission with zero POST /v1/tasks when live quote returns 404 or stale ruleVersion', async () => {
    vi.mocked(webApi.accountApi.wallet).mockResolvedValue({
      userId: 'u-1',
      email: 'a@example.test',
      credits: { available: 100, frozen: 0, consumed: 0, expiringSoon: 0, expiringAt: null },
      hostedCredits: { source: 'alipay_ai_pay', available: 100, quotaUnit: 'POINT', frozen: 0, consumed: 0, recharged: 100, aiConsumptionEnabled: true, commercial: true },
      subscription: { status: 'none' },
      catalog: { products: [], pricing: [{ operation: 'copywriting', version: 'v1', reserve: 13 }] },
      taskAccess: { copywriting: { operation: 'copywriting', enabled: true, source: 'hosted', availableCredits: 100, reserve: null, blockedReason: null, ruleVersion: 'v1' } },
      ledger: { entries: [] },
      orders: { entries: [] },
      tasks: { entries: [] },
      lottery: { available: false },
      lotteryHistory: { entries: [] },
    })

    // Case 1: 404 from quote endpoint
    vi.mocked(webApi.quoteTask).mockRejectedValue(new webApi.WebApiError('Not found', 404))
    render(<CopywritingView onUseDraft={vi.fn()} />)
    const input = await screen.findByLabelText('主题或商品要点')
    fireEvent.change(input, { target: { value: '轻奢通勤包' } })
    await screen.findByText(/额度核验服务暂不可用/)
    const btn = screen.getByRole('button', { name: /生成帖子/ })
    expect(btn).toBeDisabled()
    expect(webApi.createTask).not.toHaveBeenCalled()

    // Case 2: Stale ruleVersion v0 vs wallet v1
    vi.mocked(webApi.quoteTask).mockResolvedValue({
      operation: 'copywriting',
      enabled: true,
      source: 'hosted',
      availableCredits: 100,
      reserve: 13,
      blockedReason: null,
      ruleVersion: 'v0',
    })
    fireEvent.change(input, { target: { value: '轻奢通勤包更新' } })
    await screen.findByText(/报价规则版本已更新/)
    expect(screen.getByRole('button', { name: /生成帖子/ })).toBeDisabled()
    expect(webApi.createTask).not.toHaveBeenCalled()
  })

  it('broadcasts zs-wallet-synced with available=null when hosted wallet balance is pending refresh', async () => {
    const synced: Array<{ available?: number | null; error?: boolean }> = []
    const listener = (e: Event) => synced.push((e as CustomEvent).detail)
    window.addEventListener('zs-wallet-synced', listener)
    vi.mocked(webApi.accountApi.wallet).mockResolvedValue({
      userId: 'u-1',
      email: 'a@example.test',
      credits: { available: 0, frozen: 0, consumed: 0, expiringSoon: 0, expiringAt: null },
      hostedCredits: { source: 'alipay_ai_pay', available: null, quotaUnit: 'POINT', frozen: 0, consumed: 0, recharged: 100, aiConsumptionEnabled: true, commercial: true },
      welcomeCredits: 0,
      subscription: { status: 'none' },
      catalog: { products: [], pricing: [] },
      ledger: { entries: [] },
      orders: { entries: [] },
      tasks: { entries: [] },
      lottery: { available: false },
      lotteryHistory: { entries: [] },
    })
    render(<Billing page="wallet" />)
    await screen.findAllByText(/待刷新/)
    window.removeEventListener('zs-wallet-synced', listener)
    expect(synced.some(item => item.available === null)).toBe(true)
  })

  it('advances SiteShowcase demo independently when demo container is visible, and supports Pause and Replay', () => {
    vi.useFakeTimers()
    const callbacks: Array<IntersectionObserverCallback> = []
    class MockIO {
      cb: IntersectionObserverCallback
      constructor(cb: IntersectionObserverCallback) {
        this.cb = cb
        callbacks.push(cb)
      }
      observe() {}
      disconnect() {}
      unobserve() {}
      takeRecords() { return [] }
      root = null
      rootMargin = ''
      thresholds = []
    }
    vi.stubGlobal('IntersectionObserver', MockIO)

    const { container } = render(<ThemeProvider><SiteShowcase openLogin={vi.fn()} /></ThemeProvider>)
    const section = container.querySelector('.zv-showcase')!
    expect(section.getAttribute('data-scene')).toBe('research')

    // Hero scrolled OUT of view (callbacks[0]), Demo scrolled INTO view (callbacks[1])
    act(() => {
      callbacks[0]?.([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver)
      callbacks[1]?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
    })
    expect(section.getAttribute('data-running')).toBe('true')

    act(() => { vi.advanceTimersByTime(6850) })
    expect(section.getAttribute('data-scene')).toBe('assistant')

    // Pause stops auto-advance
    fireEvent.click(screen.getByRole('button', { name: '暂停演示' }))
    expect(section.getAttribute('data-running')).toBe('false')
    act(() => { vi.advanceTimersByTime(7000) })
    expect(section.getAttribute('data-scene')).toBe('assistant')

    // Replay resets to scene 0 and resumes running
    fireEvent.click(screen.getByRole('button', { name: '重播演示' }))
    expect(section.getAttribute('data-scene')).toBe('research')
    expect(section.getAttribute('data-running')).toBe('true')

    vi.unstubAllGlobals()
  })

  function buildFullWallet(): Awaited<ReturnType<typeof webApi.accountApi.wallet>> {
    return {
      userId: 'u-1',
      email: 'a@example.test',
      credits: { available: 100, frozen: 0, consumed: 0, expiringSoon: 0, expiringAt: null },
      hostedCredits: { source: 'alipay_ai_pay', available: 100, quotaUnit: 'POINT', frozen: 0, consumed: 0, recharged: 100, aiConsumptionEnabled: true, commercial: true },
      subscription: { status: 'none' },
      catalog: {
        products: [],
        pricing: [
          { operation: 'text_chat', version: 'v1', reserve: 10 },
          { operation: 'vision', version: 'v1', reserve: 12 },
          { operation: 'image_generation', version: 'v1', reserve: 20 },
          { operation: 'image_edit', version: 'v1', reserve: 20 },
          { operation: 'copywriting', version: 'v1', reserve: 13 },
        ],
      },
      taskAccess: {
        text_chat: { operation: 'text_chat', enabled: true, source: 'hosted', availableCredits: 100, reserve: 10, blockedReason: null, ruleVersion: 'v1' },
        vision: { operation: 'vision', enabled: true, source: 'hosted', availableCredits: 100, reserve: 12, blockedReason: null, ruleVersion: 'v1' },
        image_generation: { operation: 'image_generation', enabled: true, source: 'hosted', availableCredits: 100, reserve: 20, blockedReason: null, ruleVersion: 'v1' },
        image_edit: { operation: 'image_edit', enabled: true, source: 'hosted', availableCredits: 100, reserve: 20, blockedReason: null, ruleVersion: 'v1' },
        copywriting: { operation: 'copywriting', enabled: true, source: 'hosted', availableCredits: 100, reserve: 13, blockedReason: null, ruleVersion: 'v1' },
      },
      ledger: { entries: [] },
      orders: { entries: [] },
      tasks: { entries: [] },
      lottery: { available: false },
      lotteryHistory: { entries: [] },
    }
  }

  it('AssistantView drops stale slow allow after user edits prompt to rejected text and preserves new input', async () => {
    vi.mocked(webApi.accountApi.wallet).mockResolvedValue(buildFullWallet())
    let resolveSlowSubmitQuote!: (value: TaskAccessEntry) => void
    let callIdx = 0
    vi.mocked(webApi.quoteTask).mockImplementation((operation, payload) => {
      callIdx += 1
      const text = String((payload as { prompt?: string })?.prompt ?? '')
      if (text.includes('改字超额')) {
        return Promise.resolve({
          operation,
          enabled: false,
          source: 'hosted',
          availableCredits: 100,
          reserve: 101,
          blockedReason: 'insufficient_credits',
          ruleVersion: 'v1',
        })
      }
      if (callIdx === 1) {
        return Promise.resolve({
          operation,
          enabled: true, ...quoteFields(10,'hosted'),
          source: 'hosted',
          availableCredits: 100,
          reserve: 10,
          blockedReason: null,
          ruleVersion: 'v1',
        })
      }
      return new Promise<TaskAccessEntry>(resolve => {
        resolveSlowSubmitQuote = resolve
      })
    })

    render(<AssistantView displayName="林星河" />)
    const input = await screen.findByLabelText('消息') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: '初始可负担提问' } })
    await vi.waitFor(() => {
      expect(screen.getByRole('button', { name: '发送' })).not.toBeDisabled()
    })

    // Click submit -> triggers slow re-quote (callIdx === 2)
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await vi.waitFor(() => expect(resolveSlowSubmitQuote).toBeTypeOf('function'))

    // User edits input during in-flight submit quote -> newer quote rejects (101 > 100)
    fireEvent.change(input, { target: { value: '改字超额新输入内容' } })
    await screen.findByText(/可用 Credits 不足/)

    // Stale slow allow finally arrives late
    await act(async () => {
      resolveSlowSubmitQuote({
        operation: 'text_chat',
        enabled: true, ...quoteFields(10,'hosted'),
        source: 'hosted',
        availableCredits: 100,
        reserve: 10,
        blockedReason: null,
        ruleVersion: 'v1',
      })
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(webApi.createTask).not.toHaveBeenCalled()
    expect(input.value).toBe('改字超额新输入内容')
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
  })

  it('ImageStudioView drops stale slow allow after user edits prompt to rejected text and preserves new input', async () => {
    vi.mocked(webApi.accountApi.wallet).mockResolvedValue(buildFullWallet())
    let resolveSlowSubmitQuote!: (value: TaskAccessEntry) => void
    let callIdx = 0
    vi.mocked(webApi.quoteTask).mockImplementation((operation, payload) => {
      callIdx += 1
      const text = String((payload as { prompt?: string })?.prompt ?? '')
      if (text.includes('改字超额')) {
        return Promise.resolve({
          operation,
          enabled: false,
          source: 'hosted',
          availableCredits: 100,
          reserve: 101,
          blockedReason: 'insufficient_credits',
          ruleVersion: 'v1',
        })
      }
      if (callIdx === 1) {
        return Promise.resolve({
          operation,
          enabled: true, ...quoteFields(20,'hosted'),
          source: 'hosted',
          availableCredits: 100,
          reserve: 20,
          blockedReason: null,
          ruleVersion: 'v1',
        })
      }
      return new Promise<TaskAccessEntry>(resolve => {
        resolveSlowSubmitQuote = resolve
      })
    })

    render(<ImageStudioView />)
    const input = await screen.findByLabelText('提示词') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: '极简冰蓝瓶身海报' } })
    await vi.waitFor(() => {
      expect(screen.getByRole('button', { name: /生成图片/ })).not.toBeDisabled()
    })

    fireEvent.click(screen.getByRole('button', { name: /生成图片/ }))
    await vi.waitFor(() => expect(resolveSlowSubmitQuote).toBeTypeOf('function'))

    fireEvent.change(input, { target: { value: '改字超额超高精海报' } })
    await screen.findByText(/可用 Credits 不足/)

    await act(async () => {
      resolveSlowSubmitQuote({
        operation: 'image_generation',
        enabled: true, ...quoteFields(20,'hosted'),
        source: 'hosted',
        availableCredits: 100,
        reserve: 20,
        blockedReason: null,
        ruleVersion: 'v1',
      })
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(webApi.createTask).not.toHaveBeenCalled()
    expect(input.value).toBe('改字超额超高精海报')
    expect(screen.getByRole('button', { name: /生成图片/ })).toBeDisabled()
  })

  it('CopywritingView drops stale slow allow after user edits prompt to rejected text and preserves new input', async () => {
    vi.mocked(webApi.accountApi.wallet).mockResolvedValue(buildFullWallet())
    let resolveSlowSubmitQuote!: (value: TaskAccessEntry) => void
    let callIdx = 0
    vi.mocked(webApi.quoteTask).mockImplementation((operation, payload) => {
      callIdx += 1
      const text = String((payload as { prompt?: string })?.prompt ?? '')
      if (text.includes('改字超额')) {
        return Promise.resolve({
          operation,
          enabled: false,
          source: 'hosted',
          availableCredits: 100,
          reserve: 101,
          blockedReason: 'insufficient_credits',
          ruleVersion: 'v1',
        })
      }
      if (callIdx === 1) {
        return Promise.resolve({
          operation,
          enabled: true, ...quoteFields(13,'hosted'),
          source: 'hosted',
          availableCredits: 100,
          reserve: 13,
          blockedReason: null,
          ruleVersion: 'v1',
        })
      }
      return new Promise<TaskAccessEntry>(resolve => {
        resolveSlowSubmitQuote = resolve
      })
    })

    render(<CopywritingView platform="xianyu" initialTopic="" onUseDraft={vi.fn()} />)
    const input = await screen.findByLabelText('主题或商品要点') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: '闲鱼九成新通勤包' } })
    await vi.waitFor(() => {
      expect(screen.getByRole('button', { name: /生成帖子/ })).not.toBeDisabled()
    })

    fireEvent.click(screen.getByRole('button', { name: /生成帖子/ }))
    await vi.waitFor(() => expect(resolveSlowSubmitQuote).toBeTypeOf('function'))

    fireEvent.change(input, { target: { value: '改字超额闲鱼高配长文' } })
    await screen.findByText(/可用 Credits 不足/)

    await act(async () => {
      resolveSlowSubmitQuote({
        operation: 'copywriting',
        enabled: true, ...quoteFields(13,'hosted'),
        source: 'hosted',
        availableCredits: 100,
        reserve: 13,
        blockedReason: null,
        ruleVersion: 'v1',
      })
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(webApi.createTask).not.toHaveBeenCalled()
    expect(input.value).toBe('改字超额闲鱼高配长文')
    expect(screen.getByRole('button', { name: /生成帖子/ })).toBeDisabled()
  })
})
