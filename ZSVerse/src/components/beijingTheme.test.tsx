import { act, cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isBeijingNight, useBeijingNight } from './beijingTheme'
import { AntdProvider } from './AntdProvider'

beforeEach(() => { vi.useFakeTimers(); localStorage.clear() })
afterEach(() => { cleanup(); vi.useRealTimers(); localStorage.clear() })

describe('Beijing scheduled theme', () => {
  it.each([
    ['2026-11-27T21:59:59.999Z', true], // 05:59:59 Beijing
    ['2026-11-27T22:00:00.000Z', false], // 06:00
    ['2026-11-28T09:59:59.999Z', false], // 17:59:59
    ['2026-11-28T10:00:00.000Z', true], // 18:00
    ['2026-11-28T16:00:00.000Z', true], // midnight
  ])('evaluates %s independently of local timezone', (time, expected) => {
    expect(isBeijingNight(Date.parse(time))).toBe(expected)
  })

  it.each([
    ['2026-11-28T09:59:59.000Z', false, true],
    ['2026-11-28T21:59:59.000Z', true, false],
  ])('updates an already open window across %s', (time, before, after) => {
    vi.setSystemTime(new Date(time))
    const { result, unmount } = renderHook(useBeijingNight)
    expect(result.current).toBe(before)
    act(() => vi.advanceTimersByTime(1000))
    expect(result.current).toBe(after)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['focus', 'visibilitychange'])('resynchronizes after resume via %s', event => {
    vi.setSystemTime(new Date('2026-11-28T04:00:00Z'))
    const { result } = renderHook(useBeijingNight)
    vi.setSystemTime(new Date('2026-11-28T12:00:00Z'))
    act(() => (event === 'focus' ? window : document).dispatchEvent(new Event(event)))
    expect(result.current).toBe(true)
    expect(vi.getTimerCount()).toBe(1)
  })

  it.each(['light', 'dark'])('preserves manual %s override across a boundary', mode => {
    vi.setSystemTime(new Date('2026-11-28T09:59:59Z'))
    localStorage.setItem('studio-theme', mode)
    render(<AntdProvider><div>workspace</div></AntdProvider>)
    act(() => vi.advanceTimersByTime(1000))
    expect(document.documentElement.style.colorScheme).toBe(mode)
    expect(localStorage.getItem('studio-theme')).toBe(mode)
  })

  it('applies scheduled colors to the actual provider for the saved system setting', () => {
    localStorage.setItem('studio-theme', 'system')
    vi.setSystemTime(new Date('2026-11-28T09:59:59Z'))
    render(<AntdProvider><div>workspace</div></AntdProvider>)
    expect(document.documentElement.style.colorScheme).toBe('light')
    act(() => vi.advanceTimersByTime(1000))
    expect(document.documentElement.style.colorScheme).toBe('dark')
    expect(localStorage.getItem('studio-theme')).toBe('system')
  })
})
