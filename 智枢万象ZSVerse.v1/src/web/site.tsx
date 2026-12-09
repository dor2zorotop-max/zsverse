import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Download, Image, PenLine, Search } from 'lucide-react'
import { Avatar, Button, Dropdown, Modal } from 'antd'
import { BrandMark } from '../components/BrandMark'
import { icpRegistry, icpSubject, supportEmail, supportWechat } from '../components/productInfo'
import { AccountGate } from './Account'
import { SiteShowcase } from './SiteShowcase'
import { useAccountAvatar } from '../features/billing/AccountAvatar'
import { accountApi, hasWebSession, setSessionToken, WebApiError, type Account } from './api'
import './app.css'
import './site.css'

interface Release {
  version: string
  releasedAt: string
  downloadPath: string
  sha256: string
  sizeBytes: number
  candidate?: boolean
}

const officialReleases = 'https://github.com/dor2zorotop-max/zsverse/releases'
const userManual = 'https://raw.githubusercontent.com/dor2zorotop-max/zsverse/main/docs/downloads/ZSVerse-User-Manual-v1.1.docx'

function parseRelease(value: unknown): Release {
  const release = value as Release
  if (!release || typeof release.version !== 'string' ||
    !/^\/releases\/[\w.-]+\.exe$/i.test(release.downloadPath) ||
    !/^[a-f\d]{64}$/i.test(release.sha256) ||
    !Number.isSafeInteger(release.sizeBytes) || release.sizeBytes <= 0 ||
    Number.isNaN(Date.parse(release.releasedAt))) {
    throw new Error('无效的 Windows 发行信息')
  }
  return release
}

function DownloadPage() {
  const [release, setRelease] = useState<Release | null>(null)
  const [status, setStatus] = useState('正在查询 Windows 发行版本…')
  useEffect(() => {
    const controller = new AbortController()
    void fetch('/releases/windows.json', { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('发行文件不可用')
        const item = parseRelease(await response.json())
        const file = await fetch(item.downloadPath, { method: 'HEAD', signal: controller.signal })
        if (!file.ok || file.headers.get('content-type')?.includes('text/html')) throw new Error('安装文件不可用')
        setRelease(item)
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus('可在官方发布页下载 Windows 评审预览。')
      })
    return () => controller.abort()
  }, [])
  return <main className="zv-site-content zv-download">
    <h1><img src="/brand/app/icon-192.png" width="56" height="56" alt="" />Windows 客户端</h1>
    <p>在桌面处理本地素材、草稿与图片。使用同一个账户查看云端业务与 Credits。</p>
    {release ? <section aria-label="当前 Windows 发行版本">
      <h2>{release.candidate ? '验收候选版 ' : ''}{release.version}</h2>
      <p>{new Date(release.releasedAt).toLocaleDateString('zh-CN')} · {(release.sizeBytes / 1024 / 1024).toFixed(1)} MB</p>
      <a className="zv-site-primary" href={release.downloadPath} download><Download size={18} />下载 Windows 客户端</a>
      <dl><dt>系统要求</dt><dd>64 位 Windows 10 或 Windows 11，已安装 Microsoft Edge WebView2 Runtime。</dd>
        <dt>安装方式</dt><dd>退出正在运行的 ZSVerse，打开下载的安装程序。</dd>
        <dt>SHA-256</dt><dd><code>{release.sha256}</code></dd></dl>
    </section> : <p role="status">{status}</p>}
    <nav className="zv-toolbar" aria-label="下载与文档">
      <a href={officialReleases}>官方发布页</a>
      <a href={userManual}>下载用户手册（Word）</a>
    </nav>
  </main>
}

function Landing({openLogin}: {openLogin: () => void}) {
  return <main>
    <SiteShowcase openLogin={openLogin}/>
    <section className="zv-product-preview" id="product" aria-labelledby="zv-preview-title">
      <div className="zv-site-content">
        <h2 id="zv-preview-title">从对话到成稿</h2>
        <div className="zv-preview-window">
          <img src="/product/assistant.webp" width="931" height="540" loading="lazy" alt="智枢 AI 助手回答二手书架拍摄问题的实际工作台截图"/>
        </div>
      </div>
    </section>
    <section className="zv-site-content zv-use-cases" aria-label="工作台功能">
      <article><Search size={24}/><h2>市场研究</h2><p>整理平台选题与互动数据，为下一篇内容找到方向。</p></article>
      <article><PenLine size={24}/><h2>内容创作</h2><p>围绕商品要点生成文案，在草稿中编辑标题、正文、标签和卖点。</p></article>
      <article><Image size={24}/><h2>智枢 AI 助手与 Image Studio</h2><p>通过对话梳理想法，生成或编辑图片，按需保存到素材库。</p></article>
    </section>
  </main>
}

function Site() {
  const [auth,setAuth] = useState<'login'|'register'>()
  const [user,setUser] = useState<Account>()
  const avatar = useAccountAvatar(user?.mustChangePassword ? undefined : user?.id, accountApi.avatar)
  useEffect(()=>{
    if(!hasWebSession())return
    let active=true
    void accountApi.profile().then(value=>{if(active)setUser(value)}).catch(error=>{
      if(active && error instanceof WebApiError && error.status===401)setSessionToken('')
    })
    return()=>{active=false}
  },[])
  const openLogin = () => user ? location.assign('/app/') : setAuth('login')
  const isDownload = location.pathname.startsWith('/download')
  return <>
    <header className={isDownload ? 'zv-site-header' : 'zv-site-header zv-site-header-home'}><div className="zv-site-content">
      <a className="zv-wordmark" href="/"><BrandMark size={34} />智枢万象</a>
      <nav aria-label="网站导航"><a href="/download/">Windows 下载</a>{user ?
        <Dropdown trigger={['click']} menu={{items:[{key:'app',label:'进入工作台'},{key:'profile',label:'账户资料'},{key:'logout',label:'退出登录'}],onClick:({key})=>{
          if(key==='logout'){void accountApi.logout().catch(()=>{}).finally(()=>{setSessionToken('');setUser(undefined)})}
          else location.assign(key==='profile'?'/app/#settings':'/app/')
        }}}><Button type="text"><Avatar size={26} src={avatar}>{(user.displayName||user.email).slice(0,1).toUpperCase()}</Avatar>{user.displayName||user.email}</Button></Dropdown>
        : <><Button type="text" onClick={()=>setAuth('login')}>登录</Button><Button onClick={()=>setAuth('register')}>注册</Button></>}</nav>
    </div></header>
    {isDownload ? <DownloadPage /> : <Landing openLogin={openLogin}/>}
    <footer className="zv-site-content zv-site-footer"><span>智枢万象 ZSVerse</span><a href={`mailto:${supportEmail}`}>{supportEmail}</a><span>微信客服 {supportWechat}</span><a href={icpRegistry} rel="noreferrer" target="_blank">备案主体号 {icpSubject}</a></footer>
    <Modal centered width={440} open={!!auth} footer={null} destroyOnHidden onCancel={()=>setAuth(undefined)} className="zv-site-auth" aria-label="智枢万象账户">
      {auth&&<AccountGate key={auth} embedded initialTab={auth} onSession={session=>{setSessionToken(session.token,session.remembered);setUser(session.user);setAuth(undefined)}}/>}
    </Modal>
  </>
}

createRoot(document.getElementById('root')!).render(<StrictMode><Site /></StrictMode>)
