import { GlassTabs, Button, ActionLink } from '../components/GlassControls'
import { label as uiLabel, loadRegionalLanguage } from './siteLocale'
import { StrictMode, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { DesktopCaptcha } from './DesktopCaptcha'
import Toast from '../mvp/ToastViewport'
import { announceWelcome, dismissToast } from '../mvp/toast'
import { InviteShareDialog } from '../features/billing/AccessCodes'
import { CelebrationHost, triggerCardCeremony, triggerLoginCelebration } from '../components/GlassCelebrationOverlays'
import { availableCredits, extractZsCard } from '../features/billing/wallet'
import { Alert, Avatar, ConfigProvider, Drawer, Dropdown, theme as antdTheme } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import enUS from 'antd/locale/en_US'
import { Download, FileText, Image, Menu, MessageSquare, ScanSearch, Settings, ShoppingBag, Sparkles, Wallet } from 'lucide-react'
import { PlatformBadge, PlatformIcon, type SupportedPlatformId } from '../components/PlatformIcon'
import { PlatformSelector } from '../features/platform/PlatformSelector'
import { LibraryAccount } from '../components/LibraryFolders'
import '../i18n'
import '../mvp/mvp.css'
import '../mvp/workflow.css'
import '../features/billing/wallet.css'
import './app.css'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { BrandMark } from '../components/BrandMark'
import { useWorkspaceMotion } from '../components/workspaceMotion'
import { ThemeProvider, WaveThemeToggle, useTheme } from '../theme/ThemeProvider'
import { configurePlatformTransport } from '../features/platform/api'
import ResearchCenter from '../features/platform/ResearchCenter'
import PublishCenter from '../features/platform/PublishCenter'
import PlatformTopics from '../features/platform/PlatformTopics'
import type { Draft } from '../mvp/api'
import { AccountGate, AccountSettings } from './Account'
import { BillingView } from './Billing'
import { useAccountWallet } from './useAccountWallet'
import { useAccountAvatar } from '../features/billing/AccountAvatar'
import { AssistantView } from './AssistantView'
import { ImageStudioView } from './ImageStudioView'
import { CopywritingView } from './CopywritingView'
import { UnifiedContentLibrary } from './UnifiedContentLibrary'
import { PlatformAccessGate } from '../features/platform/PlatformConnections'
import { AccountSwitcherModal } from '../components/AccountSwitcherModal'
import { accountApi, returnToSite, hasWebSession, openPlatformUrl, post, setSessionToken, WebApiError, type Account, type Session } from './api'
import { createPublishStorage } from './publishStorage'
import { useOperation } from './shared'
import { selectLanguage, useAccountLanguage, useSiteLanguage } from './siteLocale'
import { webLanguageService } from './api'

configurePlatformTransport({
  request: input => post('/v1/platform/action', input),
  requestScope: async () => (await accountApi.profile()).id,
  open: openPlatformUrl,
  wallet: async () => {
    const wallet = await accountApi.wallet()
    return {...wallet, status:'connected_cloud', testMode:false, requestScope:wallet.userId}
  },
  cancel: id => post('/v1/tasks/'+encodeURIComponent(id)+'/cancel', {}),
})

const nav = [
  {
    title: '运营',
    items: [
      { label: '自媒体平台运营', icon: ShoppingBag, views: [
        { id: 'xiaohongshu', label: '小红书运营' },
        { id: 'xianyu', label: '闲鱼运营' },
        { id: 'douyin', label: '抖音运营' },
      ] },
      { label: '市场研究', icon: ScanSearch, views: [{ id: 'research', label: '市场研究' }] },
    ],
  },
  {
    title: '创作',
    items: [
      { label: '内容创作', icon: Sparkles, views: [{ id: 'copy', label: '内容创作' }] },
      { label: '智枢 AI 助手', icon: MessageSquare, views: [{ id: 'assistant', label: '智枢 AI 助手' }] },
      { label: 'Image Studio', icon: Image, views: [{ id: 'image', label: 'Image Studio' }] },
      { label: '内容库', icon: FileText, views: [{ id: 'library', label: '内容库' }] },
    ],
  },
  {
    title: '账户',
    items: [
      {
        label: 'Credits 钱包',
        icon: Wallet,
        views: [
          { id: 'wallet', label: '余额' },
          { id: 'recharge', label: '充值' },
          { id: 'orders', label: '订单' },
          { id: 'usage', label: '使用记录' },
          { id: 'lottery', label: '抽奖活动' },
        ],
      },
      { label: '账户设置', icon: Settings, views: [{ id: 'settings', label: '账户设置' }] },
    ],
  },
] as const

type Destination = typeof nav[number]['items'][number]
type Route = Destination['views'][number]['id']
const destinations: Destination[] = nav.flatMap<Destination>(group => [...group.items])
const pages = destinations.flatMap<{ id: Route; label: string }>(destination => [...destination.views])

const englishNavigation: Record<string, string> = {
  '自媒体平台运营': 'Social platforms',
  '运营': 'Operations', '创作': 'Create', '账户': 'Account', '闲鱼运营': 'Xianyu', '小红书运营': 'Xiaohongshu', '抖音运营': 'Douyin',
  '市场研究': 'Market research', '内容创作': 'Copywriting', '智枢 AI 助手': 'AI assistant', '内容库': 'Content library',
  '智能发布': 'Publishing', 'Credits 钱包': 'Credits wallet',
  '余额': 'Balance', '充值': 'Top up', '订单': 'Orders', '使用记录': 'Usage', '抽奖活动': 'Rewards', '账户设置': 'Account settings',
}

function selectedRoute(): Route {
  const hash = location.hash.slice(1)
  return pages.find(item => item.id === hash)?.id
    ?? ({
      leads: 'research',
      analytics: 'xiaohongshu',
      member: 'wallet',
      drafts: 'library',
      templates: 'library',
      assets: 'library',
      publish: 'xiaohongshu',
    } as Record<string, Route>)[hash]
    ?? 'assistant'
}

function Nav({ selected, onSelect }: { selected: Route; onSelect: (page: Route) => void }) {
  const { copy, language } = useSiteLanguage()
  const labelFor = (label: string) => (language === 'en-US' ? englishNavigation[label] ?? label : label)
  return (
    <nav aria-label={copy(['工作台导航', 'Workspace navigation'])} className="zv-nav">
      {nav.map(group => (
        <div key={group.title} className="zv-nav-group">
          <p>{labelFor(group.title)}</p>
          {group.items.map(({ label, icon: Icon, views }) => {
            const active = views.some(view => view.id === selected)
            const id = views[0].id
            const navPlatform: SupportedPlatformId | null = id === 'xiaohongshu'
              ? (selected === 'xianyu' || selected === 'douyin' || selected === 'xiaohongshu' ? selected : 'xiaohongshu')
              : null
            return (
              <ActionLink
                key={id}
                href={`#${id}`}
                aria-current={active ? 'page' : undefined}
                onClick={event => {
                  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
                  event.preventDefault()
                  onSelect(id)
                }}
              >
                {navPlatform ? <PlatformIcon platform={navPlatform} size={20} decorative /> : <Icon size={17} aria-hidden="true" />}
                <span>{labelFor(label)}</span>
              </ActionLink>
            )
          })}
        </div>
      ))}
    </nav>
  )
}

function PublishWorkspace({ platform, onOpenSettings }: { platform: Draft['platform']; onOpenSettings: () => void }) {
  const storage = useMemo(createPublishStorage, [])
  return <PublishCenter storage={storage} initialPlatform={platform} onOpenSettings={onOpenSettings} />
}

function PlatformWorkspace({
  platform,
  onUseDraft,
  onOpenSettings,
}: {
  platform: Draft['platform']
  onUseDraft: (draft: Draft) => void
  onOpenSettings: () => void
}) {
  const [view, setView] = useState('topics')
  const [topic, setTopic] = useState('')
  const { copy } = useSiteLanguage()
  return (
    <div className="zv-stack">
      <div className="zv-ops-switcher-bar">
        <GlassTabs
          aria-label={uiLabel('平台工作区')}
          value={view}
          onValueChange={v => setView(String(v))}
          options={[
            { value: 'topics', label: copy(['热门选题', 'Topics']) },
            { value: 'copy', label: uiLabel('创作文案') },
            { value: 'publish', label: uiLabel('智能发布') },
          ]}
        />
        <span className="zv-muted zv-platform-badge" style={{ fontSize: 12.5 }}>
          <PlatformBadge platform={platform} size={20} />
          <span>· {copy(['选题、创作与智能发布一体化协同', 'Topics, copywriting, and smart publishing in one flow'])}</span>
        </span>
      </div>
      {view === 'topics' && (
        <PlatformAccessGate platform={platform} onOpenSettings={onOpenSettings}>
          <PlatformTopics platform={platform} onCreate={value => { setTopic(value); setView('copy') }} />
        </PlatformAccessGate>
      )}
      {view === 'copy' && <CopywritingView initialTopic={topic} platform={platform} onUseDraft={onUseDraft} />}
      {view === 'publish' && (
        <PlatformAccessGate publishLogin platform={platform} onOpenSettings={onOpenSettings}>
          <PublishWorkspace platform={platform} onOpenSettings={onOpenSettings} />
        </PlatformAccessGate>
      )}
    </div>
  )
}

function Workbench({ user, wallet, onAccount, onSignedOut }: { wallet: ReturnType<typeof useAccountWallet>; user: Account; onAccount: (user: Account) => void; onSignedOut: (notice?: string) => void }) {
  const avatar = useAccountAvatar(user.mustChangePassword ? undefined : user.id, accountApi.avatar)
  const balance = wallet.value && !wallet.error ? availableCredits(wallet.value) : null

  useEffect(() => {
    if (wallet.value) announceWelcome(wallet.value)
  }, [wallet.value])

  useEffect(() => {
    const open = () => { location.hash = 'assistant' }
    window.addEventListener('zs-open-assistant', open)
    return () => {
      dismissToast()
      window.removeEventListener('zs-open-assistant', open)
    }
  }, [])

  const [page, setPage] = useState<Route>(selectedRoute)
  const [inviting, setInviting] = useState(false)
  const [switchingAccount, setSwitchingAccount] = useState(false)
  const [navigation, setNavigation] = useState(false)
  const [draft, setDraft] = useState<Draft>()
  const operation = useOperation()

  useEffect(() => {
    const change = () => {
      const next = selectedRoute()
      setPage(next)
      if (next !== 'library') setDraft(undefined)
    }
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])

  const go = useCallback((route: Route) => {
    setPage(route)
    if (route !== 'library') setDraft(undefined)
    setNavigation(false)
    if (location.hash !== `#${route}`) location.hash = route
  }, [])

  const onUseDraft = (nextDraft: Draft) => { setDraft(nextDraft); go('library') }
  const { copy, language } = useSiteLanguage()
  const labelFor = (label: string) => (language === 'en-US' ? englishNavigation[label] ?? label : label)
  const selected = user.mustChangePassword ? 'settings' : page
  const isPlatform = selected === 'xianyu' || selected === 'xiaohongshu' || selected === 'douyin'
  const destination = destinations.find(item => item.views.some(view => view.id === selected))!
  const surface = useWorkspaceMotion(selected)

  let content: ReactNode
  switch (selected) {
    case 'xianyu':
    case 'xiaohongshu':
    case 'douyin': content = <PlatformWorkspace key={selected} platform={selected} onUseDraft={onUseDraft} onOpenSettings={() => go('settings')} />; break
    case 'research': content = <ResearchCenter />; break
    case 'copy': content = <CopywritingView key="copy" onUseDraft={onUseDraft} />; break
    case 'image': content = <ImageStudioView key="image" />; break
    case 'assistant': content = <AssistantView key="assistant" displayName={user.displayName} />; break
    case 'library': content = <UnifiedContentLibrary key={draft?.id ?? 'library'} initialDraft={draft} />; break
    case 'wallet':
    case 'recharge':
    case 'orders':
    case 'lottery':
    case 'usage': content = <BillingView data={wallet} key={selected} page={selected} displayName={user.displayName} userCard={user.zsCard} />; break
    case 'settings': content = <AccountSettings user={user} avatar={avatar} onAccount={onAccount} onSignedOut={onSignedOut} />; break
  }

  return (
    <div className="zv-app mvp-shell">
      <aside className="zv-sidebar">
        <a href="/" className="zv-brand" aria-label={uiLabel('智枢万象') + ' ZSVerse'}>
          <BrandMark variant="lockup-en" size={30} alt="ZSVerse" />
        </a>
        {!user.mustChangePassword && <Nav selected={selected} onSelect={go} />}
        <ActionLink className="zv-side-link" href="/download/">
          <Download size={16} />
          <span>{copy(['Windows 客户端', 'Windows App'])}</span>
        </ActionLink>
      </aside>

      <Drawer
        placement="left"
        width={268}
        open={navigation}
        onClose={() => setNavigation(false)}
        title={<span className="zv-brand"><BrandMark variant="lockup-en" size={28} alt="ZSVerse" /></span>}
      >
        {!user.mustChangePassword && <Nav selected={selected} onSelect={go} />}
        <ActionLink className="zv-side-link" href="/download/"><Download size={16} />{copy(['Windows 下载', 'Download for Windows'])}</ActionLink>
      </Drawer>

      <div className="zv-main">
        <header className="zv-topbar">
          <Button className="zv-mobile-nav" type="text" aria-label={uiLabel('打开导航')} icon={<Menu size={19} />} onClick={() => setNavigation(true)} />
          <h1>
            {isPlatform ? <PlatformSelector value={selected} onChange={go} />
              : selected === 'assistant' ? <span id="zs-assistant-menu" />
              : labelFor(destination.label)}
          </h1>
          {/* #9 Topbar Ocean-Wave Theme Toggle */}
          <WaveThemeToggle />
          <Button
            type="text"
            className="zv-topbar-lang"
            onClick={() => selectLanguage(language === 'en-US' ? 'zh-CN' : 'en-US')}
            aria-label={copy(['切换为英文', 'Switch to Chinese'])}
          >
            {language === 'en-US' ? '中文' : 'EN'}
          </Button>
          {!user.mustChangePassword && (
            <Button type="text" className="zs-credit-balance" onClick={() => go('wallet')}>
              {balance === null ? copy(['额度待刷新', 'Balance unavailable']) : `${balance} Credits`}
            </Button>
          )}
          {inviting && <InviteShareDialog key={user.id} load={accountApi.invite} close={() => setInviting(false)} />}
          <AccountSwitcherModal
            open={switchingAccount}
            onClose={() => setSwitchingAccount(false)}
            loadAccounts={async () => (await accountApi.savedAccounts()).entries}
            switchWithEmail={async (targetEmail, targetPassword, targetRemember) => {
              const session = await accountApi.switchAccount({ email: targetEmail, password: targetPassword, rememberMe: targetRemember })
              setSessionToken(session.token, session.remembered)
              const profile = await accountApi.profile().catch(() => session.user)
              onAccount(profile)
              window.dispatchEvent(new Event('zs-account-updated'))
              window.dispatchEvent(new Event('zs-wallet-changed'))
            }}
            switchWithCode={async (targetCode, targetRemember) => {
              const session = await accountApi.switchAccount({ code: targetCode, rememberMe: targetRemember })
              setSessionToken(session.token, session.remembered)
              const profile = await accountApi.profile().catch(() => session.user)
              onAccount(profile)
              window.dispatchEvent(new Event('zs-account-updated'))
              window.dispatchEvent(new Event('zs-wallet-changed'))
            }}
            removeAccount={id => accountApi.removeSavedAccount(id)}
          />
          <Dropdown
            trigger={['click']}
            menu={{
              items: [
                { key: 'settings', label: uiLabel('账户资料') },
                { key: 'switch', label: copy(['切换账号', 'Switch account']) },
                { key: 'invite', label: copy(['邀请好友', 'Invite a friend']) },
                { key: 'wallet', label: uiLabel('Credits 钱包') },
                { key: 'logout', label: uiLabel('退出登录') },
              ],
              onClick: ({ key }) => {
                if (key === 'invite') setInviting(true)
                if (key === 'switch') setSwitchingAccount(true)
                if (key === 'settings' || key === 'wallet') go(key)
                if (key === 'logout') void operation.run(async () => { try { await accountApi.logout() } catch { throw new Error(copy(['退出登录失败，请检查网络后重试。','Sign-out failed. Check your connection and try again.'])) } returnToSite() })
              },
            }}
          >
            <Button type="text" aria-label={uiLabel('个人账户')} className="zv-profile-button">
              <Avatar size={28} src={avatar}>{(user.displayName || user.email).slice(0, 1).toUpperCase()}</Avatar>
              <span className="zv-account-name">{user.displayName || user.email}</span>
            </Button>
          </Dropdown>
        </header>

        <main className={`zv-content${selected === 'assistant' ? ' is-assistant' : selected === 'image' ? ' is-studio' : ''}`}>
          {operation.feedback}
          {!isPlatform && destination.views.length > 1 ? (
            <GlassTabs aria-label={labelFor(destination.label)} value={selected}
              onValueChange={go} options={destination.views.map(view => ({ value: view.id, label: labelFor(view.label) }))} />
          ) : null}
          <div ref={surface} className="zv-route">
            <LibraryAccount.Provider value={user.id}>{content}</LibraryAccount.Provider>
          </div>
        </main>
      </div>
    </div>
  )
}

function AppInner() {
  const { copy, language } = useSiteLanguage()
  const { resolved } = useTheme()
  const [user, setUser] = useState<Account | null>(null)
  const [notice, setNotice] = useState('')
  const wallet = useAccountWallet(user?.id ?? null)
  const [restoring, setRestoring] = useState(hasWebSession)
  useAccountLanguage(user?.mustChangePassword ? undefined : user?.id, webLanguageService)
  useEffect(() => { document.documentElement.lang = language }, [language])

  useEffect(() => {
    const expire = () => {
      setUser(null)
      setRestoring(false)
      setNotice(copy(['会话已过期，请重新登录。', 'Your session expired. Sign in again.']))
    }
    const syncAccount = () => {
      if (!hasWebSession()) return
      void accountApi.profile().then(setUser).catch(() => {})
    }
    window.addEventListener('zs-session-expired', expire)
    window.addEventListener('zs-account-updated', syncAccount)
    return () => {
      window.removeEventListener('zs-session-expired', expire)
      window.removeEventListener('zs-account-updated', syncAccount)
    }
  }, [copy])

  useEffect(() => {
    if (!restoring) return
    let active = true
    void accountApi.profile()
      .then(profile => { if (active) setUser(profile) })
      .catch(error => {
        if (!active) return
        if (error instanceof WebApiError && error.status === 401) setSessionToken('')
        else setNotice(uiLabel('暂时无法恢复登录，请重试。'))
      })
      .finally(() => { if (active) setRestoring(false) })
    return () => { active = false }
  }, [restoring])

  function login(session: Session) {
    setSessionToken(session.token, session.remembered)
    setNotice('')
    setUser(session.user)
    const card = extractZsCard(session) ?? extractZsCard(session.user)
    if (card?.newlyIssued) {
      triggerCardCeremony({
        displayName: session.user.displayName,
        account: session.user.email,
        card,
      })
    } else {
      triggerLoginCelebration({
        displayName: session.user.displayName || session.user.email,
      })
    }
  }
  function logout(message?: string) {
    setSessionToken('')
    setUser(null)
    setNotice(message ?? '')
  }

  const isDark = resolved === 'dark'

  return (
    <ConfigProvider
      locale={language === 'zh-CN' ? zhCN : enUS}
      theme={{
        algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
        token: {
          fontFamily: '"Inter", "PingFang SC", "Microsoft YaHei UI", "Segoe UI", Arial, sans-serif',
          colorPrimary: isDark ? '#5cb4ff' : '#1264d1',
          colorText: isDark ? '#f1f6ff' : '#0f172a',
          borderRadius: 10,
          colorBgBase: isDark ? '#0b111e' : '#ffffff',
          colorBorder: isDark ? 'rgba(190, 218, 255, 0.14)' : 'rgba(15, 35, 66, 0.12)',
          colorBgLayout: isDark ? '#0b111e' : '#f7f9fc',
          controlHeight: 36,
        },
      }}
    >
      {bridgeParams ? (
        <DesktopCaptcha params={bridgeParams} />
      ) : restoring ? (
        <p role="status" className="zv-gate">{copy(['正在恢复会话…', 'Restoring your session…'])}</p>
      ) : user ? (
        <Workbench wallet={wallet} key={user.id} user={user} onAccount={setUser} onSignedOut={logout} />
      ) : (
        <>
          {notice && <div className="zv-account-notice"><Alert title={notice} type="success" showIcon /></div>}
          <AccountGate onSession={login} />
        </>
      )}
      <CelebrationHost wallet={wallet.error ? null : wallet.value} />
      <Toast />
    </ConfigProvider>
  )
}

const bridgePrefix = '#desktop-captcha?'
const bridgeParams = location.hash.startsWith(bridgePrefix) ? new URLSearchParams(location.hash.slice(bridgePrefix.length)) : null
if (bridgeParams) history.replaceState(null, '', location.pathname)

void loadRegionalLanguage().then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary>
        <ThemeProvider>
          <AppInner />
        </ThemeProvider>
      </ErrorBoundary>
    </StrictMode>,
  ),
)
