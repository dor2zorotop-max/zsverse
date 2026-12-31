import { loadRegionalLanguage } from './siteLocale'
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Download, Code2, Menu, Star } from 'lucide-react'
import { Avatar, Button, ConfigProvider, Dropdown, Input, Modal, theme as antdTheme } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import enUS from 'antd/locale/en_US'
import { BrandMark } from '../components/BrandMark'
import { LiquidGlassTransitionOverlay, CelebrationHost, triggerCardCeremony, triggerLoginCelebration, triggerPageTransition } from '../components/GlassCelebrationOverlays'
import { availableCredits, extractZsCard } from '../features/billing/wallet'
import { notify } from '../mvp/toast'
import { ThemeProvider, WaveThemeToggle, useTheme } from '../theme/ThemeProvider'
import { AccountGate } from './Account'
import { SiteShowcase } from './SiteShowcase'
import { useAccountAvatar } from '../features/billing/AccountAvatar'
import { accountApi, returnToSite, hasWebSession, setSessionToken, WebApiError, type Account } from './api'
import { ZsPlan } from './ZsPlan'
import { ProductDocs } from './ProductDocs'
import { ZsHammerhead } from './ZsHammerhead'
import { releases, repository, windowsRelease, userManual } from './publicRelease'
import { selectLanguage, useAccountLanguage, useSiteLanguage } from './siteLocale'
import { webLanguageService } from './api'
import { useAccountWallet } from './useAccountWallet'
import { useOperation } from './shared'
import Toast from '../mvp/ToastViewport'
import './app.css'
import './site.css'
import './launch.css'
import './homepage-h1.css'
import { PublicLegal } from './PublicLegal'
import { SiteFooter } from './SiteFooter'

const GITHUB_CACHE_KEY = 'zsverse-github-stats-v1'
const GITHUB_CACHE_TTL_MS = 10 * 60 * 1000

function formatStarCount(count: number): string {
  if (count >= 1000) return `${(count / 1000).toFixed(1).replace(/\.0$/, '')}k`
  return String(count)
}

function GitHubStarPill() {
  const { copy } = useSiteLanguage()
  const [state, setState] = useState<{ stars: number | null; stale: boolean }>(() => {
    try {
      const raw = sessionStorage.getItem(GITHUB_CACHE_KEY)
      if (!raw) return { stars: null, stale: false }
      const parsed = JSON.parse(raw) as { stars?: number; cachedAt?: number; stale?: boolean }
      if (typeof parsed.stars === 'number' && Number.isFinite(parsed.stars)) {
        const expired = typeof parsed.cachedAt === 'number' && Date.now() - parsed.cachedAt >= GITHUB_CACHE_TTL_MS
        return { stars: parsed.stars, stale: Boolean(parsed.stale || expired) }
      }
    } catch { /* ignore */ }
    return { stars: null, stale: false }
  })

  useEffect(() => {
    let active = true
    let hasCached = false
    try {
      const raw = sessionStorage.getItem(GITHUB_CACHE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as { stars?: number; cachedAt?: number; stale?: boolean }
        if (typeof parsed.stars === 'number' && Number.isFinite(parsed.stars)) {
          hasCached = true
          if (typeof parsed.cachedAt === 'number' && Date.now() - parsed.cachedAt < GITHUB_CACHE_TTL_MS && !parsed.stale) {
            return
          }
        }
      }
    } catch { /* ignore */ }

    void fetch('/v1/public/github-stats', { credentials: 'omit', cache: 'no-store' })
      .then(res => (res.ok ? res.json() : Promise.reject(new Error('unavailable'))))
      .then((data: { stars?: unknown; stale?: unknown }) => {
        if (!active) return
        if (typeof data?.stars === 'number' && Number.isFinite(data.stars) && data.stars >= 0) {
          const isStale = data.stale === true
          setState({ stars: data.stars, stale: isStale })
          try {
            sessionStorage.setItem(GITHUB_CACHE_KEY, JSON.stringify({ stars: data.stars, stale: isStale, cachedAt: Date.now() }))
          } catch { /* ignore */ }
        }
      })
      .catch(() => {
        if (!active) return
        if (hasCached) {
          setState(prev => (prev.stars !== null ? { stars: prev.stars, stale: true } : prev))
        }
      })

    return () => { active = false }
  }, [])

  const { stars, stale } = state
  const label = stars !== null
    ? (stale
      ? copy([`GitHub ${stars} stars（缓存数据）`, `GitHub ${stars} stars (cached)`])
      : `GitHub ${stars} stars`)
    : 'GitHub'

  return (
    <a
      className="zv-github-pill"
      href={repository}
      target="_blank"
      rel="noopener noreferrer"
      data-stale={stale ? 'true' : 'false'}
      aria-label={label}
      title={label}
    >
      <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 0.5C5.37 0.5 0 5.87 0 12.5c0 5.3 3.44 9.8 8.21 11.39.6.11.82-.26.82-.58 0-.29-.01-1.05-.02-2.06-3.34.73-4.04-1.61-4.04-1.61-.55-1.39-1.34-1.76-1.34-1.76-1.09-.74.08-.73.08-.73 1.21.08 1.84 1.24 1.84 1.24 1.07 1.84 2.81 1.31 3.5 1 .11-.78.42-1.31.76-1.61-2.67-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.13-.3-.54-1.52.12-3.18 0 0 1.01-.32 3.3 1.23a11.5 11.5 0 0 1 6 0c2.29-1.55 3.3-1.23 3.3-1.23.66 1.66.25 2.88.12 3.18.77.84 1.24 1.91 1.24 3.22 0 4.61-2.81 5.62-5.48 5.92.43.37.81 1.1.81 2.22 0 1.61-.01 2.9-.01 3.29 0 .32.22.7.82.58A12.01 12.01 0 0 0 24 12.5C24 5.87 18.63 0.5 12 0.5Z" />
      </svg>
      {stars !== null ? (
        <>
          <Star size={13} className="zv-github-star-icon" aria-hidden="true" />
          <span className="zv-github-count">{formatStarCount(stars)}</span>
          {stale && <span className="zv-github-stale" role="status">{copy(['缓存', 'Cached'])}</span>}
        </>
      ) : (
        <span className="zv-github-count">GitHub</span>
      )}
    </a>
  )
}

export function DownloadLinks() {
  const { copy } = useSiteLanguage()
  return (
    <div className="zv-launch-downloads">
      <a className="zv-launch-primary" href={windowsRelease.primaryUrl}>
        <Download size={17} />
        {copy(['Download for Windows', 'Download for Windows'])}
      </a>
      <a className="zv-launch-secondary" href={repository} target="_blank" rel="noopener noreferrer">
        <Code2 size={17} />
        {copy(['在 GitHub 查看', 'View on GitHub'])}
      </a>
    </div>
  )
}

function Downloads() {
  const { copy } = useSiteLanguage()
  return (
    <main className="zv-launch-download">
      <div className="zv-download-card">
        <BrandMark variant="app-icon" tone="dark" size={72} className="zv-download-app-icon" alt="智枢万象 ZSVerse" />
        <h1>{copy(['ZSVerse Windows 客户端', 'ZSVerse for Windows'])}</h1>
        <p>{copy(['同一账户，云端与桌面端无缝衔接，随时继续你的 AI 创作。', 'Pick up your work seamlessly on the desktop with the same account.'])}</p>
        <DownloadLinks />
        <p className="zv-download-meta">
          v{windowsRelease.version} · x64 · Windows 10/11 · WebView2
          {windowsRelease.sizeBytes > 0 && ` · ${(windowsRelease.sizeBytes / 1048576).toFixed(1)} MB`}
        </p>
        <details className="zv-download-resources">
          <summary>{copy(['安装与校验信息', 'Installation and verification'])}</summary>
          <div>
            <a href={windowsRelease.githubUrl} target="_blank" rel="noopener noreferrer">{copy(['从 GitHub 下载', 'Download from GitHub'])}</a>
            <a href={releases} target="_blank" rel="noopener noreferrer">{copy(['历史版本', 'Release history'])}</a>
            {windowsRelease.sha256 && <a href={windowsRelease.sha256Url} target="_blank" rel="noopener noreferrer">SHA256</a>}
            <a href="/docs/?chapter=install">{copy(['安装说明', 'Installation guide'])}</a>
            <a href={userManual} target="_blank" rel="noopener noreferrer">{copy(['下载用户手册', 'Download user guide'])}</a>
          </div>
          {windowsRelease.sha256 && <code>{windowsRelease.sha256}</code>}
        </details>
      </div>
    </main>
  )
}

function takeEmailLink(): { purpose: 'verify' | 'reset'; token: string } | undefined {
  const match = /^#email-(verify|reset)=([a-f\d]{64})$/i.exec(location.hash)
  if (!match) return undefined
  return { purpose: match[1] === 'verify' ? 'verify' : 'reset', token: match[2]! }
}

function EmailLink({ link, signedIn, login, close }: {
  link: NonNullable<ReturnType<typeof takeEmailLink>>
  signedIn: boolean
  login: () => void
  close: (done?: boolean) => void
}) {
  const { copy } = useSiteLanguage()
  const { busy, run, feedback } = useOperation()
  const [password, setPassword] = useState('')
  const verify = link.purpose === 'verify'
  return (
    <Modal centered width={440} open title={verify ? copy(['验证邮箱', 'Verify email']) : copy(['重置密码', 'Reset password'])}
      footer={null} onCancel={() => close()} className="zv-site-auth">
      <form className="zv-stack" onSubmit={event => {
        event.preventDefault()
        if (verify && !signedIn) { login(); return }
        void run(async () => {
          try {
            if (verify) await accountApi.finishEmailVerification(link.token)
            else await accountApi.finishEmailReset(link.token, password)
          } catch (error) {
            if (error instanceof WebApiError && error.status === 401)
              throw new Error(copy(['链接已过期、已使用，或与你当前登录的账户不匹配。', 'The link expired, was already used, or belongs to a different account.']))
            if (error instanceof WebApiError && error.status === 404)
              throw new Error(copy(['邮箱服务暂不可用，请稍后再试。', 'The email service is unavailable. Try again later.']))
            throw error
          }
          notify(verify ? copy(['邮箱已验证。', 'Email verified.']) : copy(['密码已更新，请重新登录。', 'Password updated. Sign in again.']), 'success')
          close(true)
        })
      }}>
        {feedback}
        {verify && !signedIn && <p>{copy(['请先使用收到这封邮件的邮箱登录。', 'First sign in to the account that received this email.'])}</p>}
        {!verify && (
          <label>
            {copy(['新密码', 'New password'])}
            <Input.Password required minLength={12} maxLength={128} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} />
          </label>
        )}
        <Button type="primary" loading={busy} htmlType="submit">
          {verify ? (signedIn ? copy(['确认验证', 'Verify email']) : copy(['登录', 'Sign in'])) : copy(['保存新密码', 'Save new password'])}
        </Button>
      </form>
    </Modal>
  )
}

export function SiteTopbar({
  page,
  scrolled = false,
  user,
  avatar,
  onSignIn,
}: {
  page: string
  scrolled?: boolean
  user?: Account
  avatar?: string
  onSignIn: () => void
}) {
  const { language, copy } = useSiteLanguage()
  const menu = [
    { key: 'product', label: <a href="/#product" aria-current={page === '' ? 'page' : undefined}>{copy(['产品', 'Product'])}</a> },
    { key: 'plan', label: <a href="/plan" aria-current={page === '/plan' ? 'page' : undefined}>ZS Plan</a> },
    { key: 'docs', label: <a href="/docs/" aria-current={page === '/docs' ? 'page' : undefined}>Docs</a> },
  ]
  const mobileMenu = [
    ...menu,
    { key: 'github', label: <a href={repository} target="_blank" rel="noopener noreferrer">GitHub</a> },
  ]

  return (
    <header className={`zv-launch-header${scrolled ? ' is-scrolled' : ''}${page === '' ? ' is-home' : ''}`}>
      <div className="zv-header-left">
        <a className="zv-wordmark" href="/" aria-label="智枢万象 ZSVerse">
          <BrandMark variant="lockup-en" size={page === '/docs' ? 32 : 34} className="zv-brand-lockup" alt="ZSVerse" />
          <BrandMark variant="mark" size={28} className="zv-brand-mark-compact" alt="ZSVerse" />
        </a>
        <nav aria-label={copy(['网站导航', 'Site navigation'])}>
          {menu.map(item => <span key={item.key}>{item.label}</span>)}
        </nav>
      </div>
      <div className="zv-launch-actions">
        <Dropdown menu={{ items: mobileMenu }} trigger={['click']}>
          <button className="zv-launch-menu" aria-label={copy(['导航菜单', 'Navigation menu'])}><Menu size={20} /></button>
        </Dropdown>
        <GitHubStarPill />
        <WaveThemeToggle />
        <button
          className="zv-language-switch"
          aria-label={copy(['切换为英文', 'Switch to Chinese'])}
          onClick={() => selectLanguage(language === 'zh-CN' ? 'en-US' : 'zh-CN')}
        >
          {language === 'zh-CN' ? 'EN' : '中文'}
        </button>
        {user ? (
          <Dropdown trigger={['click']} menu={{
            items: [
              { key: 'app', label: copy(['进入工作台', 'Open workspace']) },
              { key: 'profile', label: copy(['账户资料', 'Account settings']) },
              { key: 'logout', label: copy(['退出登录', 'Sign out']) },
            ],
            onClick: ({ key }) => {
              if (key === 'logout') {
                void accountApi.logout().then(returnToSite).catch(() => window.alert(copy(['退出登录失败，请检查网络后重试。','Sign-out failed. Check your connection and try again.'])))
              } else {
                location.assign(key === 'profile' ? '/app/#settings' : '/app/')
              }
            },
          }}>
            <Button type="text" className="zv-user-pill">
              <Avatar size={26} src={avatar}>{(user.displayName || user.email).slice(0, 1).toUpperCase()}</Avatar>
              <span className="zv-username">{user.displayName || user.email}</span>
            </Button>
          </Dropdown>
        ) : (
          <button className="zv-launch-sign-in" onClick={onSignIn}>
            {copy(['登录', 'Sign in'])}
          </button>
        )}
      </div>
    </header>
  )
}

function SiteInner() {
  const { language } = useSiteLanguage()
  const { resolved } = useTheme()
  const [auth, setAuth] = useState<'login' | 'register' | undefined>(() =>
    new URLSearchParams(location.search).get('action') === 'register' ? 'register' : undefined)
  const [user, setUser] = useState<Account>()
  const wallet = useAccountWallet(user?.id ?? null)
  const planWallet = wallet.error ? undefined : wallet.value
  const [checkoutSku, setCheckoutSku] = useState<{ sku: string; quantity: number }>()
  const [entering,setEntering]=useState(false)
  const [postLoginTarget, setPostLoginTarget] = useState<string>()
  const [emailLink, setEmailLink] = useState(takeEmailLink)
  const [scrolled, setScrolled] = useState(() => typeof window !== 'undefined' && window.scrollY > 16)
  const avatar = useAccountAvatar(user?.mustChangePassword ? undefined : user?.id, accountApi.avatar)
  useAccountLanguage(user?.mustChangePassword ? undefined : user?.id, webLanguageService)

  useEffect(() => { document.documentElement.lang = language }, [language])

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 16)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    function followLink() {
      const link = takeEmailLink()
      if (!link) return
      history.replaceState(history.state, '', location.pathname + location.search)
      setEmailLink(link)
    }
    followLink()
    window.addEventListener('hashchange', followLink)
    return () => window.removeEventListener('hashchange', followLink)
  }, [])

  useEffect(() => {
    if (!hasWebSession()) return
    let active = true
    const refreshProfile = () => {
      void accountApi.profile().then(value => { if (active) setUser(value) }).catch(error => {
        if (active && error instanceof WebApiError && error.status === 401) setSessionToken('')
      })
    }
    refreshProfile()
    window.addEventListener('zs-account-updated', refreshProfile)
    return () => { active = false; window.removeEventListener('zs-account-updated', refreshProfile) }
  }, [])


  const openLogin = (promptText?: string) => {
    const clean = typeof promptText === 'string' ? promptText.trim() : ''
    if (clean) {
      try { sessionStorage.setItem('zsverse-hero-prompt', clean) } catch { /* ignore */ }
    }
    if (user) {
      location.assign(clean ? '/app/#assistant' : '/app/')
    } else {
      setPostLoginTarget(clean ? '/app/#assistant' : '/app/')
      setAuth('login')
    }
  }

  const checkout = (sku: string, quantity: number) => {
    if (user) location.assign(`/app/?pack=${encodeURIComponent(sku)}&quantity=${quantity}#recharge`)
    else { setCheckoutSku({ sku, quantity }); setAuth('login') }
  }

  const page = location.pathname.replace(/\/$/, '')

  return (
    <ConfigProvider
      locale={language === 'zh-CN' ? zhCN : enUS}
      theme={{
        algorithm: resolved === 'dark' ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
        token: {
          colorPrimary: resolved === 'dark' ? '#5cb4ff' : '#1264d1',
          borderRadius: 10,
          fontFamily: '"Inter", "PingFang SC", "Microsoft YaHei UI", "Segoe UI", sans-serif',
        },
      }}
    >
      <div className={`zv-launch${page === '/plan' ? ' zv-launch-plan' : ''}${page === '/docs' ? ' zv-launch-docs' : ''}`}>
        {['/plan', '/docs', '/download', '/privacy', '/terms'].includes(page) && <ZsHammerhead />}
        <SiteTopbar
          page={page}
          scrolled={scrolled}
          user={user}
          avatar={avatar}
          onSignIn={() => { setCheckoutSku(undefined); setPostLoginTarget(undefined); setAuth('login') }}
        />

        {page === '/privacy' || page === '/terms' ? (
          <PublicLegal privacy={page === '/privacy'} />
        ) : page === '/plan' ? (
          <ZsPlan
            checkout={checkout}
            user={user}
            walletBalance={planWallet ? availableCredits(planWallet) : null}
            zsCard={planWallet?.zsCard ?? extractZsCard(user)}
            onSignIn={() => { setCheckoutSku(undefined); setPostLoginTarget('/app/#recharge'); setAuth('login') }}
          />
        ) : page === '/docs' ? (
          <ProductDocs />
        ) : page === '/download' ? (
          <Downloads />
        ) : (
          <main><SiteShowcase openLogin={openLogin} /></main>
        )}

        <SiteFooter />

        {emailLink && !auth && (
          <EmailLink
            link={emailLink}
            signedIn={!!user}
            login={() => setAuth('login')}
            close={done => {
              setEmailLink(undefined)
              if (done && emailLink.purpose === 'reset') { setSessionToken(''); setUser(undefined); setAuth('login') }
            }}
          />
        )}

        <Modal centered width={460} open={!!auth} footer={null} destroyOnHidden
          onCancel={() => { setAuth(undefined); setCheckoutSku(undefined); setPostLoginTarget(undefined) }}
          className="zv-site-auth" aria-label="ZSVerse">
          {auth && (
            <AccountGate
              key={auth}
              embedded
              initialTab={auth}
              onSession={session => {
                setSessionToken(session.token, session.remembered)
                setUser(session.user)
                setAuth(undefined)
                const target = checkoutSku
                  ? `/app/?pack=${encodeURIComponent(checkoutSku.sku)}&quantity=${checkoutSku.quantity}#recharge`
                  : (postLoginTarget || '/app/')
                const card = extractZsCard(session) ?? extractZsCard(session.user)
                if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
                  void import('../leibox/glass-sweep').catch(()=>{})
                }
                const enterWorkspace = () => {
                  setEntering(true)
                  triggerPageTransition(target)
                }
                if (card?.newlyIssued) {
                  triggerCardCeremony({
                    displayName: session.user.displayName,
                    account: session.user.email,
                    card,
                    onComplete: enterWorkspace,
                  })
                } else {
                  triggerLoginCelebration({
                    displayName: session.user.displayName || session.user.email,
                    onComplete: enterWorkspace,
                  })
                }
              }}
            />
          )}
        </Modal>
        {entering && <LiquidGlassTransitionOverlay/>}
        <CelebrationHost wallet={planWallet} />
        <Toast />
      </div>
    </ConfigProvider>
  )
}

function Site() {
  return (
    <ThemeProvider>
      <SiteInner />
    </ThemeProvider>
  )
}

if (typeof document !== 'undefined') {
  const rootEl = document.getElementById('root')
  if (rootEl) {
    void loadRegionalLanguage().then(() => createRoot(rootEl).render(<StrictMode><Site /></StrictMode>))
  }
}
