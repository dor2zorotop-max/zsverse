import { useCallback, useEffect } from 'react'
import { accountApi } from './api'
import { useData } from './shared'

export function useAccountWallet(userId?: string | null) {
  const load = useCallback(async () => {
    if (userId === null) return
    const snapshot = await accountApi.wallet()
    return !userId || snapshot.userId === userId ? snapshot : undefined
  }, [userId])
  const data = useData(load)
  const { reload } = data
  useEffect(() => {
    if (userId === null) return
    window.addEventListener('zs-wallet-changed', reload)
    window.addEventListener('hashchange', reload)
    window.addEventListener('focus', reload)
    return () => {
      window.removeEventListener('zs-wallet-changed', reload)
      window.removeEventListener('hashchange', reload)
      window.removeEventListener('focus', reload)
    }
  }, [userId, reload])
  const value = userId === undefined || data.value?.userId === userId ? data.value : undefined
  return { ...data, value }
}
