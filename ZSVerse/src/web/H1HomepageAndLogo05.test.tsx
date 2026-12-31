import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BrandMark, BRAND_LOGO_ASSETS } from '../components/BrandMark'
import { ZsMemberCard } from '../components/ZsMemberCard'
import { ThemeProvider, WaveThemeToggle } from '../theme/ThemeProvider'
import { SiteShowcase } from './SiteShowcase'
import { SiteTopbar } from './site'

describe('Scheme 05 BrandMark, V5.1 Topbar, and H1A/H1B dynamic homepage', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    document.documentElement.removeAttribute('data-theme')
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('switches BrandMark Scheme 05 assets (including single-row EN lockup) cleanly between light and dark themes', () => {
    render(
      <ThemeProvider>
        <WaveThemeToggle />
        <BrandMark variant="lockup-en" size={34} alt="ZSVerse EN" />
        <BrandMark variant="lockup-horizontal" size={30} alt="智枢万象 ZSVerse" />
        <BrandMark variant="mark" size={28} alt="ZSVerse Mark" />
        <BrandMark variant="silver-emboss" size={54} alt="ZS Card Silver" />
        <BrandMark variant="app-icon" tone="dark" size={72} alt="ZSVerse App Icon" />
      </ThemeProvider>,
    )

    const lockupEn = screen.getByAltText('ZSVerse EN') as HTMLImageElement
    const lockup = screen.getByAltText('智枢万象 ZSVerse') as HTMLImageElement
    const mark = screen.getByAltText('ZSVerse Mark') as HTMLImageElement
    const silver = screen.getByAltText('ZS Card Silver') as HTMLImageElement
    const appIcon = screen.getByAltText('ZSVerse App Icon') as HTMLImageElement

    expect(lockupEn.getAttribute('src')).toBe(BRAND_LOGO_ASSETS['lockup-en'].light)
    expect(lockupEn.getAttribute('height')).toBe('34')
    expect(lockup.getAttribute('src')).toBe(BRAND_LOGO_ASSETS['lockup-horizontal'].light)
    expect(mark.getAttribute('src')).toBe(BRAND_LOGO_ASSETS.mark.light)
    expect(silver.getAttribute('src')).toBe(BRAND_LOGO_ASSETS['silver-emboss'].light)
    expect(appIcon.getAttribute('src')).toBe(BRAND_LOGO_ASSETS['app-icon'].dark)

    // Toggle theme to dark -> auto lockups & mark invert to dark SVG variants
    fireEvent.click(screen.getByRole('button', { name: '切换暗色模式' }))
    expect(lockupEn.getAttribute('src')).toBe(BRAND_LOGO_ASSETS['lockup-en'].dark)
    expect(lockup.getAttribute('src')).toBe(BRAND_LOGO_ASSETS['lockup-horizontal'].dark)
    expect(mark.getAttribute('src')).toBe(BRAND_LOGO_ASSETS.mark.dark)
    expect(silver.getAttribute('src')).toBe(BRAND_LOGO_ASSETS['silver-emboss'].dark)
  })

  it('places Product, ZS Plan, and Docs inside the left brand navigation cluster with single-row EN Scheme 05 logo', () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
    const { container } = render(
      <ThemeProvider>
        <SiteTopbar page="" scrolled={false} onSignIn={vi.fn()} />
      </ThemeProvider>,
    )

    const header = container.querySelector('header.zv-launch-header')!
    const leftGroup = header.querySelector('.zv-header-left')!
    const actions = header.querySelector('.zv-launch-actions')!
    expect(leftGroup).toBeTruthy()
    expect(actions).toBeTruthy()

    // Left cluster directly contains the brand wordmark followed by primary navigation
    const brandLink = leftGroup.querySelector('a.zv-wordmark')!
    const nav = leftGroup.querySelector('nav')!
    expect(brandLink).toBeTruthy()
    expect(nav).toBeTruthy()
    expect(leftGroup.children[0]).toBe(brandLink)
    expect(leftGroup.children[1]).toBe(nav)
    expect(header.children[0]).toBe(leftGroup)
    expect(header.children[1]).toBe(actions)

    // Single-row EN Scheme 05 SVG at 34px on homepage + compact 28px mark for <400px
    const lockupImg = brandLink.querySelector('.zv-brand-lockup') as HTMLImageElement
    const compactImg = brandLink.querySelector('.zv-brand-mark-compact') as HTMLImageElement
    expect(lockupImg.getAttribute('src')).toBe('/brand/logo/zsverse-lockup-en-light.svg')
    expect(lockupImg.getAttribute('height')).toBe('34')
    expect(compactImg.getAttribute('src')).toBe('/brand/logo/zsverse-mark-light.svg')
    expect(compactImg.getAttribute('height')).toBe('28')

    // All three primary nav links sit in left navigation group
    expect(nav).toHaveTextContent('产品')
    expect(nav).toHaveTextContent('ZS Plan')
    expect(nav).toHaveTextContent('Docs')

    // Theme toggle switches single-row EN lockup to dark variant live
    fireEvent.click(screen.getByRole('button', { name: '切换暗色模式' }))
    expect(lockupImg.getAttribute('src')).toBe('/brand/logo/zsverse-lockup-en-dark.svg')
    expect(compactImg.getAttribute('src')).toBe('/brand/logo/zsverse-mark-dark.svg')
  })

  it('uses 32px single-row EN logo height on Docs page header', () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
    const { container } = render(
      <ThemeProvider>
        <SiteTopbar page="/docs" scrolled={false} onSignIn={vi.fn()} />
      </ThemeProvider>,
    )
    const lockupImg = container.querySelector('.zv-brand-lockup') as HTMLImageElement
    expect(lockupImg.getAttribute('src')).toBe('/brand/logo/zsverse-lockup-en-light.svg')
    expect(lockupImg.getAttribute('height')).toBe('32')
  })

  it('renders Scheme 05 titanium silver emboss emblem (54px) on ZsMemberCard without altering card structure', () => {
    render(
      <ThemeProvider>
        <ZsMemberCard preview compact cardNumber="000001" />
      </ThemeProvider>,
    )
    const emblem = screen.getByTestId('zs-card-emblem') as HTMLImageElement
    expect(emblem.getAttribute('src')).toBe('/brand/logo/zsverse-mark-silver-emboss.svg')
    expect(emblem.getAttribute('width')).toBe('54')
    expect(screen.getByTestId('zs-member-card')).toHaveAttribute('data-card-number', '000001')
  })

  it('renders the 4-layer sculpted silver-white silk spiral and freezes motion cleanly under prefers-reduced-motion', () => {
    // 1. Default motion active
    const { container, unmount } = render(
      <ThemeProvider>
        <SiteShowcase openLogin={vi.fn()} />
      </ThemeProvider>,
    )
    const spiral = screen.getByTestId('hero-silk-spiral')
    expect(spiral).toHaveAttribute('data-layers', '4')
    expect(spiral).toHaveAttribute('data-motion', 'active')
    expect(spiral.classList.contains('is-reduced')).toBe(false)
    expect(container.querySelector('.zv-silk-group-veil')).toBeTruthy()
    expect(container.querySelector('.zv-silk-group-primary')).toBeTruthy()
    expect(container.querySelector('.zv-silk-group-helix')).toBeTruthy()
    expect(container.querySelector('.zv-silk-glints')).toBeTruthy()
    expect(container.querySelector('.zv-silk-motion-specks')).toBeTruthy()
    expect(container.querySelector('#zvSilkSoftBlur')).toHaveAttribute('width', '160%')
    expect(container.querySelector('#zvSilkGradCrest stop')).toHaveAttribute('stop-opacity', '0')
    expect(container.querySelector('#zvSilkGradWing stop')).toHaveAttribute('stop-opacity', '0')
    unmount()

    // 2. prefers-reduced-motion: reduce -> keeps complete static 4-layer spiral, stops gliding motion
    const origMatchMedia = window.matchMedia
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
      matches: query.includes('prefers-reduced-motion: reduce'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))

    const reducedRender = render(
      <ThemeProvider>
        <SiteShowcase openLogin={vi.fn()} />
      </ThemeProvider>,
    )
    const reducedSpiral = screen.getByTestId('hero-silk-spiral')
    expect(reducedSpiral).toHaveAttribute('data-layers', '4')
    expect(reducedSpiral).toHaveAttribute('data-motion', 'reduced')
    expect(reducedSpiral.classList.contains('is-reduced')).toBe(true)
    expect(reducedRender.container.querySelector('.zv-silk-group-primary')).toBeTruthy()
    expect(reducedRender.container.querySelector('.zv-silk-motion-specks')).toBeNull()

    window.matchMedia = origMatchMedia
  })

  it('supports H1A floating hot-topic pills filling and submitting the MiniMax command bar', () => {
    const openLogin = vi.fn()
    render(
      <ThemeProvider>
        <SiteShowcase openLogin={openLogin} />
      </ThemeProvider>,
    )

    expect(screen.getByRole('heading', { level: 1, name: '把每个灵感，聊成爆款作品' })).toBeInTheDocument()

    // Click floating hot-topic pill -> populates & focuses the command bar
    fireEvent.click(screen.getByRole('button', { name: /小红书热帖/ }))
    const input = screen.getByLabelText('输入你想完成的任务') as HTMLInputElement
    expect(input.value).toContain('小红书')
    expect(document.activeElement).toBe(input)

    // Submit form -> forwards exact prompt to openLogin
    fireEvent.submit(screen.getByRole('search', { name: '立即体验智枢万象' }))
    expect(openLogin).toHaveBeenCalledTimes(1)
    expect(openLogin).toHaveBeenCalledWith(input.value)
  })

  it('renders H1B 5-tab collaboration theater and Apple Bento 4-tile matrix with all 10 independent modules', () => {
    render(
      <ThemeProvider>
        <SiteShowcase openLogin={vi.fn()} />
      </ThemeProvider>,
    )

    // 5 interactive theater tabs
    const tabLabels = ['自媒体平台运营', '市场研究', '智枢 AI 助手', 'Image Studio', '内容库']
    for (const label of tabLabels) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
    }

    // Switch tab to Image Studio & click interactive publish button
    fireEvent.click(screen.getByRole('button', { name: 'Image Studio' }))
    expect(screen.getByRole('button', { name: 'Image Studio' })).toHaveAttribute('aria-pressed', 'true')

    const publishBtn = screen.getByRole('button', { name: '一键发布' })
    fireEvent.click(publishBtn)
    expect(screen.getByRole('button', { name: '已就绪 · 待人工确认' })).toBeInTheDocument()

    // All 10 independent modules strictly preserved in Bento tile 3
    const moduleList = screen.getByLabelText('十大独立模块')
    const expectedModules = [
      '闲鱼运营', '小红书运营', '市场研究', '内容创作', '智枢AI助手',
      'Image Studio', '内容库', '智能发布', 'Credits钱包', '账户设置',
    ]
    for (const mod of expectedModules) {
      expect(moduleList).toHaveTextContent(mod)
    }

    // Bento tile 4 preserves ZS Card + links to /plan
    expect(screen.getByRole('link', { name: /探索 ZS Plan/ })).toHaveAttribute('href', '/plan')
    expect(screen.getByTestId('zs-card-emblem')).toHaveAttribute('src', '/brand/logo/zsverse-mark-silver-emboss.svg')

    // Zero external http/https images inside local Bento sample gallery
    const images = Array.from(document.querySelectorAll('.zv-bento-gallery img')) as HTMLImageElement[]
    expect(images.length).toBeGreaterThan(0)
    expect(images.every(img => !/^https?:\/\//i.test(img.getAttribute('src') || ''))).toBe(true)
  })
})
