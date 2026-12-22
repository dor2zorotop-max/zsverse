import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from './ipc'
import { AI_CHANNELS_CHANGED } from './channelEvents'
const mocks = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }))
afterEach(() => vi.clearAllMocks())
describe('channel mutation invalidation', () => {
  it.each(['saveProviderChannel', 'setDefaultProviderChannel', 'saveProviderCredential', 'testProviderChannel'] as const)('refreshes immediately after %s', async method => {
    const refreshed = vi.fn()
    window.addEventListener(AI_CHANNELS_CHANGED, refreshed)
    mocks.invoke.mockResolvedValue({ id: 'configured' })
    await (api[method] as (input: never) => Promise<unknown>)('configured' as never)
    expect(refreshed).toHaveBeenCalledTimes(1)
    window.removeEventListener(AI_CHANNELS_CHANGED, refreshed)
  })
  it('refreshes a persisted failed verification too', async () => {
    const refreshed = vi.fn()
    window.addEventListener(AI_CHANNELS_CHANGED, refreshed)
    mocks.invoke.mockRejectedValue({ code: 'UPSTREAM_UNAVAILABLE' })
    await expect(api.testProviderChannel('configured')).rejects.toEqual({ code: 'UPSTREAM_UNAVAILABLE' })
    expect(refreshed).toHaveBeenCalledTimes(1)
    window.removeEventListener(AI_CHANNELS_CHANGED, refreshed)
  })
})
