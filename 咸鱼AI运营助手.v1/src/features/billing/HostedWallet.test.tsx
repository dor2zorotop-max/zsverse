import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { Billing } from '../../web/Billing'
import { CreditsPanel } from './CreditsPanel'
import type { Snapshot } from './wallet'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('../../web/api', () => ({
  accountApi: { wallet: vi.fn() },
  http: vi.fn(),
  post: vi.fn(),
}))

import { accountApi } from '../../web/api'

afterEach(()=>localStorage.removeItem('studio-language'))

const wallet: Snapshot = {
  status: 'connected_cloud', testMode: false, environment: 'production', email: 'fixture@example.test', requestScope: 'fixture',
  credits: { available: 0, frozen: 0, consumed: 0, recharged: 0, expiringSoon: 0, expiringAt: null },
  subscription: { status: 'none' }, catalog: { products: [], pricing: [] },
  ledger: { entries: [] }, orders: { entries: [] }, tasks: { entries: [] },
  lottery: { available: false }, lotteryHistory: { entries: [] },
}

it.each([
  ['Web', 'zh-CN', () => <Billing page="wallet"/>],
  ['Web','en-US', () => <Billing page="wallet"/>],
  ['Windows', 'zh-CN', () => <CreditsPanel/>],
] as const)('%s wallet displays hosted amounts, with unknown kept separate from zero', async (_name, language, component) => {
  localStorage.setItem('studio-language',language)
  const en=language==='en-US'
  const balance = (available: number | null): Snapshot => ({
    ...wallet,
    hostedCredits: { source: 'alipay_ai_pay', available, quotaUnit: 'POINT', frozen: 0, consumed: 0, recharged: 100, aiConsumptionEnabled: false },
  })
  const provide = (snapshot: Snapshot) => {
    vi.mocked(accountApi.wallet).mockResolvedValue({...snapshot, userId: '00000000-0000-4000-8000-000000000001'})
    vi.mocked(invoke).mockImplementation(async command => {
      if (command === 'billing_status') return { status: 'connected_cloud', testMode: false, cloudConfigured: true }
      if (command === 'billing_snapshot') return snapshot
      throw new Error('Unexpected IPC')
    })
  }

  provide(balance(100))
  const view = render(component())
  expect((await screen.findByText(en?'Available credits':'可用 Credits')).parentElement).toHaveTextContent('100.0')
  expect(screen.getByText(en?'Total credits purchased':'累计充值到账').parentElement).toHaveTextContent('100.0')
  expect(screen.getByText(en?'Credits spent':'已消费 Credits').parentElement).toHaveTextContent('0.0')
  view.unmount()

  provide(balance(null))
  render(component())
  expect((await screen.findByText(en?'Available credits':'可用 Credits')).parentElement).toHaveTextContent(en?'Refresh needed':'待刷新')
  expect(screen.getByText(en?'Available credits':'可用 Credits').parentElement).not.toHaveTextContent('0')
  expect(screen.getByText(en?'Total credits purchased':'累计充值到账').parentElement).toHaveTextContent('100.0')
})
