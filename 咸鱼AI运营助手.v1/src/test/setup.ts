import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

Object.defineProperty(window.navigator, 'language', { configurable: true, value: 'zh-CN' })
Object.defineProperty(window.navigator, 'languages', { configurable: true, value: ['zh-CN', 'zh'] })

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
})

// jsdom has no layout engine; supply browser observer/media primitives only.
globalThis.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.defineProperty(window, 'matchMedia', { writable: true, value: (query: string) => ({
  matches: false, media: query, onchange: null, addListener() {}, removeListener() {},
  addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
}) })
const computedStyle = window.getComputedStyle.bind(window)
window.getComputedStyle = element => computedStyle(element)
