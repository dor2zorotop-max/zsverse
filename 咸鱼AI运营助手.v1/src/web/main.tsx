import { StrictMode, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Alert, Avatar, Button, ConfigProvider, Drawer, Dropdown, Segmented, Tabs, Tag } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import { ArrowUpRight, BookOpen, Download, FileText, Image, LayoutDashboard, Menu, MessageSquare, ScanSearch, Settings, ShoppingBag, Sparkles, Wallet } from 'lucide-react'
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
import { creditsLabel } from '../features/billing/Presentation'
import { useAccountAvatar } from '../features/billing/AccountAvatar'
import { operationLabel, statusLabel } from '../features/billing/wallet'
import { Studio } from './Studio'
import { Workspace } from './Workspace'
import { accountApi, hasWebSession, openPlatformUrl, post, setSessionToken, WebApiError, type Account, type Session } from './api'
import { createPublishStorage } from './publishStorage'
import { EmptyData, LoadState, Panel, RefreshButton, useData, useOperation } from './shared'

configurePlatformTransport({request:input=>post('/v1/platform/action',input),open:openPlatformUrl})

const nav = [
  {title:'运营', items:[
    {label:'总览',icon:LayoutDashboard, views:[{id:'overview',label:'总览'}]},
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
  ]},
  {title:'账户', items:[
    {label:'Credits 钱包',icon:Wallet, views:[
      {id:'wallet',label:'余额'},{id:'recharge',label:'充值'},{id:'orders',label:'订单'},
      {id:'usage',label:'使用记录'},
    ]},
    {label:'账户设置',icon:Settings, views:[{id:'settings',label:'账户设置'}]},
  ]},
] as const
type Destination = typeof nav[number]['items'][number]
type Route = Destination['views'][number]['id']
const destinations: Destination[] = nav.flatMap<Destination>(group=>[...group.items])
const pages = destinations.flatMap<{id:Route;label:string}>(destination=>[...destination.views])
function selectedRoute(): Route {
  const hash = location.hash.slice(1)
  return pages.find(item=>item.id===hash)?.id ?? ({leads:'research',analytics:'xianyu',member:'wallet'} as Record<string,Route>)[hash] ?? 'overview'
}

function Nav({selected,onSelect}: {selected: Route; onSelect: (page: Route)=>void}) {
  return <nav aria-label="工作台导航" className="zv-nav">
    {nav.map(group=><div key={group.title} className="zv-nav-group"><p>{group.title}</p>
      {group.items.map(({label,icon:Icon,views})=>{
        const active = views.some(view=>view.id===selected)
        const id = views[0].id
        return <a key={id} href={`#${id}`} aria-current={active?'page':undefined} onClick={event=>{
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          onSelect(id)
        }}><Icon size={17} aria-hidden="true"/>{label}</a>
      })}
    </div>)}
  </nav>
}

function Overview() {
  const data = useData(accountApi.wallet)
  const values = data.value
  const credits = values?.hostedCredits ?? values?.credits
  return <div className="zv-stack">
    <Panel title="快捷入口"><div className="zv-quick-links">
      <a href="#copy"><Sparkles size={18}/>内容创作<ArrowUpRight size={14} aria-hidden="true"/></a>
      <a href="#research"><ScanSearch size={18}/>市场研究<ArrowUpRight size={14} aria-hidden="true"/></a>
      <a href="#assistant"><MessageSquare size={18}/>智枢 AI 助手<ArrowUpRight size={14} aria-hidden="true"/></a>
      <a href="#drafts"><FileText size={18}/>内容库<ArrowUpRight size={14} aria-hidden="true"/></a>
    </div></Panel>
    <Panel title="账户概况" actions={<RefreshButton busy={data.busy} onClick={()=>void data.reload()}/>}>
      <LoadState error={data.error} busy={data.busy}>{values && credits && <>
        {values.environment !== 'production' && <p><Tag>预览环境</Tag></p>}
        <div className="zv-metrics">
          {([['可用 Credits',credits.available],['累计消耗',credits.consumed]] as const).map(([label,value])=>
            <div key={label} className="zv-metric"><span>{label}</span><strong>{value === null ? '待刷新' : creditsLabel(value)}</strong></div>)}
        </div>
      </>}</LoadState>
    </Panel>
    <Panel title="最近任务">
      {values && (values.tasks.entries.length ? <ul className="zv-inline-list">{values.tasks.entries.slice(0,5).map(task=>
        <li key={task.id}><a href="#usage">{operationLabel(task.operation)}</a><Tag>{statusLabel(task.status)}</Tag><span>{creditsLabel(task.settled)} Credits</span></li>
      )}</ul> : <EmptyData text="暂无 AI 任务"/>)}
    </Panel>
  </div>
}

function PlatformWorkspace({platform,onUseDraft}: {platform:Draft['platform'];onUseDraft:(draft:Draft)=>void}) {
  const [view,setView] = useState('publish')
  const storage = useMemo(createPublishStorage,[])
  return <div className="zv-stack">
    <div><Segmented aria-label="平台工作区" value={view} onChange={setView} options={[
      {value:'publish',label:'发布准备'},{value:'copy',label:'创作文案'},{value:'drafts',label:'平台草稿'},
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
  const selected = user.mustChangePassword ? 'settings' : page
  const destination = destinations.find(item=>item.views.some(view=>view.id===selected))!
  const surface = useWorkspaceMotion(selected)
  let content: ReactNode
  switch (selected) {
    case 'overview': content=<Overview/>; break
    case 'xianyu':
    case 'xiaohongshu': content=<PlatformWorkspace key={selected} platform={selected} onUseDraft={onUseDraft}/>; break
    case 'research': content=<ResearchCenter/>; break
    case 'copy':
    case 'image': content=<Studio key={selected} mode={selected} onUseDraft={onUseDraft}/>; break
    case 'assistant': content=<Studio key={selected} mode="image" naturalChat onUseDraft={onUseDraft}/>; break
    case 'drafts': content=<Workspace key={draft?.id ?? 'drafts'} tab="draft" initialDraft={draft}/>; break
    case 'templates': content=<Workspace key="template" tab="template"/>; break
    case 'assets': content=<Assets/>; break
    case 'wallet':
    case 'recharge':
    case 'orders':
    case 'usage': content=<Billing key={selected} page={selected}/>; break
    case 'settings': content=<AccountSettings user={user} avatar={avatar} onAccount={onAccount} onSignedOut={onSignedOut}/>; break
  }
  return <div className="zv-app mvp-shell">
    <aside className="zv-sidebar">
      <a href="/" className="zv-brand"><BrandMark /><strong>智枢万象<small>ZSVerse</small></strong></a>
      {!user.mustChangePassword && <Nav selected={selected} onSelect={go}/>}
      <a className="zv-side-link" href="/download/"><Download size={17}/>Windows 下载</a>
    </aside>
    <Drawer placement="left" width={268} open={navigation} onClose={()=>setNavigation(false)} title={<span className="zv-brand"><BrandMark size={28} />智枢万象</span>}>
      {!user.mustChangePassword && <Nav selected={selected} onSelect={go}/>}
      <a className="zv-side-link" href="/download/"><Download size={17}/>Windows 下载</a>
    </Drawer>
    <div className="zv-main">
      <header className="zv-topbar">
        <Button className="zv-mobile-nav" type="text" aria-label="打开导航" icon={<Menu size={19}/>} onClick={()=>setNavigation(true)}/>
        <h1>{destination.label}</h1>
        <Dropdown trigger={['click']} menu={{items:[{key:'settings',label:'账户资料'},{key:'wallet',label:'Credits 钱包'},{key:'logout',label:'退出登录'}],onClick:({key})=>{
          if(key==='settings'||key==='wallet')go(key)
          if(key==='logout')void operation.run(async()=>{await accountApi.logout();onSignedOut()})
        }}}>
          <Button type="text" aria-label="个人账户" className="zv-profile-button"><Avatar size={28} src={avatar}>{(user.displayName||user.email).slice(0,1).toUpperCase()}</Avatar><span className="zv-account-name">{user.displayName||user.email}</span></Button>
        </Dropdown>
      </header>
      <main className="zv-content">
        {operation.feedback}
        {destination.views.length > 1 ? <Tabs className="workspace-tabs" activeKey={selected} onChange={key=>go(key as Route)}
          items={destination.views.map(view=>({
            key:view.id, label:view.label,
            children:view.id===selected ? <div ref={surface} className="zv-route">{content}</div> : undefined,
          }))}
        /> : <div ref={surface} className="zv-route">{content}</div>}
      </main>
    </div>
  </div>
}

function App() {
  const [user,setUser] = useState<Account | null>(null)
  const [notice,setNotice] = useState('')
  const [restoring,setRestoring] = useState(hasWebSession)
  useEffect(()=>{
    if(!restoring)return
    let active=true
    void accountApi.profile().then(profile=>{if(active)setUser(profile)}).catch(error=>{
      if(!active)return
      if(error instanceof WebApiError && error.status===401)setSessionToken('')
      else setNotice('暂时无法恢复登录，请重试。')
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
  if(restoring)return <p role="status" className="zv-gate">正在恢复会话…</p>
  return user ? <Workbench key={user.id} user={user} onAccount={setUser} onSignedOut={logout}/> :
    <>{notice && <div className="zv-account-notice"><Alert title={notice} type="success" showIcon /></div>}<AccountGate onSession={login}/></>
}

createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary>
  <ConfigProvider locale={zhCN} theme={{token:{
    fontFamily:'"Microsoft YaHei UI", "Segoe UI", Arial, sans-serif',
    colorPrimary:'#145ca1',colorText:'#172334',borderRadius:8,
    colorBgBase:'#ffffff',colorBorder:'#d6dee8',colorBgLayout:'#f5f7fa',
    controlHeight:36,
  }}}><App/></ConfigProvider>
</ErrorBoundary></StrictMode>)
