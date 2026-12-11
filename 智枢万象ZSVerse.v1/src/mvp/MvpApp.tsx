import {label as uiLabel} from '../web/siteLocale'
import ResearchCenter from '../features/platform/ResearchCenter'
import PublishCenter from '../features/platform/PublishCenter'
import {SearchOutlined,SendOutlined} from '@ant-design/icons'
import { AccountEntry } from '../features/billing/AccountEntry'
import { PERSONAL_API } from '../appMode'
import { BrandMark } from '../components/BrandMark'
import { WorkbenchBilling, useWorkbenchBilling } from '../features/billing/WorkbenchBilling'
import ImageWorkbench from './ImageWorkbench'
import ImageImport from './ImageImport'
import {imagesChanged} from './imageWorkflow'
import ImageThumbnail from './ImageThumbnail'
import ImageLibrary from './ImageLibrary'
import {useLibraryImages} from './useLibraryImages'
import {type LibraryImage,type ImagePurpose} from './libraryApi'
import ChannelImageSettings from './ChannelImageSettings'
import BillingPanel from './BillingPanel'
import PublishDraft from './PublishDraft'
import './workflow.css'
import { ThemePicker } from '../components/AntdProvider'
import { selectLanguage, useSiteLanguage, type SiteLanguage } from '../web/siteLocale'
import { tx, displayDate } from './locale'
import { UITextArea, UISelect, UIButton, UIInput, UIDialog , UIEmpty, UILoading, UIForm } from './ui'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Alert, Button, Layout, Segmented, Tag, Typography } from 'antd'
import { MessageOutlined, AppstoreOutlined, CalendarOutlined, CompassOutlined, SettingOutlined, SnippetsOutlined, WalletOutlined } from '@ant-design/icons'
import { mvpApi, type Config, type ConfigInput, type Draft, type Platform } from './api'
import './mvp.css'
import './workbench.css'
import './conversation.css'
import DiscoveryPage from './DiscoveryPage'
import ReferenceSources from './ReferenceSources'
import Toast from './ToastViewport'
import Editor from './DraftEditor'
import LibraryPage from './LibraryPage'
import DraftImages from './DraftImages'
import AboutPage from './AboutPage'
import { InfoCircleOutlined } from '@ant-design/icons'
import { notify, dismissToast } from './toast'
import { useTranslation } from 'react-i18next'
import { useWorkspaceMotion } from '../components/workspaceMotion'
import { revealDesktop } from '../components/desktopStartup'
import { BookOpen, Image as ImageIcon, ShoppingBag } from 'lucide-react'

type Page = '闲鱼运营' | '小红书运营' | '智能发布中心' | '深度检索' | '内容创作' | '选题采集' | '草稿库' | '素材模板库' | '智枢 AI 助手' | 'Image Studio' | '订阅与 AI 额度' | '关于我们' | '设置'
type Confirmation = { title: string; body: string; action: string; run: () => Promise<void> }
const emptyConfig: ConfigInput = { name: '', baseUrl: '', model: '', family: 'compatible', protocol: 'chat_completions', apiKey: '' }
const pageIcons: Record<Page, ReactNode> = {
  '闲鱼运营': <ShoppingBag size={17}/>, '小红书运营': <BookOpen size={17}/>, 'Image Studio': <ImageIcon size={17}/>,
 '智能发布中心': <SendOutlined />, '深度检索': <SearchOutlined />,
  '内容创作': <AppstoreOutlined />,
  '选题采集': <CompassOutlined />,
  '草稿库': <SnippetsOutlined />,
  '素材模板库': <CalendarOutlined />,
  '智枢 AI 助手': <MessageOutlined />,
  '订阅与 AI 额度': <WalletOutlined />,
  '关于我们': <InfoCircleOutlined />,
  '设置': <SettingOutlined />,
}
const navigation: { label?: [string, string]; pages: Page[] }[] = [
  { pages: ['闲鱼运营'] },
  { pages: ['小红书运营'] },
  { label: ['市场研究', 'Market research'], pages: ['深度检索', '选题采集'] },
  { pages: ['内容创作'] },
  { pages: ['智枢 AI 助手'] },
  { pages: ['Image Studio'] },
  { label: ['内容库', 'Content library'], pages: ['草稿库', '素材模板库'] },
  { label: ['智能发布', 'Publishing'], pages: ['智能发布中心'] },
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
  return <MvpWorkspace key={identityRevision} initialPage={identityRevision?'订阅与 AI 额度':'内容创作'}/>
}
function MvpWorkspace({initialPage}:{initialPage:Page}) {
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
  const billing = useWorkbenchBilling('workspace')
  const [authenticated, setAuthenticated] = useState(PERSONAL_API)
  const finishAuthenticationCheck = useCallback((allowed: boolean) => {
    setAuthenticated(allowed)
    revealDesktop()
  }, [])
  useEffect(() => { if (PERSONAL_API) revealDesktop() }, [])
  const [managed, setManaged] = useState(!PERSONAL_API)
  const managedGenerate = (input: Parameters<typeof mvpApi.generate>[0]) => managed ? mvpApi.generate(input, true) : mvpApi.generate(input)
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
  function applyConfig(value: Config | null) { setConfig(value); if (value) setForm({ name: value.name, baseUrl: value.baseUrl, model: value.model, family: value.family, protocol: value.protocol, apiKey: '' }) }
  useEffect(() => { if (!PERSONAL_API) { setReady(true); return } let active = true; mvpApi.status().then(value => { if (active) applyConfig(value) }).catch(e => { if (active) setError(readableError(e)) }).finally(() => { if (active) setReady(true) }); return () => { active = false } }, [])
  useEffect(() => { if (page !== '草稿库') return; let active = true; mvpApi.list().then(value => { if (active) setDrafts(value) }).catch(e => { if (active) setError(readableError(e)) }); return () => { active = false } }, [page])
  async function run(action: () => Promise<void>) { if (running.current) return; running.current = true; setBusy(true); setError(''); setNotice(''); try { await action() } catch (e) { setError(readableError(e)) } finally { running.current = false; setBusy(false); window.dispatchEvent(new Event('billing-task-changed')) } }
  async function save(draft: Draft) { const value = {...await mvpApi.save(draft),referenceImages:undefined}; setPosts(old => old.map(p => p.id === draft.id ? value : p)); setDrafts(old => [...old.filter(p => p.id !== draft.id), value]); setSelected(old => old?.id === draft.id ? value : old); imagesChanged(); setNotice(tx("草稿已保存。")) }
  function beginGenerate() {
    if (running.current || confirmation) return;
    const action = async () => { const refs=referenceImages.map(i=>({id:i.id,purpose:(i.metadata?.purpose||"reference") as ImagePurpose})); const generated = await managedGenerate({ topic: topic.trim(), platform, count, style, ...(referenceContext ? { referenceContext, confirmed: true } : {}), ...(refs.length?{imageReferences:refs,confirmed:true}:{}) }); setPosts(generated.map(d=>({...d,referenceImages:refs}))); notify(tx("AI 创作已完成")) }
    if (referenceContext || referenceImages.length) setConfirmation({ title: tx("确认开始 AI 创作？"), body: managed ? tx("生成 {{count}} 篇文案。图片参考仅使用文件名。", {count}) : tx("使用 {{v0}} / {{v1}} 生成 {{v2}} 篇。将发送主题和已选真实参考信息，服务商可能按量计费，实际费用以服务商账单为准。不调用联网检索或图片接口，也不会自动重试。", {v0: config?.name, v1: config?.model, v2: count}), action: tx("确认创作"), run: action })
    else void run(action)
  }
  function regenerate(index: number) { const post = posts[index]; if (!post) return; const imageRefs=post.referenceImages??allImages.filter(i=>i.draftIds.includes(post.id)).map(i=>({id:i.id,purpose:(i.metadata?.purpose||"reference") as ImagePurpose})); setConfirmation({ title: tx("重新生成这篇？"), body: tx("将发送主题和已选参考到当前文本通道，可能产生费用。确认后替换本篇编辑内容，其他帖子和已保存草稿不受影响。"), action: tx("确认生成"), run: async () => { const [value] = await managedGenerate({ topic: post.topic, platform: post.platform, count: 1, style, ...(imageRefs.length?{imageReferences:imageRefs,confirmed:true}:{}), ...(post.referenceContext ? { referenceContext: post.referenceContext, confirmed: true } : {}) }); if (!value) throw new Error("Empty response"); setPosts(old => old.map((p, i) => i === index ? {...value,referenceImages:imageRefs} : p)); notify(tx("这篇内容已重新生成")) } }) }
  function deleteDraft(draft: Draft) { setConfirmation({ title: tx("删除这篇草稿？"), body: tx("“{{v0}}”将从草稿库移除，此操作无法撤销。", {v0: draft.title}), action: tx("确认删除"), run: async () => { await mvpApi.delete(draft.id); setDrafts(old => old.filter(p => p.id !== draft.id)); setSelected(null); setNotice(tx("草稿已删除。")) } }) }
  function navigate(next: Page) {
    setPage(next)
    setError('')
  }
  return <Layout className="mvp-shell mvp-antd-shell">
    <Layout.Sider width={220} theme="dark" className="mvp-sider">
      <div className="mvp-brand" aria-label={uiLabel("智枢万象 ZSVerse")}><BrandMark className="mvp-brand-mark" /><span>{uiLabel("智枢万象")}</span><small>ZSVerse</small></div>
      <nav aria-label={tx("主导航")}>{navigation.map(item => {
        const first = item.pages[0]!
        const label = destinationLabel(item)
        const active = item === destination
        return <Button key={first} title={label} aria-label={label} type="text" block icon={pageIcons[first]}
          className={`mvp-nav-button ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}
          disabled={busy || !authenticated} onClick={() => navigate(first)}>{label}</Button>
      })}</nav>
      <div className="mvp-sidebar-account"><AccountEntry requireLogin={!PERSONAL_API} onAuthenticated={finishAuthenticationCheck} wallet={billing} openWallet={tab=>{sessionStorage.setItem('wallet-open-tab',tab);setPage('订阅与 AI 额度');window.dispatchEvent(new CustomEvent('wallet-open-tab',{detail:tab}))}}/></div>
    </Layout.Sider>
    <Layout>{authenticated && <><Layout.Header className="mvp-page-header"><div><Typography.Title level={1}>{page === '订阅与 AI 额度' && !PERSONAL_API ? uiLabel("Credits 钱包") : tx(page)}</Typography.Title>{page !== '智枢 AI 助手' && <Typography.Paragraph>{page === '智能发布中心' ? uiLabel("准备图文与商品资料，人工确认最终发布。") : page === '深度检索' ? uiLabel("按平台整理选题和互动数据。") : page === '内容创作' ? tx("一个主题，几种角度。生成后自由修改，再保存草稿。") : page === '选题采集' ? tx("搜索真实帖子，保存值得参考的内容。") : page === '草稿库' ? tx("保存的文字，随时接着写。") : page === '素材模板库' ? tx("把好文字和图片留存下来，再次使用。") : page === '订阅与 AI 额度' ? tx("查看 Credits 余额、充值和使用记录。") : page === '关于我们' ? tx("了解产品能力、服务边界与版本信息。") : tx(PERSONAL_API ? "统一管理文字与图片创作的 AI 通道。" : "管理界面偏好与账户服务。")}</Typography.Paragraph>}</div></Layout.Header>
    <Layout.Content role="main" className={`mvp-content ${page === '智枢 AI 助手' || page === 'Image Studio' ? 'conversation-content' : ''}`}>
      {destination.pages.length > 1 && <div className="mvp-section-tabs">
        <Segmented aria-label={destinationLabel(destination)} value={page} disabled={busy}
          onChange={navigate} options={destination.pages.map(value => ({ value, label: tx(value) }))}/>
      </div>}
      <div ref={surface} className="mvp-route">
      {operationError && <Alert type="error" showIcon title={operationError} closable onClose={() => setOperationError('')} role="alert" />}
      <div hidden={page !== '选题采集'}><DiscoveryPage onCreate={({ topic: nextTopic, referenceContext: nextContext, posts: refs }) => { setTopic(nextTopic); setPlatform('xiaohongshu'); setCount(2); setReferenceContext(nextContext); setReferenceNotice(refs.some(post => !post.rawBody?.trim())); setStyle('专业'); setError(''); setPage('内容创作'); setNotice(tx("已带入选题参考，可编辑主题后开始创作。")) }} /></div>
      <Toast />
      {(page === '闲鱼运营'||page === '小红书运营') && <PublishCenter key={page} initialPlatform={page === '闲鱼运营' ? 'xianyu' : 'xiaohongshu'}/>}
      {page === '内容创作' && <>{PERSONAL_API && <div className="mvp-actions"><label>{uiLabel("创作服务")}<UISelect aria-label={uiLabel("创作服务")} value={managed?'account':'channel'} disabled={busy} onChange={e=>{setManaged(e.target.value==='account');setError('')}}><option value="channel">{uiLabel("已配置的文本 API")}</option>{(billing||managed)&&<option value="account" disabled={!billing}>{uiLabel("账户 AI 服务")}</option>}</UISelect></label><span>{managed?'使用账户额度；连接失败时不会切换接口':'使用设置中原有的 API 配置；供应商费用由该 API 账户承担，不扣账户 Credits'}</span></div>}{managed&&PERSONAL_API&&<WorkbenchBilling snapshot={billing} operation="copywriting"/>}{managed&&!billing&&<Alert type="warning" title={PERSONAL_API ? "账户服务未连接，请恢复服务或主动选择已配置的文本 API。不会自动切换或重复请求。" : "暂时无法获取创作额度，请稍后重试。"}/>}<UIForm className="mvp-composer"><label>{tx("创作主题")}<UITextArea aria-label={tx("创作主题")} rows={3} maxLength={500} placeholder={tx("例如：APP定制、小程序开发、企业管理系统定制")} value={topic} onChange={e => setTopic(e.target.value)} /></label><div className="mvp-options"><label>{tx("平台")}<UISelect aria-label={tx("平台")} value={platform} onChange={e => { setPlatform(e.target.value as Platform); setError(''); setNotice('') }}><option value="xiaohongshu">{tx("小红书")}</option><option value="xianyu">{tx("闲鱼")}</option></UISelect></label><label>{tx("生成数量")}<UISelect aria-label={tx("生成数量")} value={count} onChange={e => setCount(Number(e.target.value))}>{[1, 2, 3].map(n => <option key={n} value={n}>{n}{tx("篇")}</option>)}</UISelect></label><label>{tx("风格")}<UISelect aria-label={tx("风格")} value={style} onChange={e => setStyle(e.target.value)}>{<option value="专业">{tx("专业实用")}</option>}{<option value="真实分享">{tx("真实分享")}</option>}{<option value="轻松自然">{tx("轻松自然")}</option>}</UISelect></label></div>{referenceContext && <div className="mvp-reference-note">{referenceNotice ? tx("该参考选题暂无可读取正文，将基于标题与主题创作。") : tx("已带入真实参考摘要与正文，仅提炼明确内容。")}<ReferenceSources context={referenceContext} /><UIButton disabled={busy} onClick={() => { setReferenceContext(''); setReferenceNotice(false) }}>{tx("移除参考，仅按主题创作")}</UIButton></div>}<section className="workflow-reference-images"><h3>{tx('参考图片')}</h3><ImageImport compact referenceOnly disabled={busy} onImported={images=>{const merged=[...referenceImages,...images.filter(i=>!referenceImages.some(r=>r.id===i.id))];if(merged.length>9){notify(tx('最多使用9张参考图片，其余图片已保存在图片草稿库'),'error')}setReferenceImages(merged.slice(0,9));imagesChanged()}}/>{!!referenceImages.length&&<><div className="workflow-reference-grid">{referenceImages.map(image=><article key={image.id}><ImageThumbnail image={image}/><p title={image.name}>{image.name}</p><UIButton className="reference-remove" aria-label={tx('移除引用')} disabled={busy} onClick={()=>setReferenceImages(old=>old.filter(i=>i.id!==image.id))}>×</UIButton></article>)}</div></>}</section><div className="mvp-actions"><UIButton className="primary" disabled={busy || !ready || (!config?.configured && !managed) || (managed && !billing) || !topic.trim()} onClick={beginGenerate}>{referenceContext ? tx("开始 AI 创作") : tx("生成帖子")}</UIButton><small>{managed ? null : config?.configured ? `${config.name} · ${config.model}` : ready ? tx("先添加一个 AI 通道，再开始创作。") : tx("正在加载配置……")}</small></div>{ready && !config?.configured && !managed && <UIButton onClick={() => setPage('设置')}>{tx("前往设置")}</UIButton>}</UIForm>{busy && <UILoading>{tx("正在生成内容……最多等待约 3 分钟，不会自动重试。")}</UILoading>}{!posts.length && !busy && <UIEmpty><strong>{tx("尚未生成内容")}</strong><p>{tx("填写主题，选择平台和风格，开始创作。")}</p></UIEmpty>}{!!posts.length && <div className="studio-section-heading"><h2>{tx("本次生成")}</h2><Tag>{posts.length} {tx("篇待编辑内容")}</Tag></div>}<section className="mvp-post-grid">{posts.map((draft, index) => <Editor key={draft.id} draft={draft} busy={busy} onChange={value => setPosts(old => old.map((p, i) => i === index ? value : p))} onSave={() => void run(() => save(draft))} onRegenerate={() => regenerate(index)} />)}</section></>}
      {page === '草稿库' && <>{!selected?<><div className="workflow-library-tabs" role="tablist" aria-label={tx('草稿类型')}><UIButton role="tab" aria-selected={draftLibrary==='text'} onClick={()=>setDraftLibrary('text')}>{tx('文贴草稿库')}</UIButton><UIButton role="tab" aria-selected={draftLibrary==='images'} onClick={()=>setDraftLibrary('images')}>{tx('图片草稿库')}</UIButton></div>
      {draftLibrary==='images'?<ImageLibrary drafts={drafts} onOpenDraft={id=>{const draft=drafts.find(d=>d.id===id);if(draft)setSelected({...draft})}}/>:<><label className="mvp-search">{tx('搜索草稿')}<UIInput aria-label={tx('搜索草稿')} placeholder={tx('搜索标题、主题或正文')} value={search} onChange={e=>setSearch(e.target.value)}/></label><section className="workflow-draft-cards">{drafts.filter(d=>`${d.title} ${d.topic} ${d.body}`.toLowerCase().includes(search.toLowerCase())).map(d=>{const linked=allImages.filter(i=>i.draftIds.includes(d.id));return <article key={d.id}><UIButton onClick={()=>setSelected({...d})}>{d.title}</UIButton><p>{d.platform==='xiaohongshu'?tx('小红书'):tx('闲鱼')} · {d.topic}</p><small>{tx('最近修改：')}{displayDate(d.updatedAt)}</small><p>{tx('配图数量：{{count}}',{count:linked.length})}{linked.some(i=>i.metadata?.source==='ai')&&<Tag>{tx('AI生成')}</Tag>}{linked.some(i=>i.metadata?.source==='imported')&&<Tag>{tx('导入')}</Tag>}</p><p className="workflow-draft-excerpt">{d.body}</p></article>})}</section>{!drafts.length&&<UIEmpty>{tx('还没有草稿。生成内容后，点击保存草稿。')}</UIEmpty>}{drafts.length>0&&!drafts.some(d=>`${d.title} ${d.topic} ${d.body}`.toLowerCase().includes(search.toLowerCase()))&&<UIEmpty>{tx('没有找到匹配的草稿。')}</UIEmpty>}</>}
      </>:<><div className="mvp-actions"><UIButton onClick={()=>setSelected(null)}>{tx('返回草稿库')}</UIButton><PublishDraft key={selected.id} draft={selected} onSave={()=>save(selected)}/></div><div className="workflow-draft-detail"><Editor draft={selected} busy={busy} onChange={setSelected} onSave={()=>void run(()=>save(selected))} onDelete={()=>deleteDraft(selected)} onSaveTemplate={()=>{setTemplateSeed({...selected});setPage('素材模板库')}}/><DraftImages key={selected.id} draftId={selected.id}/></div></>}</>}
      {page === '素材模板库' && <LibraryPage seed={templateSeed} onConsumeSeed={() => setTemplateSeed(null)} onCreated={draft => { setDrafts(old=>[draft,...old]); setSelected(draft); setPage('草稿库') }} />}
      {page === '智枢 AI 助手' && <ImageWorkbench onSettings={()=>setPage('设置')}/>}
      {page === 'Image Studio' && <ImageWorkbench imageStudio onSettings={()=>setPage('设置')}/>}
      {page === '订阅与 AI 额度' && <BillingPanel />}
      {page === '关于我们' && <AboutPage />}
      {page === '智能发布中心' && <PublishCenter />}
      {page === '深度检索' && <ResearchCenter />}
      {page === '设置' && <section className="mvp-settings"><section className="workflow-general-settings"><h2>{tx("界面与语言")}</h2><div className="mvp-options"><ThemePicker /><UISelect aria-label={tx('界面语言')} value={i18n.resolvedLanguage} onChange={e => { dismissToast(); selectLanguage(e.target.value as SiteLanguage) }}><option value="zh-CN">简体中文</option><option value="en-US">English</option></UISelect></div></section>{PERSONAL_API ? <><ChannelImageSettings key={`${config?.name}-${config?.model}-${config?.baseUrl}`}/><p>{tx("保存配置不会发起 API 请求。")}</p><label>{tx("通道类型")}<UISelect aria-label={tx("通道类型")} value={form.family} onChange={e => { const family = e.target.value; setForm(old => ({ ...old, family, ...(family === 'openai' ? { baseUrl: 'https://api.openai.com', protocol: 'responses' } : family === 'dasein' ? { baseUrl: 'https://api.daseinai.xyz', protocol: 'responses' } : {}) })) }}><option value="dasein">DaseinAI</option><option value="openai">{tx("OpenAI 官方")}</option><option value="compatible">{tx("OpenAI 兼容中转站")}</option><option value="custom">{tx("自定义")}</option></UISelect></label><label>{tx("通道名称")}<UIInput aria-label={tx("通道名称")} maxLength={80} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label><label>{tx("接口地址")}<UIInput aria-label={tx("接口地址")} placeholder={tx("https://api.example.com 或 https://api.example.com/v1")} value={form.baseUrl} onChange={e => setForm({ ...form, baseUrl: e.target.value })} /></label><label>{tx("API 密钥")}<UIInput aria-label={tx("API 密钥")} type="password" autoComplete="new-password" placeholder={config?.configured ? tx("已安全保存；留空保留当前密钥") : tx("输入 API 密钥")} value={form.apiKey} onChange={e => setForm({ ...form, apiKey: e.target.value })} /></label><label>{tx("模型名称")}<UIInput aria-label={tx("模型名称")} maxLength={128} placeholder={tx("从服务商控制台复制一个准确模型 ID")} value={form.model} onChange={e => setForm({ ...form, model: e.target.value })} /></label><details><summary>{tx("高级选项")}</summary><label>{tx("兼容协议")}<UISelect aria-label={tx("兼容协议")} value={form.protocol} onChange={e => setForm({ ...form, protocol: e.target.value })}><option value="chat_completions">{tx("聊天补全（Chat Completions）")}</option><option value="responses">{tx("响应接口（Responses）")}</option></UISelect></label></details><div className="mvp-actions"><UIButton className="primary" disabled={busy || !ready || !form.name.trim() || !form.baseUrl.trim() || !form.model.trim()} onClick={() => void run(async () => { applyConfig(await mvpApi.saveConfig(form)); setNotice(tx("配置已保存，尚未验证文本 API。")) })}>{tx("保存配置")}</UIButton><UIButton disabled={busy || !config?.configured} onClick={() => setConfirmation({ title: tx("测试文本 API？"), body: tx("使用已保存的 {{v0}} / {{v1}} 发送一次简短文本请求，可能产生费用。不重试，不切换通道。未保存的改动不会用于此次测试。", {v0: config?.name, v1: config?.model}), action: tx("确认测试"), run: async () => { try { const output = await mvpApi.testText(); setNotice(tx("文本 API 已返回内容：{{v0}}", {v0: output})) } finally { const latest = await mvpApi.status(); setConfig(latest) } } })}>{tx("测试文本 API")}</UIButton></div><p>{tx("配置：")}{config?.configured ? tx("已完成") : tx("未完成")}<br />{tx("最近测试：")}{config?.lastTest ? config.lastTest.replace('成功', tx('成功')).replace('失败', tx('失败')) : tx('尚未测试')}</p><details className="studio-help"><summary>{tx("使用说明")}</summary><p>{tx("密钥仅保存到 Windows 安全凭据存储，不进入草稿数据库。主题与文案会发送到你配置的文本服务；草稿保存在本机。选题采集仅将主题发送至所选平台，并在独立浏览器中读取公开搜索结果；不读取密码或导出 Cookie。不自动调用联网或图片 API，不自动发布。")}</p></details></> : <section className="account-service-settings"><h2>{uiLabel("隐私与服务")}</h2><details><summary>{uiLabel("AI 使用与 Credits")}</summary><p>{uiLabel("生成任务会将本次请求和选定的参考资料发给 AI 服务处理。余额与实际消耗可在 Credits 钱包查看。")}</p></details><details><summary>{uiLabel("素材与账户帮助")}</summary><p>{uiLabel("可在内容库管理已保存的资料。订单、退款和账户注销可通过「关于我们」联系客户服务。")}</p></details></section>}<UIButton disabled={busy} onClick={() => void run(() => mvpApi.openFolder())}>{tx("打开数据文件夹")}</UIButton></section>}
      </div>
    </Layout.Content></>} {!authenticated && <div className="workspace-welcome"><BrandMark size={94}/><strong>{uiLabel("智枢万象")}</strong><span>ZSVerse</span></div>}</Layout>{confirmation && <UIDialog title={confirmation.title} onClose={() => setConfirmation(null)}><p>{confirmation.body}</p><div className="mvp-actions"><UIButton autoFocus onClick={() => setConfirmation(null)}>{tx("取消")}</UIButton><UIButton className="primary" disabled={busy} onClick={() => { const action = confirmation.run; setConfirmation(null); void run(action) }}>{confirmation.action}</UIButton></div></UIDialog>}
  </Layout>
}

