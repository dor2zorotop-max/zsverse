import {label as uiLabel} from './siteLocale'
import { loadRegionalLanguage } from './siteLocale'
import { StrictMode, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Alert, Avatar, Button, ConfigProvider, Drawer, Dropdown, Segmented, Tabs } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import enUS from 'antd/locale/en_US'
import { BookOpen, Download, FileText, Image, Menu, MessageSquare, ScanSearch, Send, Settings, ShoppingBag, Sparkles, Wallet } from 'lucide-react'
import '../i18n'
import '../mvp/mvp.css'
import '../mvp/workflow.css'
import '../features/billing/wallet.css'
import './app.css'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { BrandMark } from '../components/BrandMark'
import { useWorkspaceMotion } from '../components/workspaceMotion'
import { configurePlatformTransport } from '../features/platform/api'
import ResearchCenter from '../features/platform/ResearchCenter'
import PublishCenter from '../features/platform/PublishCenter'
import type { Draft } from '../mvp/api'
import Assets from './Assets'
import { AccountGate, AccountSettings } from './Account'
import { Billing } from './Billing'
import { useAccountAvatar } from '../features/billing/AccountAvatar'
import { Studio } from './Studio'
import { Workspace } from './Workspace'
import { accountApi, hasWebSession, openPlatformUrl, post, setSessionToken, WebApiError, type Account, type Session } from './api'
import { createPublishStorage } from './publishStorage'
import { useOperation } from './shared'
import { selectLanguage, useAccountLanguage, useSiteLanguage } from './siteLocale'
import { webLanguageService } from './api'

configurePlatformTransport({request:input=>post('/v1/platform/action',input),open:openPlatformUrl})

const nav = [
  {title:'运营', items:[
    {label:'闲鱼运营',icon:ShoppingBag, views:[{id:'xianyu',label:'闲鱼运营'}]},
    {label:'小红书运营',icon:BookOpen, views:[{id:'xiaohongshu',label:'小红书运营'}]},
    {label:'市场研究',icon:ScanSearch, views:[{id:'research',label:'市场研究'}]},
  ]},
  {title:'创作', items:[
    {label:'内容创作',icon:Sparkles, views:[{id:'copy',label:'内容创作'}]},
    {label:'智枢 AI 助手',icon:MessageSquare, views:[{id:'assistant',label:'智枢 AI 助手'}]},
    {label:'Image Studio',icon:Image, views:[{id:'image',label:'Image Studio'}]},
    {label:'内容库',icon:FileText, views:[
      {id:'drafts',label:'草稿'},{id:'templates',label:'模板'},{id:'assets',label:'图片素材'},
    ]},
    {label:'智能发布',icon:Send, views:[{id:'publish',label:'智能发布'}]},
  ]},
  {title:'账户', items:[
    {label:'Credits 钱包',icon:Wallet, views:[
      {id:'wallet',label:'余额'},{id:'recharge',label:'充值'},{id:'orders',label:'订单'},
      {id:'usage',label:'使用记录'},{id:'lottery',label:'抽奖活动'},
    ]},
    {label:'账户设置',icon:Settings, views:[{id:'settings',label:'账户设置'}]},
  ]},
] as const
type Destination = typeof nav[number]['items'][number]
type Route = Destination['views'][number]['id']
const destinations: Destination[] = nav.flatMap<Destination>(group=>[...group.items])
const pages = destinations.flatMap<{id:Route;label:string}>(destination=>[...destination.views])
const englishNavigation: Record<string,string> = {
  '运营':'Operations', '创作':'Create', '账户':'Account', '闲鱼运营':'Xianyu', '小红书运营':'Xiaohongshu',
  '市场研究':'Market research', '内容创作':'Copywriting', '智枢 AI 助手':'AI assistant', '内容库':'Content library',
  '草稿':'Drafts', '模板':'Templates', '图片素材':'Images', '智能发布':'Publishing', 'Credits 钱包':'Credits wallet',
  '余额':'Balance', '充值':'Top up', '订单':'Orders', '使用记录':'Usage', '抽奖活动':'Rewards', '账户设置':'Account settings',
}
function selectedRoute(): Route {
  const hash = location.hash.slice(1)
  return pages.find(item=>item.id===hash)?.id ?? ({leads:'research',analytics:'xianyu',member:'wallet'} as Record<string,Route>)[hash] ?? 'copy'
}

function Nav({selected,onSelect}: {selected: Route; onSelect: (page: Route)=>void}) {
  const {copy,language} = useSiteLanguage()
  const labelFor = (label:string) => language==='en-US' ? englishNavigation[label] ?? label : label
  return <nav aria-label={copy(['工作台导航','Workspace navigation'])} className="zv-nav">
    {nav.map(group=><div key={group.title} className="zv-nav-group"><p>{labelFor(group.title)}</p>
      {group.items.map(({label,icon:Icon,views})=>{
        const active = views.some(view=>view.id===selected)
        const id = views[0].id
        return <a key={id} href={`#${id}`} aria-current={active?'page':undefined} onClick={event=>{
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          onSelect(id)
        }}><Icon size={17} aria-hidden="true"/>{labelFor(label)}</a>
      })}
    </div>)}
  </nav>
}

function PublishWorkspace() {
  const storage = useMemo(createPublishStorage,[])
  return <PublishCenter storage={storage}/>
}

function PlatformWorkspace({platform,onUseDraft}: {platform:Draft['platform'];onUseDraft:(draft:Draft)=>void}) {
  const [view,setView] = useState('publish')
  const storage = useMemo(createPublishStorage,[])
  return <div className="zv-stack">
    <div><Segmented aria-label={uiLabel("平台工作区")} value={view} onChange={setView} options={[
      {value:'publish',label:uiLabel("发布准备")},{value:'copy',label:uiLabel("创作文案")},{value:'drafts',label:uiLabel("平台草稿")},
    ]}/></div>
    {view==='publish' && <PublishCenter storage={storage} initialPlatform={platform}/>}
    {view==='copy' && <Studio mode="copy" platform={platform} onUseDraft={onUseDraft}/>}
    {view==='drafts' && <Workspace tab="draft" platform={platform}/>}
  </div>
}

function Workbench({user,onAccount,onSignedOut}: {user: Account;onAccount:(user:Account)=>void;onSignedOut:(notice?:string)=>void}) {
  const avatar = useAccountAvatar(user.mustChangePassword ? undefined : user.id, accountApi.avatar)
  const [page,setPage] = useState<Route>(selectedRoute)
  const [navigation,setNavigation] = useState(false)
  const [draft,setDraft] = useState<Draft>()
  const operation = useOperation()
  useEffect(()=>{
    const change = () => {
      const next = selectedRoute()
      setPage(next)
      if (next !== 'drafts') setDraft(undefined)
    }
    window.addEventListener('hashchange',change)
    return ()=>window.removeEventListener('hashchange',change)
  },[])
  const go = useCallback((route:Route)=>{
    setPage(route)
    if (route !== 'drafts') setDraft(undefined)
    setNavigation(false)
    if(location.hash!==`#${route}`) location.hash = route
  },[])
  const onUseDraft = (draft: Draft) => {setDraft(draft);go('drafts')}
  const {copy,language} = useSiteLanguage()
  const labelFor = (label:string) => language==='en-US' ? englishNavigation[label] ?? label : label
  const selected = user.mustChangePassword ? 'settings' : page
  const destination = destinations.find(item=>item.views.some(view=>view.id===selected))!
  const surface = useWorkspaceMotion(selected)
  let content: ReactNode
  switch (selected) {
    case 'xianyu':
    case 'xiaohongshu': content=<PlatformWorkspace key={selected} platform={selected} onUseDraft={onUseDraft}/>; break
    case 'research': content=<ResearchCenter/>; break
    case 'publish': content=<PublishWorkspace/>; break
    case 'copy':
    case 'image': content=<Studio key={selected} mode={selected} onUseDraft={onUseDraft}/>; break
    case 'assistant': content=<Studio key={selected} mode="image" naturalChat onUseDraft={onUseDraft}/>; break
    case 'drafts': content=<Workspace key={draft?.id ?? 'drafts'} tab="draft" initialDraft={draft}/>; break
    case 'templates': content=<Workspace key="template" tab="template"/>; break
    case 'assets': content=<Assets/>; break
    case 'wallet':
    case 'recharge':
    case 'orders':
    case 'lottery':
    case 'usage': content=<Billing key={selected} page={selected}/>; break
    case 'settings': content=<AccountSettings user={user} avatar={avatar} onAccount={onAccount} onSignedOut={onSignedOut}/>; break
  }
  return <div className="zv-app mvp-shell">
    <aside className="zv-sidebar">
      <a href="/" className="zv-brand"><BrandMark /><strong>{uiLabel("智枢万象")}<small>ZSVerse</small></strong></a>
      {!user.mustChangePassword && <Nav selected={selected} onSelect={go}/>}
      <a className="zv-side-link" href="/download/"><Download size={17}/>{copy(['Windows 下载','Download for Windows'])}</a>
    </aside>
    <Drawer placement="left" width={268} open={navigation} onClose={()=>setNavigation(false)} title={<span className="zv-brand"><BrandMark size={28} />{uiLabel("智枢万象")}</span>}>
      {!user.mustChangePassword && <Nav selected={selected} onSelect={go}/>}
      <a className="zv-side-link" href="/download/"><Download size={17}/>{copy(['Windows 下载','Download for Windows'])}</a>
    </Drawer>
    <div className="zv-main">
      <header className="zv-topbar">
        <Button className="zv-mobile-nav" type="text" aria-label={uiLabel("打开导航")} icon={<Menu size={19}/>} onClick={()=>setNavigation(true)}/>
        <h1>{labelFor(destination.label)}</h1>
        <Button type="text" onClick={()=>selectLanguage(language==='en-US'?'zh-CN':'en-US')} aria-label={copy(['切换为英文','Switch to Chinese'])}>{language==='en-US'?'中文':'EN'}</Button>
        <Dropdown trigger={['click']} menu={{items:[{key:'settings',label:uiLabel("账户资料")},{key:'wallet',label:uiLabel("Credits 钱包")},{key:'logout',label:uiLabel("退出登录")}],onClick:({key})=>{
          if(key==='settings'||key==='wallet')go(key)
          if(key==='logout')void operation.run(async()=>{await accountApi.logout();onSignedOut()})
        }}}>
          <Button type="text" aria-label={uiLabel("个人账户")} className="zv-profile-button"><Avatar size={28} src={avatar}>{(user.displayName||user.email).slice(0,1).toUpperCase()}</Avatar><span className="zv-account-name">{user.displayName||user.email}</span></Button>
        </Dropdown>
      </header>
      <main className="zv-content">
        {operation.feedback}
        {destination.views.length > 1 ? <Tabs className="workspace-tabs" activeKey={selected} onChange={key=>go(key as Route)}
          items={destination.views.map(view=>({
            key:view.id, label:labelFor(view.label),
            children:view.id===selected ? <div ref={surface} className="zv-route">{content}</div> : undefined,
          }))}
        /> : <div ref={surface} className="zv-route">{content}</div>}
      </main>
    </div>
  </div>
}

function App() {
  const {copy,language} = useSiteLanguage()
  const [user,setUser] = useState<Account | null>(null)
  const [notice,setNotice] = useState('')
  const [restoring,setRestoring] = useState(hasWebSession)
  useAccountLanguage(user?.mustChangePassword ? undefined : user?.id,webLanguageService)
  useEffect(()=>{document.documentElement.lang=language},[language])
  useEffect(()=>{
    if(!restoring)return
    let active=true
    void accountApi.profile().then(profile=>{if(active)setUser(profile)}).catch(error=>{
      if(!active)return
      if(error instanceof WebApiError && error.status===401)setSessionToken('')
      else setNotice(uiLabel('暂时无法恢复登录，请重试。'))
    })
      .finally(()=>{if(active)setRestoring(false)})
    return()=>{active=false}
  },[restoring])
  function login(session:Session) {
    setSessionToken(session.token, session.remembered)
    setNotice('')
    setUser(session.user)
  }
  function logout(message?:string) {
    setSessionToken('')
    setUser(null)
    setNotice(message ?? '')
  }
  if(restoring)return <p role="status" className="zv-gate">{copy(['正在恢复会话…','Restoring your session…'])}</p>
  return <ConfigProvider locale={language==='zh-CN'?zhCN:enUS}>{user ? <Workbench key={user.id} user={user} onAccount={setUser} onSignedOut={logout}/> :
    <>{notice && <div className="zv-account-notice"><Alert title={notice} type="success" showIcon /></div>}<AccountGate onSession={login}/></>
  }</ConfigProvider>
}

void loadRegionalLanguage().then(() => createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary>
  <ConfigProvider locale={zhCN} theme={{token:{
    fontFamily:'"Microsoft YaHei UI", "Segoe UI", Arial, sans-serif',
    colorPrimary:'#145ca1',colorText:'#172334',borderRadius:8,
    colorBgBase:'#ffffff',colorBorder:'#d6dee8',colorBgLayout:'#f5f7fa',
    controlHeight:36,
  }}}><App/></ConfigProvider>
</ErrorBoundary></StrictMode>))
