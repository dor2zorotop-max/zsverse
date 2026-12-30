import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { accountApi } from './api'
import { useAccountWallet } from './useAccountWallet'

it('refreshes from the wallet on settlement and ignores late reads across refresh and account changes', async () => {
  type Wallet = Awaited<ReturnType<typeof accountApi.wallet>>
  const snapshot = (userId: string, available: number) => ({ userId, credits: { available } }) as Wallet
  const requests: Array<(snapshot: Wallet) => void> = []
  const wallet = vi.spyOn(accountApi, 'wallet').mockImplementation(() => new Promise(resolve => requests.push(resolve)))
  const refresh = () => act(() => { window.dispatchEvent(new Event('zs-wallet-changed')) })
  const respond = async (index: number, userId: string, amount: number) => {
    await act(async () => { requests[index]?.(snapshot(userId, amount)) })
  }
  try {
    const { result, rerender } = renderHook(id => useAccountWallet(id), { initialProps: 'A' })
    await respond(0, 'A', 1250)
    expect(result.current.value?.credits.available).toBe(1250)
    refresh()
    refresh()
    await respond(2, 'A', 1750)
    await respond(1, 'A', 1250)
    expect(result.current.value?.credits.available).toBe(1750)
    refresh()
    rerender('B')
    expect(result.current.value).toBeUndefined()
    await respond(4, 'B', 431)
    await respond(3, 'A', 1750)
    await waitFor(() => expect(result.current.value?.credits.available).toBe(431))
  } finally {
    wallet.mockRestore()
  }
})
