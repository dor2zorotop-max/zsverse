import { GlassTabs, Button } from '../components/GlassControls'
import { AssistantComposer, supportsComposer } from '../components/AssistantComposer'
import { useTaskModel } from '../features/billing/TaskModel'
// QuoteAmount hidden per #8
import { estimatedCharge, quoteChanged, unresolved } from '../features/billing/taskQuote'
import { DesktopTask } from './DesktopTask'
import {label as uiLabel} from '../web/siteLocale'
import ResearchCenter from '../features/platform/ResearchCenter'
import PlatformTopics from '../features/platform/PlatformTopics'
import { VoiceInput } from '../components/VoiceInput'
import { PlatformSelector } from '../features/platform/PlatformSelector'
import { PlatformAccessGate, PlatformLoginSettingsPanel } from '../features/platform/PlatformConnections'
import { UnifiedContentLibrary } from '../web/UnifiedContentLibrary'
import { CreationBackdrop, PostCarousel } from '../components/CreationStage'
import { SaveToCloudFolderModal, createDesktopLocalBackend, createDesktopCloudBackend } from '../components/SaveToCloudFolderModal'
import { LibraryAccount, useLibraryFolders } from '../components/LibraryFolders'
import PublishCenter from '../features/platform/PublishCenter'
import { AccountEntry } from '../features/billing/AccountEntry'
import { PERSONAL_API } from '../appMode'
import { BrandMark } from '../components/BrandMark'
import { WorkbenchBilling, useWorkbenchBilling } from '../features/billing/WorkbenchBilling'
import { walletRequest, type TaskAccessEntry } from '../features/billing/wallet'
import { validateAuthoritativeQuote } from '../features/billing/taskQuote'
import { BillingErrorNotice, blockedReasonMessage, normalizeBlockedReason, type BillingBlockReason } from '../components/BillingErrorNotice'
import ImageWorkbench from './ImageWorkbench'
import ImageImport from './ImageImport'
import {imagesChanged} from './imageWorkflow'
// ImageThumbnail moved to inline composer attachments per #12
import ImageLibrary from './ImageLibrary'
import {useLibraryImages} from './useLibraryImages'
import {type LibraryImage,type ImagePurpose} from './libraryApi'
import ChannelImageSettings from './ChannelImageSettings'
import BillingPanel from './BillingPanel'
import PublishDraft from './PublishDraft'
import './workflow.css'
import { ThemePicker, WaveThemeToggle } from '../theme/ThemeProvider'
import { readLanguage, selectLanguage, useSiteLanguage, type SiteLanguage } from '../web/siteLocale'
import { tx, displayDate } from './locale'
import { UITextArea, UISelect, UIButton, UIInput, UIDialog , UIEmpty, UILoading, UIForm } from './ui'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Alert, Layout, Tag, Typography } from 'antd'
import { mvpApi, type Config, type ConfigInput, type Draft, type Platform } from './api'
import './mvp.css'
import './workbench.css'
import './conversation.css'
import DiscoveryPage from './DiscoveryPage'
import ReferenceSources from './ReferenceSources'
import Toast from './ToastViewport'
import { CelebrationHost } from '../components/GlassCelebrationOverlays'
import {announceWelcome} from './toast'
import Editor from './DraftEditor'
import LibraryPage from './LibraryPage'
import DraftImages from './DraftImages'
import AboutPage from './AboutPage'
import { notify, dismissToast } from './toast'
import { useTranslation } from 'react-i18next'
import { useWorkspaceMotion } from '../components/workspaceMotion'
import { revealDesktop } from '../components/desktopStartup'
import { Compass, FileText, FolderKanban, Image as ImageIcon, Info, MessageSquare, ScanSearch, Send, Settings, Sparkles, Wallet } from 'lucide-react'
import { PlatformIcon } from '../components/PlatformIcon'
import { platformLabel } from '../features/platform/api'

type Page = '闲鱼运营' | '小红书运营' | '抖音运营' | '智能发布中心' | '深度检索' | '内容创作' | '选题采集' | '草稿库' | '素材模板库' | '智枢 AI 助手' | 'Image Studio' | '订阅与 AI 额度' | '关于我们' | '设置'
type Confirmation = { title: string; body: string; action: string; run: () => Promise<void> }
const emptyConfig: ConfigInput = { name: '', baseUrl: '', model: '', family: 'compatible', protocol: 'chat_completions', apiKey: '' }
const pageIcons: Record<Page, ReactNode> = {
  '闲鱼运营': <PlatformIcon platform="xianyu" size={20} decorative />,
  '小红书运营': <PlatformIcon platform="xiaohongshu" size={20} decorative />,
  '抖音运营': <PlatformIcon platform="douyin" size={20} decorative />,
  'Image Studio': <ImageIcon size={17} />,
  '智能发布中心': <Send size={17} />,
  '深度检索': <ScanSearch size={17} />,
  '内容创作': <Sparkles size={17} />,
  '选题采集': <Compass size={17} />,
  '草稿库': <FileText size={17} />,
  '素材模板库': <FolderKanban size={17} />,
  '智枢 AI 助手': <MessageSquare size={17} />,
  '订阅与 AI 额度': <Wallet size={17} />,
  '关于我们': <Info size={17} />,
  '设置': <Settings size={17} />,
}
const navigation: { label?: [string, string]; pages: Page[] }[] = [
  { label: ['自媒体平台运营', 'Social platforms'], pages: ['闲鱼运营', '小红书运营', '抖音运营', '智能发布中心'] },
  { label: ['市场研究', 'Market research'], pages: ['深度检索', '选题采集'] },
  { pages: ['内容创作'] },
  { pages: ['智枢 AI 助手'] },
  { pages: ['Image Studio'] },
  { label: ['内容库', 'Content library'], pages: ['草稿库'] },
  // Smart Publish merged into Social platforms workspace (#14/#15/#17)
  { label: ['Credits 钱包', 'Credits wallet'], pages: ['订阅与 AI 额度'] },
  { label: ['账户设置', 'Account settings'], pages: ['设置', '关于我们'] },
]
function readableError(error: unknown): string {
  const code = (error as { code?: string })?.code ?? ''
  if(code.startsWith('BILLING_')) return (error as {detail?:string}).detail || tx('账户服务暂不可用，请查看使用记录。')
  if (/MVP_GENERATION_BUSY/.test(code)) return tx("正在生成，请等待当前请求完成。")
  if (/INVALID_MODEL_ID/.test(code)) return tx("模型名称只能填写一个准确的模型 ID，请从服务商控制台复制；不要填写多个模型或展示名称。")
  if (/MODEL_NOT_FOUND/.test(code)) return tx("当前通道找不到此模型，请从服务商控制台复制一个可用的准确模型 ID。")
  if (/UPSTREAM/.test(code)) return tx("当前文本通道的上游服务暂不可用，请稍后再试。此次不会自动重试。")
  if (/API_ERROR/.test(code)) return tx("文本接口拒绝了此次请求，请检查准确模型 ID 和兼容协议。此次不会自动重试。")
  if (/TIMEOUT/.test(code)) return tx("内容生成超时，请稍后再试。此次不会自动重试。")
  if (/KEY|UNAUTHORIZED|AUTHENTICATION|FORBIDDEN/.test(code)) return tx("接口未接受当前密钥或权限，请在设置中检查配置。")
  if (/CHANNEL|CONFIGURED|CREDENTIAL/.test(code)) return tx("AI 通道尚未就绪，请先在设置中保存通道和密钥。")
  if (/INVALID_GENERATION|PARSE|JSON|EMPTY|REFUSAL/.test(code)) return tx("接口没有返回完整、有效的内容。未保存任何生成结果，请稍后再试。")
  if (/INVALID_INPUT/.test(code)) return tx("请检查主题、标题、正文和通道配置是否完整，内容是否过长。")
  if (/RATE_LIMIT/.test(code)) return tx("当前接口请求受限，请稍后再试。")
  if (/NETWORK/.test(code)) return tx("无法连接文本接口，请检查网络和接口地址。")
  if (/HTTP|SERVER|UPSTREAM/.test(code)) return tx("文本接口暂时不可用，请稍后再试。此次不会自动重试。")
  return tx("操作未完成，请检查配置或稍后再试。你的编辑内容仍保留在当前页面。")
}
export default function MvpApp() {
  const [identityRevision,setIdentityRevision]=useState(0)
  useEffect(()=>{const changed=()=>setIdentityRevision(n=>n+1);window.addEventListener('billing-identity-changed',changed);return()=>window.removeEventListener('billing-identity-changed',changed)},[])
  const billing = useWorkbenchBilling('workspace')
  return <>
    <LibraryAccount.Provider value={billing?.requestScope ?? (PERSONAL_API ? 'local' : undefined)}>
      <MvpWorkspace key={identityRevision} billing={billing} initialPage={identityRevision?'订阅与 AI 额度':'内容创作'}/>
    </LibraryAccount.Provider>
    <CelebrationHost wallet={billing} />
  </>
}
function MvpWorkspace({initialPage, billing}:{initialPage:Page; billing: ReturnType<typeof useWorkbenchBilling>}) {
  const { i18n } = useTranslation()
  const {language} = useSiteLanguage()
  useEffect(()=>{void i18n.changeLanguage(language); document.documentElement.lang=language},[language,i18n])
  useEffect(() => { document.documentElement.lang = i18n.resolvedLanguage ?? 'zh-CN' }, [i18n.resolvedLanguage])
  const [referenceImages,setReferenceImages]=useState<LibraryImage[]>([])
  const [draftLibrary,setDraftLibrary]=useState<'text'|'images'>('text')
  const {images:allImages}=useLibraryImages()
  const [templateSeed, setTemplateSeed] = useState<Draft | null>(null)
  const [page, setPage] = useState<Page>(initialPage)
  const destination = navigation.find(item => item.pages.includes(page))!
  const destinationLabel = (item: typeof destination) => item.label
    ? item.label[i18n.resolvedLanguage === 'en-US' ? 1 : 0]
    : tx(item.pages[0]!)
  const surface = useWorkspaceMotion(page)
  const desktopCloudBackend = useMemo(createDesktopCloudBackend, [])
  const localLibrary = useMemo(createDesktopLocalBackend, [billing?.requestScope])
  const [cloudLibrary, setCloudLibrary] = useState(false)
  const [archiveCopyDraft, setArchiveCopyDraft] = useState<Draft | null>(null)
  useEffect(()=>{if(billing)announceWelcome(billing)},[billing])
  useEffect(()=>{
    const open=()=>setPage('智枢 AI 助手')
    window.addEventListener('zs-open-assistant',open)
    return ()=>window.removeEventListener('zs-open-assistant',open)
  },[])
  const [authenticated, setAuthenticated] = useState(PERSONAL_API)
  const finishAuthenticationCheck = useCallback((allowed: boolean) => {
    setAuthenticated(allowed)
    revealDesktop()
  }, [])
  useEffect(() => { if (PERSONAL_API) revealDesktop() }, [])
  const [managed, setManaged] = useState(!PERSONAL_API)
  const [config, setConfig] = useState<Config | null>(null)
  const [form, setForm] = useState<ConfigInput>(emptyConfig)
  const [ready, setReady] = useState(false)
  const [topic, setTopic] = useState('')
  const [platform, setPlatform] = useState<Platform>('xiaohongshu')
  const [count, setCount] = useState(2)
  const [style, setStyle] = useState('专业')
  const [posts, setPosts] = useState<Draft[]>([])
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [selected, setSelected] = useState<Draft | null>(null)
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const setNotice = (message: string) => { if (message) notify(message) }
  const [operationError, setOperationError] = useState('')
  const setError = (message: string) => { setOperationError(message); dismissToast() }
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const [referenceContext, setReferenceContext] = useState('')
  const [referenceNotice, setReferenceNotice] = useState(false)
  const [copyQuote, setCopyQuote] = useState<{ status: 'idle' | 'pending' | 'ready' | 'error'; sig: string; entry: TaskAccessEntry | null }>({ status: 'idle', sig: '', entry: null })
  const [copyQuoteRetry, setCopyQuoteRetry] = useState(0)
  const copyQuoteSeq = useRef(0)

  const trimmedTopic = topic.trim()
  const copyRuleVersion = billing?.taskAccess?.copywriting?.ruleVersion ?? billing?.catalog?.pricing?.find(p => p.operation === 'copywriting')?.version ?? ''
  const copyModel = useTaskModel(managed ? billing?.catalog?.pricing?.find(p => p.operation === 'copywriting') : undefined)
  const copyQuoteSig = JSON.stringify([copyModel.params,billing?.email,referenceContext,referenceImages.map(i=>i.id),`${platform}:${count}:${style}:${referenceImages.length > 0}:${trimmedTopic}:${copyRuleVersion}:${copyQuoteRetry}`])
  useEffect(()=>()=>{ ++copyQuoteSeq.current },[])
  const latestCopy = useRef(copyQuoteSig)
  latestCopy.current = copyQuoteSig
  const [lostCopy,setLostCopy]=useState('')
  const acceptedCopy=lostCopy||billing?.acceptedTasks?.find(t=>t.operation==='copywriting')?.id
  const pendingCopy = billing?.tasks?.entries.find(t=>t.operation==='copywriting' && unresolved(t.status))
  const refs = referenceImages.map(i=>({id:i.id,purpose:(i.metadata?.purpose||"reference") as ImagePurpose}))
  const copyInput = {
    topic:trimmedTopic, platform, count, style,
    ...(referenceContext ? {referenceContext,confirmed:true} : {}),
    ...(refs.length ? {imageReferences:refs,confirmed:true} : {}),
  }
  type CopyInput = Parameters<typeof mvpApi.generate>[0]
  function requestCopyQuote(input: CopyInput) {
    return walletRequest<TaskAccessEntry>({action:'quote',operation:'copywriting',payload:{
      ...copyModel.params,
      origin:'workbench', prompt:input.topic, count:input.count, platform:input.platform, style:input.style, desktop:input,
    }})
  }
  const shouldLiveCopyQuote = Boolean(page === '内容创作' && managed && billing && trimmedTopic)

  useEffect(() => {
    if (!shouldLiveCopyQuote) {
      ++copyQuoteSeq.current
      setCopyQuote({ status: 'idle', sig: '', entry: null })
      return
    }
    const seq = ++copyQuoteSeq.current
    setCopyQuote({ status: 'pending', sig: copyQuoteSig, entry: null })
    let alive = true
    const timer = window.setTimeout(() => {
      void requestCopyQuote(copyInput).then(copyModel.checkSelection)
        .then(res => {
          if (!alive || seq !== copyQuoteSeq.current) return
          setCopyQuote({ status: 'ready', sig: copyQuoteSig, entry: res })
        })
        .catch(() => {
          if (!alive || seq !== copyQuoteSeq.current) return
          setCopyQuote({ status: 'error', sig: copyQuoteSig, entry: null })
        })
    }, 220)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [shouldLiveCopyQuote, copyQuoteSig, trimmedTopic, count, platform, style, referenceImages.length])

  const copyQuoteMatches = copyQuote.sig === copyQuoteSig
  const activeCopyQuote = copyQuoteMatches && copyQuote.status === 'ready' ? copyQuote.entry : null
  const copyCheck = validateAuthoritativeQuote(activeCopyQuote, 'copywriting', billing)
  const copyBlockReason: BillingBlockReason = !managed || !billing
    ? null
    : shouldLiveCopyQuote
      ? (!copyQuoteMatches || copyQuote.status === 'pending')
        ? 'quote_pending'
        : copyQuote.status === 'error'
          ? 'quote_unavailable'
          : copyCheck.ok
            ? null
            : normalizeBlockedReason(copyCheck.reason)
      : billing.taskAccess?.copywriting?.blockedReason && billing.taskAccess.copywriting.blockedReason !== 'quote_limits'
        ? normalizeBlockedReason(billing.taskAccess.copywriting.blockedReason)
        : null

  async function managedGenerate(input: CopyInput, regenerate = false) {
    if (!managed) return mvpApi.generate(input)
    if (pendingCopy || acceptedCopy) throw new Error('请先查询原任务状态。')
    if (!billing) throw new Error(blockedReasonMessage('quote_unavailable', readLanguage()))
    const qSeq = ++copyQuoteSeq.current
    let fresh: TaskAccessEntry
    try {
      fresh = await requestCopyQuote(input).then(copyModel.checkSelection)
    } catch {
      if (qSeq === copyQuoteSeq.current) setCopyQuote({ status: 'error', sig: copyQuoteSig, entry: null })
      throw new Error(blockedReasonMessage('quote_unavailable', readLanguage()))
    }
    if (qSeq !== copyQuoteSeq.current || latestCopy.current !== copyQuoteSig) {
      throw new Error(blockedReasonMessage('quote_stale', readLanguage()))
    }
    if (billing.status==='connected_cloud' && !fresh.quoteId) throw new Error(blockedReasonMessage('quote_unavailable',readLanguage()))
    if (!regenerate) setCopyQuote({ status: 'ready', sig: copyQuoteSig, entry: fresh })
    const check = validateAuthoritativeQuote(fresh, 'copywriting', billing)
    if (!check.ok) {
      throw new Error(blockedReasonMessage(normalizeBlockedReason(check.reason), readLanguage()) || uiLabel('此操作当前没有可用的调用额度。'))
    }
    if (regenerate) {
      const estimate = estimatedCharge(fresh)
      const message = language === 'en-US'
        ? `Regenerate this post? ${estimate == null ? '' : `Estimated charge ${estimate} Credits · `}Maximum hold ${fresh.reserve} Credits`
        : `单篇重生成 · ${estimate == null ? '' : `预计消耗 ${estimate} Credits · `}最高冻结 ${fresh.reserve} Credits，确认生成？`
      if (!window.confirm(message)) return []
    } else if (quoteChanged(activeCopyQuote, fresh)) {
      throw new Error(blockedReasonMessage('quote_stale', readLanguage()))
    }
    try {
      return fresh.quoteId ? await mvpApi.generate(input, true, fresh.quoteId) : await mvpApi.generate(input, true)
    } catch (error) {
      const failure=error as {code?:string;requestId?:string}
      if(failure.code==='BILLING_QUERY_REQUIRED'&&failure.requestId) setLostCopy(failure.requestId)
      if (failure.code === 'BILLING_QUOTE_STALE') {
        setCopyQuoteRetry(v=>v+1)
        throw new Error(blockedReasonMessage('quote_stale', readLanguage()))
      }
      throw error
    }
  }
  function applyConfig(value: Config | null) { setConfig(value); if (value) setForm({ name: value.name, baseUrl: value.baseUrl, model: value.model, family: value.family, protocol: value.protocol, apiKey: '' }) }
  useEffect(() => { if (!PERSONAL_API) { setReady(true); return } let active = true; mvpApi.status().then(value => { if (active) applyConfig(value) }).catch(e => { if (active) setError(readableError(e)) }).finally(() => { if (active) setReady(true) }); return () => { active = false } }, [])
  useEffect(() => { if (page !== '草稿库') return; let active = true; mvpApi.list().then(value => { if (active) setDrafts(value) }).catch(e => { if (active) setError(readableError(e)) }); return () => { active = false } }, [page])
  async function run(action: () => Promise<void>) { if (running.current) return; running.current = true; setBusy(true); setError(''); setNotice(''); try { await action() } catch (e) { setError(readableError(e)) } finally { running.current = false; setBusy(false); window.dispatchEvent(new Event('billing-task-changed')) } }
  async function save(draft: Draft) { const value = {...await mvpApi.save(draft),referenceImages:undefined}; setPosts(old => old.map(p => p.id === draft.id ? value : p)); setDrafts(old => [...old.filter(p => p.id !== draft.id), value]); setSelected(old => old?.id === draft.id ? value : old); imagesChanged(); setNotice(tx("草稿已保存。")) }
  function imageConsent(size: number) {
    if (!size) return ''
    return managed
      ? tx('将发送所选参考图片的内容供模型分析。')
      : tx('当前文本通道仅发送图片名称和用途。')
  }
  function tooManyReferences(size: number) {
    if (size <= 15) return false
    notify(tx('最多支持使用 15 个参考文件，请移除多余文件。'), 'error')
    return true
  }
  function beginGenerate() {
    if (running.current || confirmation || tooManyReferences(referenceImages.length)) return;
    if (managed && copyBlockReason !== null) {
      setError(blockedReasonMessage(copyBlockReason, readLanguage()) || uiLabel('此操作当前没有可用的调用额度。'))
      return
    }
    const action = async () => {
      const generated = await managedGenerate(copyInput)
      setPosts(generated.map(d=>({...d,referenceImages:refs})))
      notify(tx("AI 创作已完成"))
    }
    if (referenceContext || referenceImages.length) setConfirmation({ title: tx("确认开始 AI 创作？"), body: (managed ? tx("将发送主题和所选参考，生成 {{count}} 篇文案。", {count}) : tx("使用 {{v0}} / {{v1}} 生成 {{v2}} 篇。将发送主题和已选真实参考信息，服务商可能按量计费，实际费用以服务商账单为准。不调用联网检索或图片接口，也不会自动重试。", {v0: config?.name, v1: config?.model, v2: count})) + imageConsent(referenceImages.length), action: tx("确认创作"), run: action })
    else void run(action)
  }
  function regenerate(index: number) { const post = posts[index]; if (!post) return; const imageRefs=post.referenceImages??allImages.filter(i=>i.draftIds.includes(post.id)).map(i=>({id:i.id,purpose:(i.metadata?.purpose||"reference") as ImagePurpose})); if (tooManyReferences(imageRefs.length)) return; setConfirmation({ title: tx("重新生成这篇？"), body: tx("将发送主题和已选参考到当前文本通道，可能产生费用。确认后替换本篇编辑内容，其他帖子和已保存草稿不受影响。") + imageConsent(imageRefs.length), action: tx("确认生成"), run: async () => { const [value] = await managedGenerate({ topic: post.topic, platform: post.platform, count: 1, style, ...(imageRefs.length?{imageReferences:imageRefs,confirmed:true}:{}), ...(post.referenceContext ? { referenceContext: post.referenceContext, confirmed: true } : {}) },true); if (!value) return; setPosts(old => old.map((p, i) => i === index ? {...value,referenceImages:imageRefs} : p)); notify(tx("这篇内容已重新生成")) } }) }
  function deleteDraft(draft: Draft) { setConfirmation({ title: tx("删除这篇草稿？"), body: tx("“{{v0}}”将从草稿库移除，此操作无法撤销。", {v0: draft.title}), action: tx("确认删除"), run: async () => { await mvpApi.delete(draft.id); setDrafts(old => old.filter(p => p.id !== draft.id)); setSelected(null); setNotice(tx("草稿已删除。")) } }) }
  function navigate(next: Page) {
    setPage(next)
    setError('')
  }
  const draftFolders = useLibraryFolders('local-draft')
  const visibleDrafts = draftFolders.filter(drafts).filter(draft =>
    `${draft.title} ${draft.topic} ${draft.body}`.toLowerCase().includes(search.toLowerCase()))
  return <Layout className="mvp-shell mvp-antd-shell">
    {authenticated && <Layout.Sider width={232} theme="light" className="mvp-sider">
      <div className="mvp-brand" aria-label={uiLabel("智枢万象 ZSVerse")}><BrandMark variant="lockup-en" size={30} className="mvp-brand-lockup" alt="ZSVerse" /><BrandMark variant="mark" size={30} className="mvp-brand-mark" alt="ZSVerse" /></div>
      <nav aria-label={tx("主导航")}>{navigation.map(item => {
        const first = item.pages[0]!
        const label = destinationLabel(item)
        const active = item === destination
        const iconKey: Page = active && (page === '闲鱼运营' || page === '小红书运营' || page === '抖音运营') ? page : first
        return <Button key={first} title={label} aria-label={label} type="text" block icon={pageIcons[iconKey]}
          className={`mvp-nav-button ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}
          disabled={busy || !authenticated} onClick={() => navigate(first)}>{label}</Button>
      })}</nav>
    </Layout.Sider>}
    <Layout>
    <Layout.Header className="mvp-page-header">
      {authenticated && <>
      <div>
        <Typography.Title level={1}>
          {page === '闲鱼运营' || page === '小红书运营' || page === '抖音运营'
            ? <PlatformSelector disabled={busy} value={page === '闲鱼运营' ? 'xianyu' : page === '抖音运营' ? 'douyin' : 'xiaohongshu'}
                onChange={value => navigate(value === 'xianyu' ? '闲鱼运营' : value === 'douyin' ? '抖音运营' : '小红书运营')} />
            : page === '智枢 AI 助手' ? <span id="zs-assistant-menu" />
            : page === '草稿库' && billing?.status === 'connected_cloud' ? (language === 'en-US' ? 'Library' : '内容库')
            : page === '订阅与 AI 额度' && !PERSONAL_API ? uiLabel("Credits 钱包") : tx(page)}
        </Typography.Title>
      </div>
      <WaveThemeToggle />
      <Button type="text" onClick={() => selectLanguage(language === 'en-US' ? 'zh-CN' : 'en-US')}>
        {language === 'en-US' ? '中文' : 'EN'}
      </Button>
      </>}
      <div className="desktop-account"><AccountEntry requireLogin={!PERSONAL_API} onAuthenticated={finishAuthenticationCheck} wallet={billing} openWallet={tab=>{sessionStorage.setItem('wallet-open-tab',tab);setPage('订阅与 AI 额度');window.dispatchEvent(new CustomEvent('wallet-open-tab',{detail:tab}))}}/></div>
    </Layout.Header>
    {authenticated && <>
    <Layout.Content role="main" className={`mvp-content ${page === '智枢 AI 助手' || page === 'Image Studio' ? 'conversation-content' : ''}`}>
      {destination.pages.length > 1 && page !== '闲鱼运营' && page !== '小红书运营' && page !== '抖音运营' && page !== '智能发布中心' && <div className="mvp-section-tabs">
        <GlassTabs aria-label={destinationLabel(destination)} value={page} disabled={busy}
          onValueChange={navigate} options={destination.pages.map(value => ({ value, label: tx(value) }))}/>
      </div>}
      <div ref={surface} className="mvp-route">
      {operationError && <Alert type="error" showIcon title={operationError} closable onClose={() => setOperationError('')} role="alert" />}
      <div hidden={page !== '选题采集'}><DiscoveryPage onCreate={({ topic: nextTopic, referenceContext: nextContext, posts: refs }) => { const source = refs[0]?.platform
        if (!source || refs.some(ref => ref.platform !== source)) {
          notify(tx('请选取同一平台的选题。'), 'warning')
          return
        }
        setReferenceImages([])
        setTopic(nextTopic); setPlatform(source); setCount(2); setReferenceContext(nextContext); setReferenceNotice(refs.some(post => !post.rawBody?.trim())); setStyle('专业'); setError(''); setPage('内容创作'); setNotice(tx("已带入选题参考，可编辑主题后开始创作。")) }} /></div>
      <Toast />
      {(page === '闲鱼运营'||page === '小红书运营'||page === '抖音运营') && (() => { const activePlatform: Platform = page === '闲鱼运营' ? 'xianyu' : page === '抖音运营' ? 'douyin' : 'xiaohongshu'; return <div className="zv-stack"><div className="zv-ops-switcher-bar"><GlassTabs aria-label={uiLabel('平台工作区')} value="topics" onValueChange={next => {
          if (next !== 'publish' && next !== 'copy') return
          setPlatform(activePlatform)
          navigate(next === 'publish' ? '智能发布中心' : '内容创作')
        }} options={[{ value: 'topics', label: language === 'en-US' ? 'Topics' : '热门选题' }, { value: 'copy', label: uiLabel('创作文案') }, { value: 'publish', label: uiLabel('智能发布') }]} /></div><PlatformAccessGate platform={activePlatform} onOpenSettings={() => navigate('设置')}><PlatformTopics key={page} platform={activePlatform} onCreate={value=>{
        setReferenceContext('')
        setReferenceNotice(false)
        setReferenceImages([])
        setTopic(value);setPlatform(activePlatform);setPage('内容创作')
      }}/></PlatformAccessGate></div> })()}
      {page === '内容创作' && <>{PERSONAL_API && <div className="mvp-actions"><label>{uiLabel("创作服务")}<UISelect aria-label={uiLabel("创作服务")} value={managed?'account':'channel'} disabled={busy} onChange={e=>{setManaged(e.target.value==='account');setError('')}}><option value="channel">{uiLabel("已配置的文本 API")}</option>{(billing||managed)&&<option value="account" disabled={!billing}>{uiLabel("账户 AI 服务")}</option>}</UISelect></label><span>{managed?'使用账户额度；连接失败时不会切换接口':'使用设置中原有的 API 配置；供应商费用由该 API 账户承担，不扣账户 Credits'}</span></div>}{managed&&PERSONAL_API&&<WorkbenchBilling snapshot={billing} operation="copywriting"/>}{managed&&!billing&&<Alert type="warning" title={PERSONAL_API ? "账户服务未连接，请恢复服务或主动选择已配置的文本 API。不会自动切换或重复请求。" : "暂时无法获取创作额度，请稍后重试。"}/>}
        <div className="desktop-copy-layout creation-stage">
          <CreationBackdrop active={!!posts.length || busy} />
          <section>
            <h2>{language === 'en-US' ? 'Create a post' : '创作请求'}</h2>
            <UIForm className="mvp-composer deep-agent-composer">
              {!supportsComposer() && copyModel.selector}

        <div className="mvp-options"><label>{tx("平台")}<UISelect aria-label={tx("平台")} value={platform} onChange={e => { setPlatform(e.target.value as Platform); setError(''); setNotice('') }}><option value="xiaohongshu">{tx("小红书")}</option><option value="xianyu">{tx("闲鱼")}</option><option value="douyin">{tx("抖音")}</option></UISelect></label><label>{tx("生成数量")}<UISelect aria-label={tx("生成数量")} value={count} onChange={e => setCount(Number(e.target.value))}>{[1, 2, 3].map(n => <option key={n} value={n}>{n}{tx("篇")}</option>)}</UISelect></label><label>{tx("风格")}<UISelect aria-label={tx("风格")} value={style} onChange={e => setStyle(e.target.value)}>{<option value="专业">{tx("专业实用")}</option>}{<option value="真实分享">{tx("真实分享")}</option>}{<option value="轻松自然">{tx("轻松自然")}</option>}</UISelect></label></div>
        {supportsComposer() ? <AssistantComposer model={copyModel.composerModel} text={topic} onTextChange={setTopic}
          maxLength={500} placeholder={tx('创作主题')} inputAriaLabel={tx('创作主题')}
          submitLabel={referenceContext ? tx('开始 AI 创作') : tx('生成帖子')}
          attachLabel={tx('导入图片')}
          busy={busy}
          sendDisabled={!ready || (!config?.configured && !managed) || (managed && (!billing || !!acceptedCopy || !!pendingCopy || copyBlockReason !== null)) || !topic.trim()}
          onSubmit={beginGenerate}
          attachments={referenceImages.map(img => ({ id: img.id, name: img.name, kind: 'image' as const }))}
          maxAttachments={15}
          onRemoveAttachment={removedId => setReferenceImages(old => old.filter(i => i.id !== removedId))}
          pickFile={() => document.querySelector<HTMLButtonElement>('.desktop-copy-hidden-import button')?.click()}
          onFiles={() => document.querySelector<HTMLButtonElement>('.desktop-copy-hidden-import button')?.click()}
          extraTools={
            <VoiceInput disabled={busy} onText={text => setTopic(previous =>
              [previous, text].filter(Boolean).join(' ').slice(0, 500))}
              windowsFallback={() => {
                document.querySelector<HTMLTextAreaElement>('.mvp-composer textarea')?.focus()
                notify(language === 'en-US' ? 'Press Win + H for Windows dictation.' : '按 Win + H 开始 Windows 语音输入。')
              }}
            />
          } /> :
          <label>{tx("创作主题")}<UITextArea aria-label={tx("创作主题")} rows={6} maxLength={500} placeholder={tx("例如：APP定制、小程序开发、企业管理系统定制")} value={topic} onChange={e => setTopic(e.target.value)} /></label>}
        {referenceContext && <div className="mvp-reference-note">{referenceNotice ? tx("该参考选题暂无可读取正文，将基于标题与主题创作。") : tx("已带入真实参考摘要与正文，仅提炼明确内容。")}<ReferenceSources context={referenceContext} /><UIButton disabled={busy} onClick={() => { setReferenceContext(''); setReferenceNotice(false) }}>{tx("移除参考，仅按主题创作")}</UIButton></div>}<div className="desktop-copy-hidden-import" style={{ display: 'none' }}><ImageImport compact referenceOnly disabled={busy} onImported={images=>{const merged=[...referenceImages,...images.filter(i=>!referenceImages.some(r=>r.id===i.id))];if(merged.length>15){notify(tx('最多使用15个参考文件，其余图片已保存在图片草稿库'),'error')}setReferenceImages(merged.slice(0,15));imagesChanged()}}/></div>{managed && <DesktopTask acceptedId={acceptedCopy} onResolved={()=>setLostCopy('')} task={pendingCopy??billing?.tasks?.entries.find(t=>t.operation==='copywriting')}/>}{managed && billing && copyBlockReason && copyBlockReason !== 'quote_pending' && <BillingErrorNotice reason={copyBlockReason} required={activeCopyQuote?.reserve ?? billing.taskAccess?.copywriting?.reserve} available={activeCopyQuote?.availableCredits ?? billing.taskAccess?.copywriting?.availableCredits} onRefresh={() => { setCopyQuoteRetry(v => v + 1); window.dispatchEvent(new Event('billing-task-changed')) }} onRecharge={() => { sessionStorage.setItem('wallet-open-tab', '充值'); setPage('订阅与 AI 额度'); window.dispatchEvent(new CustomEvent('wallet-open-tab', { detail: '充值' })) }} onWallet={() => setPage('订阅与 AI 额度')} />}
        <div className="mvp-actions copy-submit-tools">
        {!supportsComposer() && <UIButton className="primary" disabled={busy || !ready || (!config?.configured && !managed) || (managed && (!billing || !!acceptedCopy || !!pendingCopy || copyBlockReason !== null)) || !topic.trim()} onClick={beginGenerate}>{referenceContext ? tx("开始 AI 创作") : tx("生成帖子")}</UIButton>}<small>{managed ? null : config?.configured ? `${config.name} · ${config.model}` : ready ? tx("先添加一个 AI 通道，再开始创作。") : tx("正在加载配置……")}</small></div>{ready && !config?.configured && !managed && <UIButton onClick={() => setPage('设置')}>{tx("前往设置")}</UIButton>}</UIForm>
          </section>
          <section className="desktop-copy-result">
            <h2>{language === 'en-US' ? 'Results' : '任务结果'}</h2>
            {busy && <UILoading>{tx("正在生成内容……最多等待约 3 分钟，不会自动重试。")}</UILoading>}<PostCarousel key={posts[0]?.id}>{posts.map((draft, index) => <div key={draft.id}><Editor draft={draft} busy={busy} onChange={value => setPosts(old => old.map((p, i) => i === index ? value : p))} onSave={() => billing?.status === 'connected_cloud' ? setArchiveCopyDraft(draft) : void run(() => save(draft))} onRegenerate={() => regenerate(index)} /></div>)}</PostCarousel>
          </section>
        </div>
      </>}
      {page === '草稿库' && (billing?.status === 'connected_cloud' ? <>
        <div className="workflow-library-tabs" role="group" aria-label={language === 'en-US' ? 'Storage' : '存储位置'}>
          <UIButton aria-pressed={!cloudLibrary} onClick={() => setCloudLibrary(false)}>{language === 'en-US' ? 'Local' : '本机'}</UIButton>
          <UIButton aria-pressed={cloudLibrary} onClick={() => setCloudLibrary(true)}>{language === 'en-US' ? 'Cloud' : '云端'}</UIButton>
        </div>
        <UnifiedContentLibrary key={String(cloudLibrary) + billing.requestScope} backend={cloudLibrary ? desktopCloudBackend : localLibrary} />
      </> : <>{!selected?<><div className="workflow-library-tabs" role="tablist" aria-label={tx('草稿类型')}><UIButton role="tab" aria-selected={draftLibrary==='text'} onClick={()=>setDraftLibrary('text')}>{tx('文贴草稿库')}</UIButton><UIButton role="tab" aria-selected={draftLibrary==='images'} onClick={()=>setDraftLibrary('images')}>{tx('图片草稿库')}</UIButton></div>
      {draftLibrary === 'images' ? <ImageLibrary drafts={drafts} onOpenDraft={id => {
        const draft = drafts.find(d => d.id === id)
        if (draft) setSelected({...draft})
      }}/> : <>
        {draftFolders.bar(drafts, draft => draft.title)}
        <label className="mvp-search">{tx('搜索草稿')}
          <UIInput aria-label={tx('搜索草稿')} placeholder={tx('搜索标题、主题或正文')} value={search} onChange={e => setSearch(e.target.value)}/>
        </label>
        <section className="workflow-draft-cards">
          {visibleDrafts.map(draft => {
            const linked = allImages.filter(image => image.draftIds.includes(draft.id))
            return <article key={draft.id}>
              <UIButton onClick={() => setSelected({...draft})}>{draft.title}</UIButton>
              {draftFolders.move(draft.id, draft.title)}
              <p className="zv-platform-badge"><PlatformIcon platform={draft.platform} size={16} decorative /><span>{platformLabel(draft.platform)} · {draft.topic}</span></p>
              <small>{tx('最近修改：')}{displayDate(draft.updatedAt)}</small>
              <p>{tx('配图数量：{{count}}',{count:linked.length})}
                {linked.some(image => image.metadata?.source === 'ai') && <Tag>{tx('AI生成')}</Tag>}
                {linked.some(image => image.metadata?.source === 'imported') && <Tag>{tx('导入')}</Tag>}
              </p>
              <p className="workflow-draft-excerpt">{draft.body}</p>
            </article>
          })}
        </section>
        {!drafts.length && <UIEmpty>{tx('还没有草稿。生成内容后，点击保存草稿。')}</UIEmpty>}
        {drafts.length > 0 && !visibleDrafts.length && <UIEmpty>{tx('没有找到匹配的草稿。')}</UIEmpty>}
      </>}
      </>:<><div className="mvp-actions"><UIButton onClick={()=>setSelected(null)}>{tx('返回草稿库')}</UIButton><PublishDraft key={selected.id} draft={selected} onSave={()=>save(selected)}/></div><div className="workflow-draft-detail"><Editor draft={selected} busy={busy} onChange={setSelected} onSave={()=>void run(()=>save(selected))} onDelete={()=>deleteDraft(selected)} onSaveTemplate={()=>{setTemplateSeed({...selected});setPage('素材模板库')}}/><DraftImages key={selected.id} draftId={selected.id}/></div></>}</>)}
      {page === '素材模板库' && <LibraryPage seed={templateSeed} onConsumeSeed={() => setTemplateSeed(null)} onCreated={draft => { setDrafts(old=>[draft,...old]); setSelected(draft); setPage('草稿库') }} />}
      {page === '智枢 AI 助手' && <ImageWorkbench key="assistant" onSettings={()=>setPage('设置')}/>}
      {page === 'Image Studio' && <ImageWorkbench key="studio" imageStudio onSettings={()=>setPage('设置')}/>}
      {page === '订阅与 AI 额度' && <BillingPanel />}
      {page === '关于我们' && <AboutPage />}
      {page === '智能发布中心' && <div className="zv-stack"><div className="zv-ops-switcher-bar"><GlassTabs aria-label={uiLabel('平台工作区')} value="publish" onValueChange={next => { if (next === 'topics') navigate(platform === 'xianyu' ? '闲鱼运营' : platform === 'douyin' ? '抖音运营' : '小红书运营'); else if (next === 'copy') navigate('内容创作') }} options={[{ value: 'topics', label: language === 'en-US' ? 'Topics' : '热门选题' }, { value: 'copy', label: uiLabel('创作文案') }, { value: 'publish', label: uiLabel('智能发布') }]} /></div><PlatformAccessGate publishLogin platform={platform} onOpenSettings={() => navigate('设置')}><PublishCenter initialPlatform={platform} onOpenSettings={() => navigate('设置')} /></PlatformAccessGate></div>}
      {page === '深度检索' && <ResearchCenter />}
      {page === '设置' && <section className="mvp-settings"><section className="workflow-general-settings"><h2>{tx("界面与语言")}</h2><div className="mvp-options"><ThemePicker /><UISelect aria-label={tx('界面语言')} value={i18n.resolvedLanguage} onChange={e => { dismissToast(); selectLanguage(e.target.value as SiteLanguage) }}><option value="zh-CN">简体中文</option><option value="en-US">English</option></UISelect></div></section><section className="workflow-general-settings"><h2>{language === 'en-US' ? 'Social Platform Sign-In' : '自媒体平台登录管理'}</h2><PlatformLoginSettingsPanel /></section>{PERSONAL_API ? <><ChannelImageSettings key={`${config?.name}-${config?.model}-${config?.baseUrl}`}/><p>{tx("保存配置不会发起 API 请求。")}</p><label>{tx("通道类型")}<UISelect aria-label={tx("通道类型")} value={form.family} onChange={e => { const family = e.target.value; setForm(old => ({ ...old, family, ...(family === 'openai' ? { baseUrl: 'https://api.openai.com', protocol: 'responses' } : family === 'dasein' ? { baseUrl: 'https://api.daseinai.xyz', protocol: 'responses' } : {}) })) }}><option value="dasein">DaseinAI</option><option value="openai">{tx("OpenAI 官方")}</option><option value="compatible">{tx("OpenAI 兼容中转站")}</option><option value="custom">{tx("自定义")}</option></UISelect></label><label>{tx("通道名称")}<UIInput aria-label={tx("通道名称")} maxLength={80} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label><label>{tx("接口地址")}<UIInput aria-label={tx("接口地址")} placeholder={tx("https://api.example.com 或 https://api.example.com/v1")} value={form.baseUrl} onChange={e => setForm({ ...form, baseUrl: e.target.value })} /></label><label>{tx("API 密钥")}<UIInput aria-label={tx("API 密钥")} type="password" autoComplete="new-password" placeholder={config?.configured ? tx("已安全保存；留空保留当前密钥") : tx("输入 API 密钥")} value={form.apiKey} onChange={e => setForm({ ...form, apiKey: e.target.value })} /></label><label>{tx("模型名称")}<UIInput aria-label={tx("模型名称")} maxLength={128} placeholder={tx("从服务商控制台复制一个准确模型 ID")} value={form.model} onChange={e => setForm({ ...form, model: e.target.value })} /></label><details><summary>{tx("高级选项")}</summary><label>{tx("兼容协议")}<UISelect aria-label={tx("兼容协议")} value={form.protocol} onChange={e => setForm({ ...form, protocol: e.target.value })}><option value="chat_completions">{tx("聊天补全（Chat Completions）")}</option><option value="responses">{tx("响应接口（Responses）")}</option></UISelect></label></details><div className="mvp-actions"><UIButton className="primary" disabled={busy || !ready || !form.name.trim() || !form.baseUrl.trim() || !form.model.trim()} onClick={() => void run(async () => { applyConfig(await mvpApi.saveConfig(form)); setNotice(tx("配置已保存，尚未验证文本 API。")) })}>{tx("保存配置")}</UIButton><UIButton disabled={busy || !config?.configured} onClick={() => setConfirmation({ title: tx("测试文本 API？"), body: tx("使用已保存的 {{v0}} / {{v1}} 发送一次简短文本请求，可能产生费用。不重试，不切换通道。未保存的改动不会用于此次测试。", {v0: config?.name, v1: config?.model}), action: tx("确认测试"), run: async () => { try { const output = await mvpApi.testText(); setNotice(tx("文本 API 已返回内容：{{v0}}", {v0: output})) } finally { const latest = await mvpApi.status(); setConfig(latest) } } })}>{tx("测试文本 API")}</UIButton></div><p>{tx("配置：")}{config?.configured ? tx("已完成") : tx("未完成")}<br />{tx("最近测试：")}{config?.lastTest ? config.lastTest.replace('成功', tx('成功')).replace('失败', tx('失败')) : tx('尚未测试')}</p><details className="studio-help"><summary>{tx("使用说明")}</summary><p>{tx("密钥仅保存到 Windows 安全凭据存储，不进入草稿数据库。主题与文案会发送到你配置的文本服务；草稿保存在本机。选题采集仅将主题发送至所选平台，并在独立浏览器中读取公开搜索结果；不读取密码或导出 Cookie。不自动调用联网或图片 API，不自动发布。")}</p></details></> : <section className="account-service-settings"><h2>{uiLabel("隐私与服务")}</h2><details><summary>{uiLabel("AI 使用与 Credits")}</summary><p>{uiLabel("生成任务会将本次请求和选定的参考资料发给 AI 服务处理。余额与实际消耗可在 Credits 钱包查看。")}</p></details><details><summary>{uiLabel("素材与账户帮助")}</summary><p>{uiLabel("可在内容库管理已保存的资料。订单、退款和账户注销可通过「关于我们」联系客户服务。")}</p></details></section>}<UIButton disabled={busy} onClick={() => void run(() => mvpApi.openFolder())}>{tx("打开数据文件夹")}</UIButton></section>}
      </div>
    </Layout.Content></>} {!authenticated && <div className="workspace-welcome"><BrandMark variant="mark" size={72}/><strong>{uiLabel("智枢万象")}</strong><span>ZSVerse</span></div>}</Layout>{archiveCopyDraft && <SaveToCloudFolderModal open={!!archiveCopyDraft} onClose={() => setArchiveCopyDraft(null)} backend={localLibrary} initialTitle={archiveCopyDraft.title} initialText={archiveCopyDraft.body} initialPlatform={archiveCopyDraft.platform} initialTags={archiveCopyDraft.tags} />}{confirmation && <UIDialog title={confirmation.title} onClose={() => setConfirmation(null)}><p>{confirmation.body}</p><div className="mvp-actions"><UIButton autoFocus onClick={() => setConfirmation(null)}>{tx("取消")}</UIButton><UIButton className="primary" disabled={busy} onClick={() => { const action = confirmation.run; setConfirmation(null); void run(action) }}>{confirmation.action}</UIButton></div></UIDialog>}
  </Layout>
}

