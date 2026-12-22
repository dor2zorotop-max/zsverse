import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { CreditsPanel } from './CreditsPanel'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

beforeEach(() => vi.clearAllMocks())

it('fails closed without a billing backend and disables every money action', async () => {
  vi.mocked(invoke).mockResolvedValue({ status: 'not_configured', balance: null, paymentsEnabled: false })
  render(<CreditsPanel />)
  expect(await screen.findByText('计费服务尚未配置。')).toBeInTheDocument()
  expect(screen.getAllByText('暂不可查询').length).toBeGreaterThan(0)
  expect(screen.getByRole('button', { name: '充值暂未开放' })).toBeDisabled()
  expect(screen.getByRole('button', { name: '兑换码暂未开放' })).toBeDisabled()
  expect(screen.getByRole('button', { name: '续费暂未开放' })).toBeDisabled()
  expect(screen.queryByText(/API Key|Token|供应商成本/)).not.toBeInTheDocument()
  expect(invoke).toHaveBeenCalledTimes(1)
})

it('clears prior workspace identity even when a cloud login fails', async () => {
  const changed = vi.fn()
  window.addEventListener('billing-identity-changed', changed)
  vi.mocked(invoke).mockImplementation(async command => {
    if (command === 'billing_status') return { status: 'not_configured', balance: null, paymentsEnabled: false, cloudConfigured: true }
    throw { httpStatus: 401, detail: '登录已失效，请重新连接' }
  })
  try {
    render(<CreditsPanel />)
    fireEvent.change(await screen.findByLabelText('账户邮箱'), { target: { value: 'a@example.test' } })
    fireEvent.change(screen.getByLabelText('账户密码'), { target: { value: 'synthetic-password' } })
    fireEvent.click(screen.getByRole('button', { name: '登录账户' }))
    await waitFor(() => expect(changed).toHaveBeenCalled())
    expect(invoke).toHaveBeenCalledWith('billing_connect_cloud', { email: 'a@example.test', password: 'synthetic-password', register: false })
    expect(screen.queryByText(/已连接：/)).not.toBeInTheDocument()
  } finally { window.removeEventListener('billing-identity-changed', changed) }
})
