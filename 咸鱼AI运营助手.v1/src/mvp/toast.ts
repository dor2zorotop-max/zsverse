import { useSyncExternalStore } from 'react'

type Notice = { id: number; message: string; kind: 'success' | 'error'; duration: number }
let notice: Notice | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let sequence = 0
const listeners = new Set<() => void>()
function emit() { listeners.forEach(listener => listener()) }
export function dismissToast() { clearTimeout(timer); notice = null; emit() }
export function notify(message: string, kind: 'success' | 'error' = 'success') {
  clearTimeout(timer)
  notice = { id: ++sequence, message, kind, duration: kind === 'error' ? 6000 : 2200 }
  timer = setTimeout(dismissToast, notice.duration)
  emit()
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export function useToast() { return useSyncExternalStore(subscribe, () => notice, () => null) }
