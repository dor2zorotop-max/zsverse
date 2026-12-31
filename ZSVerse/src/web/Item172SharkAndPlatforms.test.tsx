import { StrictMode } from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PLATFORM_ICON_ASSETS,
  PlatformBadge,
  PlatformIcon,
  SUPPORTED_PLATFORM_IDS,
  type PlatformIconSize,
} from '../components/PlatformIcon'
import { ThemeProvider, WaveThemeToggle } from '../theme/ThemeProvider'
import { PlatformSelector } from '../features/platform/PlatformSelector'
import { PlatformLoginSettingsPanel } from '../features/platform/PlatformConnections'
import PlatformTopics from '../features/platform/PlatformTopics'
import ResearchCenter from '../features/platform/ResearchCenter'
import { configurePlatformTransport } from '../features/platform/api'
import { ProductDocs } from './ProductDocs'
import { SiteShowcase } from './SiteShowcase'
import { ZsHammerhead } from './ZsHammerhead'

type MediaController = {
  setReduced: (reduced: boolean) => void
  setCoarse: (coarse: boolean) => void
  setWidth: (width: number) => void
  restore: () => void
}

function installDesktopMatchMedia(initial?: { reduced?: boolean; coarse?: boolean; width?: number }): MediaController & { clearRectSpy: ReturnType<typeof vi.fn> } {
  let reduced = initial?.reduced ?? false
  let coarse = initial?.coarse ?? false
  let width = initial?.width ?? 1440
  const listeners = new Map<string, Set<() => void>>()
  const origMatchMedia = window.matchMedia
  const origInnerWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth')
  const origIO = globalThis.IntersectionObserver
  const origGetContext = HTMLCanvasElement.prototype.getContext

  const clearRectSpy = vi.fn()
  const mockCtx = {
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    setTransform: vi.fn(),
    clearRect: clearRectSpy,
    fillRect: vi.fn(),
    fillText: vi.fn(),
    fillStyle: '',
    font: '',
    textBaseline: 'top',
    globalAlpha: 1,
  }
  HTMLCanvasElement.prototype.getContext = vi.fn(() => mockCtx) as unknown as typeof HTMLCanvasElement.prototype.getContext
  globalThis.IntersectionObserver = class IntersectionObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() { return [] }
    root = null
    rootMargin = ''
    thresholds = []
  } as unknown as typeof IntersectionObserver

  const defineWidth = (w: number) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: w })
  }
  defineWidth(width)

  const evaluate = (query: string) => {
    if (query.includes('prefers-reduced-motion: reduce')) return reduced
    if (query.includes('hover: none') || query.includes('pointer: coarse')) return coarse
    if (query.includes('hover: hover') && query.includes('pointer: fine')) {
      const minMatch = /min-width:\s*(\d+)px/.exec(query)
      const minOk = minMatch ? width >= Number(minMatch[1]) : true
      const motionOk = query.includes('no-preference') ? !reduced : true
      return !coarse && minOk && motionOk
    }
    return false
  }

  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
    if (!listeners.has(query)) listeners.set(query, new Set())
    const set = listeners.get(query)!
    return {
      get matches() { return evaluate(query) },
      media: query,
      onchange: null,
      addListener: (fn: () => void) => set.add(fn),
      removeListener: (fn: () => void) => set.delete(fn),
      addEventListener: (_: string, fn: EventListenerOrEventListenerObject) => {
        if (typeof fn === 'function') set.add(fn as () => void)
      },
      removeEventListener: (_: string, fn: EventListenerOrEventListenerObject) => {
        if (typeof fn === 'function') set.delete(fn as () => void)
      },
      dispatchEvent: () => true,
    } as unknown as MediaQueryList
  })

  const notifyAll = () => {
    listeners.forEach(set => set.forEach(fn => fn()))
  }

  return {
    clearRectSpy,
    setReduced(next) { reduced = next; notifyAll() },
    setCoarse(next) { coarse = next; notifyAll() },
    setWidth(next) { width = next; defineWidth(next); window.dispatchEvent(new Event('resize')); notifyAll() },
    restore() {
      window.matchMedia = origMatchMedia
      globalThis.IntersectionObserver = origIO
      HTMLCanvasElement.prototype.getContext = origGetContext
      if (origInnerWidth) Object.defineProperty(window, 'innerWidth', origInnerWidth)
    },
  }
}

function fireMouseMove(x: number, y: number) {
  const ev = new MouseEvent('pointermove', { clientX: x, clientY: y, bubbles: true })
  Object.defineProperty(ev, 'pointerType', { value: 'mouse' })
  window.dispatchEvent(ev)
}

describe('Item 172 · ZsHammerhead homepage restoration & zero-ghosting', () => {
  let mediaCtrl: (MediaController & { clearRectSpy: ReturnType<typeof vi.fn> }) | null = null

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    document.documentElement.removeAttribute('data-theme')
    vi.useFakeTimers()
    mediaCtrl = installDesktopMatchMedia()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    mediaCtrl?.restore()
    mediaCtrl = null
    vi.restoreAllMocks()
  })

  it('restores ZsHammerhead inside homepage hero between silk spiral and hero content with strict non-blocking attributes', () => {
    const { container } = render(
      <ThemeProvider>
        <SiteShowcase openLogin={vi.fn()} />
      </ThemeProvider>,
    )

    const hero = container.querySelector('.zv-launch-hero')!
    const spiral = screen.getByTestId('hero-silk-spiral')
    const shark = screen.getByTestId('zs-hammerhead')

    expect(hero.contains(shark)).toBe(true)
    expect(shark).toHaveAttribute('aria-hidden', 'true')
    expect(shark).toHaveAttribute('data-variant', 'hero')
    expect(shark.classList.contains('is-hero')).toBe(true)

    // DOM order: spiral -> shark -> orbit pills -> hero inner
    const children = Array.from(hero.children)
    const spiralIdx = children.indexOf(spiral)
    const sharkIdx = children.indexOf(shark)
    const orbitIdx = children.findIndex(el => el.classList.contains('zv-hero-orbit-layer'))
    const innerIdx = children.findIndex(el => el.classList.contains('zv-launch-hero-inner'))
    expect(spiralIdx).toBeGreaterThanOrEqual(0)
    expect(sharkIdx).toBe(spiralIdx + 1)
    expect(orbitIdx).toBeGreaterThan(sharkIdx)
    expect(innerIdx).toBeGreaterThan(orbitIdx)
  })

  it('swims on mouse pointermove and clears with zero residue on pointerleave, mouseout, blur, visibilitychange, and idle timeout', () => {
    render(<ZsHammerhead variant="hero" />)
    const shark = screen.getByTestId('zs-hammerhead')

    // 1. Mouse movement activates swimming
    act(() => { fireMouseMove(420, 320) })
    expect(shark).toHaveAttribute('data-swimming')
    expect(shark.style.visibility).toBe('visible')
    expect(shark.style.transform).toContain('translate3d(')

    // 2. pointerleave immediately wipes swimming state, transform & canvas pixels
    mediaCtrl!.clearRectSpy.mockClear()
    act(() => { document.documentElement.dispatchEvent(new Event('pointerleave')) })
    expect(shark).not.toHaveAttribute('data-swimming')
    expect(shark.style.visibility).toBe('hidden')
    expect(shark.style.transform).toBe('')
    expect(mediaCtrl!.clearRectSpy).toHaveBeenCalled()

    // 3. Re-activate then trigger window mouseout (leaving viewport, relatedTarget = null)
    act(() => { fireMouseMove(500, 360) })
    expect(shark).toHaveAttribute('data-swimming')
    act(() => { window.dispatchEvent(new MouseEvent('mouseout', { relatedTarget: null })) })
    expect(shark).not.toHaveAttribute('data-swimming')
    expect(shark.style.visibility).toBe('hidden')

    // 4. Re-activate then trigger window blur
    act(() => { fireMouseMove(540, 360) })
    expect(shark).toHaveAttribute('data-swimming')
    act(() => { window.dispatchEvent(new Event('blur')) })
    expect(shark).not.toHaveAttribute('data-swimming')
    expect(shark.style.visibility).toBe('hidden')

    // 5. Re-activate then trigger document visibilitychange (hidden)
    act(() => { fireMouseMove(600, 360) })
    expect(shark).toHaveAttribute('data-swimming')
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(shark).not.toHaveAttribute('data-swimming')
    expect(shark.style.visibility).toBe('hidden')
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })

    // 6. Re-activate then wait for idle fade & full cleanup
    act(() => { fireMouseMove(640, 380) })
    expect(shark).toHaveAttribute('data-swimming')
    act(() => { vi.advanceTimersByTime(910) })
    expect(shark).toHaveAttribute('data-fading')
    act(() => { vi.advanceTimersByTime(220) })
    expect(shark).not.toHaveAttribute('data-swimming')
    expect(shark).not.toHaveAttribute('data-fading')
    expect(shark.style.visibility).toBe('hidden')
    expect(shark.style.transform).toBe('')
  })

  it('survives React StrictMode double-mount, theme switches, and remounts with zero duplicate ghosts and unobstructed clicks', () => {
    const openLogin = vi.fn()
    const { container, rerender, unmount } = render(
      <StrictMode>
        <ThemeProvider>
          <WaveThemeToggle />
          <SiteShowcase openLogin={openLogin} />
        </ThemeProvider>
      </StrictMode>,
    )

    expect(container.querySelectorAll('[data-testid="zs-hammerhead"]')).toHaveLength(1)
    const shark = screen.getByTestId('zs-hammerhead')

    act(() => { fireMouseMove(500, 300) })
    expect(shark).toHaveAttribute('data-swimming')

    // Click interactive hero pills, search submit, and theme toggle while shark is active
    fireEvent.click(screen.getByRole('button', { name: /小红书热帖/ }))
    const input = screen.getByLabelText('输入你想完成的任务') as HTMLInputElement
    expect(input.value).toContain('小红书')
    fireEvent.submit(screen.getByRole('search', { name: '立即体验智枢万象' }))
    expect(openLogin).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '切换暗色模式' }))
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')

    // Re-render and unmount must clean up cleanly with zero leftover sharks
    rerender(
      <StrictMode>
        <ThemeProvider>
          <WaveThemeToggle />
          <SiteShowcase openLogin={openLogin} />
        </ThemeProvider>
      </StrictMode>,
    )
    expect(container.querySelectorAll('[data-testid="zs-hammerhead"]')).toHaveLength(1)
    unmount()
    expect(document.querySelectorAll('[data-testid="zs-hammerhead"]')).toHaveLength(0)
  })

  it('disables ZsHammerhead cleanly with zero DOM residue under prefers-reduced-motion or narrow/mobile viewport', () => {
    render(<ZsHammerhead variant="hero" />)
    expect(screen.getByTestId('zs-hammerhead')).toBeInTheDocument()

    // Dynamic prefers-reduced-motion: reduce -> unmounts completely
    act(() => { mediaCtrl!.setReduced(true) })
    expect(screen.queryByTestId('zs-hammerhead')).toBeNull()

    // Re-enable motion -> restores cleanly
    act(() => { mediaCtrl!.setReduced(false) })
    expect(screen.getByTestId('zs-hammerhead')).toBeInTheDocument()

    // Narrow mobile viewport (< 768px) -> disables cleanly with zero residue
    act(() => { mediaCtrl!.setWidth(390) })
    expect(screen.queryByTestId('zs-hammerhead')).toBeNull()

    // Coarse pointer -> disabled
    act(() => { mediaCtrl!.setWidth(1440); mediaCtrl!.setCoarse(true) })
    expect(screen.queryByTestId('zs-hammerhead')).toBeNull()
  })
})

describe('Item 172 · Official PlatformIcon assets & cross-surface replacement', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    document.documentElement.removeAttribute('data-theme')
    configurePlatformTransport({
      request: async <T,>() => ({ entries: [], total: 0 }) as unknown as T,
      requestScope: async () => 'test-user',
      open: async () => {},
      wallet: async () => ({ userId: 'test-user', status: 'connected_cloud', testMode: false, requestScope: 'test-user' } as never),
      cancel: async () => ({} as never),
    })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('serves all 3 supported platforms from local bundled /brand/platforms/*.png across all 4 UIUX sizes with accessible labels', () => {
    const sizes: PlatformIconSize[] = [16, 20, 24, 32]
    const { container } = render(
      <div>
        {SUPPORTED_PLATFORM_IDS.map(pid => (
          <div key={pid}>
            {sizes.map(sz => (
              <PlatformIcon key={`${pid}-${sz}`} platform={pid} size={sz} decorative={false} />
            ))}
            <PlatformBadge platform={pid} size={20} />
          </div>
        ))}
      </div>,
    )

    for (const pid of SUPPORTED_PLATFORM_IDS) {
      const asset = PLATFORM_ICON_ASSETS[pid]
      expect(asset.src).toBe(`/brand/platforms/${pid}.png`)
      expect(asset.src).not.toMatch(/^https?:\/\//i)

      for (const sz of sizes) {
        const iconWrap = container.querySelector(`[data-platform-icon="${pid}"][data-size="${sz}"]`) as HTMLElement
        expect(iconWrap).toBeTruthy()
        expect(iconWrap.style.width).toBe(`${sz}px`)
        expect(iconWrap.style.height).toBe(`${sz}px`)
        expect(iconWrap).toHaveAttribute('role', 'img')
        expect(iconWrap).toHaveAttribute('aria-label', asset.names[0])
        const img = iconWrap.querySelector('img') as HTMLImageElement
        expect(img.getAttribute('src')).toBe(asset.src)
      }
    }

    // Paired PlatformBadge keeps full text visible while marking icon decorative
    const badges = container.querySelectorAll('.zv-platform-badge')
    expect(badges).toHaveLength(3)
    badges.forEach(badge => {
      const icon = badge.querySelector('.zv-platform-icon')!
      expect(icon).toHaveAttribute('aria-hidden', 'true')
    })
  })

  it('replaces all homepage Hero/Theater/Bento social placeholders with official PlatformIcon and eliminates single-char badges', () => {
    const { container } = render(
      <ThemeProvider>
        <SiteShowcase openLogin={vi.fn()} />
      </ThemeProvider>,
    )

    // Hero hot pills: Xiaohongshu, Xianyu, Douyin all use 16px official PlatformIcon
    const orbit = container.querySelector('.zv-hero-orbit-layer')!
    expect(orbit.querySelector('[data-platform-icon="xiaohongshu"][data-size="16"]')).toBeTruthy()
    expect(orbit.querySelector('[data-platform-icon="xianyu"][data-size="16"]')).toBeTruthy()
    expect(orbit.querySelector('[data-platform-icon="douyin"][data-size="16"]')).toBeTruthy()

    // H1B Theater targets: zero single-char '红'/'闲'/'抖' badges across ALL 5 scenes
    const tabLabels = ['自媒体平台运营', '市场研究', '智枢 AI 助手', 'Image Studio', '内容库']
    for (const label of tabLabels) {
      fireEvent.click(screen.getByRole('button', { name: label }))
      const legacyBadges = Array.from(container.querySelectorAll('.zv-t-target-badge')).map(el => el.textContent?.trim())
      expect(legacyBadges).not.toContain('红')
      expect(legacyBadges).not.toContain('闲')
      expect(legacyBadges).not.toContain('抖')
    }

    // Bento folder tags & 10 modules use official PlatformIcon while preserving full platform names
    const folderTags = container.querySelector('.zv-bento-folder-tags')!
    expect(folderTags.querySelector('[data-platform-icon="douyin"][data-size="16"]')).toBeTruthy()
    expect(folderTags.querySelector('[data-platform-icon="xiaohongshu"][data-size="16"]')).toBeTruthy()
    expect(folderTags.querySelector('[data-platform-icon="xianyu"][data-size="16"]')).toBeTruthy()

    const moduleList = screen.getByLabelText('十大独立模块')
    expect(moduleList.querySelector('[data-platform-icon="xianyu"][data-size="20"]')).toBeTruthy()
    expect(moduleList.querySelector('[data-platform-icon="xiaohongshu"][data-size="20"]')).toBeTruthy()

    // Zero runtime external URLs in any PlatformIcon image
    const allPlatformImgs = Array.from(container.querySelectorAll('.zv-platform-icon img')) as HTMLImageElement[]
    expect(allPlatformImgs.length).toBeGreaterThanOrEqual(8)
    expect(allPlatformImgs.every(img => (img.getAttribute('src') || '').startsWith('/brand/platforms/'))).toBe(true)
  })

  it('uses UIUX standard PlatformIcon sizes across PlatformSelector (24px), PlatformConnections (32px), PlatformTopics, ResearchCenter, and Docs', () => {
    const { container } = render(
      <ThemeProvider>
        <PlatformSelector value="xiaohongshu" onChange={vi.fn()} />
        <PlatformLoginSettingsPanel />
        <PlatformTopics platform="douyin" onCreate={vi.fn()} />
        <ResearchCenter />
        <ProductDocs />
      </ThemeProvider>,
    )

    // PlatformSelector trigger uses 24px
    expect(container.querySelector('[data-platform-icon="xiaohongshu"][data-size="24"]')).toBeTruthy()

    // PlatformConnections settings rows use 32px for all 3 platforms
    expect(container.querySelector('.zv-platform-settings-grid [data-platform-icon="xiaohongshu"][data-size="32"]')).toBeTruthy()
    expect(container.querySelector('.zv-platform-settings-grid [data-platform-icon="xianyu"][data-size="32"]')).toBeTruthy()
    expect(container.querySelector('.zv-platform-settings-grid [data-platform-icon="douyin"][data-size="32"]')).toBeTruthy()

    // PlatformTopics & ResearchCenter & Docs use 16px official icons
    expect(container.querySelector('.zv-ops-topics [data-platform-icon="douyin"][data-size="16"]')).toBeTruthy()
    expect(container.querySelector('.research-surface [data-platform-icon="xiaohongshu"][data-size="16"]')).toBeTruthy()
    expect(container.querySelector('.research-surface [data-platform-icon="xianyu"][data-size="16"]')).toBeTruthy()
    expect(container.querySelector('.research-surface [data-platform-icon="douyin"][data-size="16"]')).toBeTruthy()
    expect(container.querySelector('.zv-docs-platforms [data-platform-icon="xiaohongshu"][data-size="16"]')).toBeTruthy()
    expect(container.querySelector('.zv-docs-platforms [data-platform-icon="xianyu"][data-size="16"]')).toBeTruthy()
    expect(container.querySelector('.zv-docs-platforms [data-platform-icon="douyin"][data-size="16"]')).toBeTruthy()
  })

  it('guards CSS against broad descendant img overrides that could collapse nested PlatformIcon height to 0', () => {
    const readCss = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8')
    const creationCss = readCss('src/components/creation-stage.css')
    const backdropCss = readCss('src/components/studio-backdrop.css')
    const h1Css = readCss('src/web/homepage-h1.css')
    const galleryCss = readCss('src/web/sample-gallery.css')
    const indexCss = readCss('src/index.css')
    const iconCss = readCss('src/components/platform-icon.css')

    expect(creationCss).toContain('.creation-posts .creation-sample > img')
    expect(creationCss).not.toMatch(/\.creation-posts\s+\.creation-sample\s+img\b/)
    expect(backdropCss).toContain('.zv-diag-row > img')
    expect(backdropCss).toContain('.zv-diag-row > .creation-sample > img')
    expect(backdropCss).not.toMatch(/\.zv-diag-row\s+img\b/)
    expect(h1Css).toContain('.zv-bento-sample > img')
    expect(h1Css).not.toMatch(/\.zv-bento-sample\s+img\b/)
    expect(galleryCss).toContain('.zv-marquee-card > img')
    expect(galleryCss).not.toMatch(/\.zv-marquee-card\s+img\b/)
    expect(indexCss).toContain('.post-preview-media > img')
    expect(indexCss).not.toMatch(/\.post-preview-media\s+img\b/)
    expect(iconCss).toContain('aspect-ratio: 1 / 1;')
    expect(iconCss).toContain('1px solid rgba(255, 255, 255, 0.12)')
  })
})
