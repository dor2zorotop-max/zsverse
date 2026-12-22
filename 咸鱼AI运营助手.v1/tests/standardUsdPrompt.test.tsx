import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { AntdProvider } from '../src/components/AntdProvider'
import ImageWorkbench from '../src/mvp/ImageWorkbench'
import MvpApp from '../src/mvp/MvpApp'
import { AssistantView } from '../src/web/AssistantView'
import { CopywritingView } from '../src/web/CopywritingView'
import { ImageStudioView } from '../src/web/ImageStudioView'
import { accountApi, createTask, quoteTask } from '../src/web/api'
import type { TaskAccessEntry } from '../src/features/billing/wallet'

vi.mock('../src/appMode', () => ({
  PERSONAL_API: false, APP_MODE: 'production', MODE_LABEL: '生产模式', APP_VERSION: '1.0.27',
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }))

vi.mock('../src/web/api', async importOriginal => {
  const api = await importOriginal<typeof import('../src/web/api')>()
  const list = async () => ({ entries: [] })
  return {
    ...api,
    accountApi: { ...api.accountApi, wallet: vi.fn() },
    assetsApi: { ...api.assetsApi, list },
    workspaceApi: { ...api.workspaceApi, list },
    http: list,
    post: vi.fn(),
    quoteTask: vi.fn(),
    createTask: vi.fn(),
  }
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  localStorage.clear()
  sessionStorage.clear()
})

it.each([
  ['Web', 'text_chat', '消息', <AssistantView displayName="QA" />],
  ['Web', 'image_generation', '提示词', <ImageStudioView />],
  ['Web', 'copywriting', '主题或商品要点', <CopywritingView onUseDraft={vi.fn()} />],
  ['Windows', 'text_chat', '发送消息', <ImageWorkbench onSettings={vi.fn()} />],
  ['Windows', 'image_generation', '发送消息', <ImageWorkbench imageStudio onSettings={vi.fn()} />],
  ['Windows', 'copywriting', '创作主题', <MvpApp />],
] as const)('%s %s only shows quote limits for the current prompt', async (platform, operation, label, view) => {
  const access: TaskAccessEntry = {
    operation, enabled: true, source: 'welcome', availableCredits: 50,
    reserve: null, blockedReason: null, ruleVersion: 'v4',
  }
  const usagePricing = { mode: 'standard_usd', reservationMode: 'standardUsd' }
  const wallet = {
    status: 'connected_cloud', testMode: false, requestScope: 'a'.repeat(64),
    userId: 'qa', email: 'qa@example.test',
    credits: { available: 50, frozen: 0, consumed: 0, expiringSoon: 0, expiringAt: null },
    welcomeCredits: 50, subscription: { status: 'none' },
    catalog: { products: [], pricing: [{ operation, version: 'v4', reserve: 300, usagePricing }] },
    taskAccess: { [operation]: access },
    ledger: { entries: [] }, orders: { entries: [] }, tasks: { entries: [] },
    lottery: { available: false }, lotteryHistory: { entries: [] },
  }
  vi.mocked(accountApi.wallet).mockResolvedValue(wallet)
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    switch (command) {
      case 'billing_status':
      case 'billing_snapshot': return accountApi.wallet()
      case 'billing_account_request': return { id: wallet.userId, email: wallet.email, displayName: 'QA' }
      case 'billing_wallet_request': {
        const { input } = args as {input: {action: string; operation: string; payload: Record<string, unknown>}}
        if (input.action === 'quote') return quoteTask(input.operation, input.payload)
        return {}
      }
      case 'image_chat_vision_capability':
      case 'mvp_image_capability': return { available: true, channelId: 'managed', configToken: 'managed' }
      case 'image_chat_list':
      case 'list_images':
      case 'list_templates':
      case 'mvp_list_drafts':
      case 'mvp_list_discovery_selections': return []
      default: return {}
    }
  })
  vi.mocked(quoteTask).mockResolvedValue({ ...access, enabled: false, blockedReason: 'quote_limits' })
  await act(async () => { render(<AntdProvider>{view}</AntdProvider>) })
  const input = await screen.findByLabelText(label)
  const submit = platform === 'Web'
    ? input.closest('form')?.querySelector('button[type="submit"]')
    : screen.getByRole('button', {name: operation === 'copywriting' ? '生成帖子' : '发送'})
  const warning = /超出单次报价上限/
  expect(accountApi.wallet).toHaveBeenCalled()
  expect(submit).toBeDisabled()
  expect.soft(document.body.textContent).not.toMatch(warning)
  fireEvent.change(input, { target: { value: '   ' } })
  expect.soft(document.body.textContent).not.toMatch(warning)
  expect(quoteTask).not.toHaveBeenCalled()

  fireEvent.change(input, { target: { value: '春季新品' } })
  await waitFor(() => expect(document.body.textContent).toMatch(warning))
  expect(quoteTask).toHaveBeenCalledTimes(1)
  expect(submit).toBeDisabled()
  fireEvent.click(submit!)
  fireEvent.change(input, { target: { value: '' } })
  expect.soft(document.body.textContent).not.toMatch(warning)
  expect(quoteTask).toHaveBeenCalledTimes(1)
  expect(createTask).not.toHaveBeenCalled()
  const commands = vi.mocked(invoke).mock.calls.map(([cmd]) => cmd)
  expect(commands).not.toContain('image_chat_send')
  expect(commands).not.toContain('mvp_generate')
})
