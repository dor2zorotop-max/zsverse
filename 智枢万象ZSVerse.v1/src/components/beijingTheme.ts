import { useEffect, useState } from 'react'

// Beijing time is UTC+08:00; use UTC accessors so the PC's timezone has no effect.
export function isBeijingNight(now = Date.now()): boolean {
  const hour = new Date(now + 8 * 60 * 60 * 1000).getUTCHours()
  return hour >= 18 || hour < 6
}

export function useBeijingNight(): boolean {
  const [night, setNight] = useState(() => isBeijingNight())
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const refresh = () => {
      clearTimeout(timer)
      setNight(isBeijingNight())
      // Align to minute boundaries (including 06:00/18:00), and recheck clock changes.
      timer = setTimeout(refresh, 60_000 - Date.now() % 60_000)
    }
    refresh()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  return night
}
