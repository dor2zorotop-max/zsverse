import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Download, Code2, Menu } from 'lucide-react'
import { Avatar, Button, Dropdown, Input, Modal, message } from 'antd'
import { BrandMark } from '../components/BrandMark'
import { icpRegistry, supportEmail, supportWechat } from '../components/productInfo'
import { AccountGate } from './Account'
import { SiteShowcase } from './SiteShowcase'
import { useAccountAvatar } from '../features/billing/AccountAvatar'
import { accountApi, hasWebSession, setSessionToken, WebApiError, type Account } from './api'
import { ZsPlan } from './ZsPlan'
import { ProductDocs } from './ProductDocs'
import { releases, repository, windowsRelease, userManual } from './publicRelease'
import { selectLanguage, useAccountLanguage, useSiteLanguage } from './siteLocale'
import { webLanguageService } from './api'
import { useOperation } from './shared'
import './app.css'
import './site.css'
import './launch.css'

export function DownloadLinks() {
  const {copy} = useSiteLanguage()
  return <div className="zv-launch-downloads">
    <a className="zv-launch-primary" href={windowsRelease.primaryUrl}><Download size={18}/>{copy(['下载 Windows 版','Download for Windows'])}</a>
    <a className="zv-launch-secondary" href={repository}><Code2 size={18}/>{copy(['在 GitHub 查看','View on GitHub'])}</a>
  </div>
}

function Downloads() {
  const {copy} = useSiteLanguage()
  return <main className="zv-launch-download">
    <BrandMark size={56}/>
    <h1>{copy(['ZSVerse Windows 客户端','ZSVerse for Windows'])}</h1>
    <p>{copy(['同一账户，随时继续你的创作。','Pick up your work on the desktop.'])}</p>
    <DownloadLinks/>
    <p>v{windowsRelease.version} · x64 · Windows 10/11 · WebView2 · {(windowsRelease.sizeBytes/1048576).toFixed(1)} MB</p>
    <details className="zv-download-resources"><summary>{copy(['安装与校验','Installation and verification'])}</summary><div>
      <a href={windowsRelease.githubUrl}>{copy(['从 GitHub 下载','Download from GitHub'])}</a>
      <a href={releases}>{copy(['历史版本','Release history'])}</a>
      <a href={windowsRelease.sha256Url}>SHA256</a>
      <a href="/docs/?chapter=install">{copy(['安装说明','Installation guide'])}</a>
      <a href={userManual}>{copy(['下载用户手册','Download user guide'])}</a>
    </div><code>{windowsRelease.sha256}</code></details>
  </main>
}

function takeEmailLink(): {purpose:'verify'|'reset'; token:string} | undefined {
  const match = /^#email-(verify|reset)=([a-f\d]{64})$/i.exec(location.hash)
  if (!match) return undefined
  return {purpose:match[1]==='verify'?'verify':'reset', token:match[2]!}
}

function EmailLink({link,signedIn,login,close}: {
  link: NonNullable<ReturnType<typeof takeEmailLink>>
  signedIn: boolean
  login: () => void
  close: (done?: boolean) => void
}) {
  const {copy} = useSiteLanguage()
  const {busy,run,feedback} = useOperation()
  const [password,setPassword] = useState('')
  const verify = link.purpose==='verify'
  return <Modal centered width={440} open title={verify?copy(['验证邮箱','Verify email']):copy(['重置密码','Reset password'])}
    footer={null} onCancel={()=>close()} className="zv-site-auth">
    <form className="zv-stack" onSubmit={event=>{
      event.preventDefault()
      if(verify && !signedIn) {login();return}
      void run(async()=>{
        try {
          if(verify) await accountApi.finishEmailVerification(link.token)
          else await accountApi.finishEmailReset(link.token,password)
        } catch(error) {
          if(error instanceof WebApiError && error.status===401)
            throw new Error(copy(['链接已过期、已使用，或与你当前登录的账户不匹配。','The link expired, was already used, or belongs to a different account.']))
          if(error instanceof WebApiError && error.status===404)
            throw new Error(copy(['邮箱服务暂不可用，请稍后再试。','The email service is unavailable. Try again later.']))
          throw error
        }
        void message.success(verify?copy(['邮箱已验证。','Email verified.']):copy(['密码已更新，请重新登录。','Password updated. Sign in again.']))
        close(true)
      })
    }}>
      {feedback}
      {verify && !signedIn && <p>{copy(['请先使用收到这封邮件的邮箱登录。','First sign in to the account that received this email.'])}</p>}
      {!verify && <label>{copy(['新密码','New password'])}<Input.Password required minLength={12} maxLength={128}
        autoComplete="new-password" value={password} onChange={event=>setPassword(event.target.value)}/></label>}
      <Button type="primary" loading={busy} htmlType="submit">{verify ?
        signedIn ? copy(['确认验证','Verify email']) : copy(['登录','Sign in']) : copy(['保存新密码','Save new password'])}</Button>
    </form>
  </Modal>
}

function Site() {
  const {language,copy} = useSiteLanguage()
  const [auth,setAuth] = useState<'login'|'register'>()
  const [user,setUser] = useState<Account>()
  const [checkoutSku,setCheckoutSku] = useState<{sku:string;quantity:number}>()
  const [emailLink,setEmailLink] = useState(takeEmailLink)
  const avatar = useAccountAvatar(user?.mustChangePassword ? undefined : user?.id, accountApi.avatar)
  useAccountLanguage(user?.mustChangePassword ? undefined : user?.id,webLanguageService)
  useEffect(()=>{document.documentElement.lang=language},[language])
  useEffect(()=>{
    function followLink() {
      const link = takeEmailLink()
      if(!link) return
      history.replaceState(history.state,'',location.pathname+location.search)
      setEmailLink(link)
    }
    followLink()
    window.addEventListener('hashchange',followLink)
    return ()=>window.removeEventListener('hashchange',followLink)
  },[])
  useEffect(()=>{
    if(!hasWebSession())return
    let active=true
    void accountApi.profile().then(value=>{if(active)setUser(value)}).catch(error=>{
      if(active && error instanceof WebApiError && error.status===401)setSessionToken('')
    })
    return()=>{active=false}
  },[])
  const openLogin = () => user ? location.assign('/app/') : setAuth('login')
  const checkout = (sku:string,quantity:number) => {
    if (user) location.assign(`/app/?pack=${encodeURIComponent(sku)}&quantity=${quantity}#recharge`)
    else {setCheckoutSku({sku,quantity});setAuth('login')}
  }
  const page = location.pathname.replace(/\/$/,'')
  const menu = [
    {key:'product',label:<a href="/#product">{copy(['产品','Product'])}</a>},
    {key:'plan',label:<a href="/plan">ZS Plan</a>},
    {key:'docs',label:<a href="/docs/">Docs</a>},
  ]
  return <div className={page==='/plan'?'zv-launch zv-launch-plan':'zv-launch'}>
    <header className="zv-launch-header">
      <a className="zv-wordmark" href="/"><BrandMark size={34}/>ZSVerse</a>
      <nav aria-label={copy(['网站导航','Site navigation'])}>{menu.map(item=><span key={item.key}>{item.label}</span>)}</nav>
      <div className="zv-launch-actions">
        <Dropdown menu={{items:menu}} trigger={['click']}><button className="zv-launch-menu" aria-label={copy(['导航菜单','Navigation menu'])}><Menu size={20}/></button></Dropdown>
        <button className="zv-language-switch" aria-label={copy(['切换为英文','Switch to Chinese'])} onClick={()=>selectLanguage(language==='zh-CN'?'en-US':'zh-CN')}>{language==='zh-CN'?'EN':'中文'}</button>
        {user ? <Dropdown trigger={['click']} menu={{items:[
          {key:'app',label:copy(['进入工作台','Open workspace'])},
          {key:'profile',label:copy(['账户资料','Account settings'])},
          {key:'logout',label:copy(['退出登录','Sign out'])}],onClick:({key})=>{
          if(key==='logout'){void accountApi.logout().catch(()=>{}).finally(()=>{setSessionToken('');setUser(undefined)})}
          else location.assign(key==='profile'?'/app/#settings':'/app/')
        }}}><Button type="text"><Avatar size={24} src={avatar}>{(user.displayName||user.email).slice(0,1).toUpperCase()}</Avatar><span className="zv-username">{user.displayName||user.email}</span></Button></Dropdown>
        : <button className="zv-launch-sign-in" onClick={()=>{setCheckoutSku(undefined);setAuth('login')}}>{copy(['登录','Sign in'])}</button>}
      </div>
    </header>
    {page==='/plan' ? <ZsPlan checkout={checkout}/> : page==='/docs' ? <ProductDocs/> : page==='/download' ? <Downloads/> :
      <main><SiteShowcase openLogin={openLogin}/></main>}
    <footer className="zv-launch-footer"><strong>智枢万象 ZSVerse</strong><a href="/docs/">Docs</a>{page!=='' && page!=='/download' && <a href="/download/">{copy(['下载','Downloads'])}</a>}<a href={`mailto:${supportEmail}`}>{supportEmail}</a><span>{copy(['微信客服','WeChat support'])} {supportWechat}</span><a href={icpRegistry} rel="noreferrer" target="_blank">浙ICP备2026106116号-2</a></footer>
    {emailLink && !auth && <EmailLink link={emailLink} signedIn={!!user} login={()=>setAuth('login')} close={done=>{
      setEmailLink(undefined)
      if(done && emailLink.purpose==='reset') {setSessionToken('');setUser(undefined);setAuth('login')}
    }}/>}
    <Modal centered width={440} open={!!auth} footer={null} destroyOnHidden onCancel={()=>{setAuth(undefined);setCheckoutSku(undefined)}} className="zv-site-auth" aria-label="ZSVerse">
      {auth&&<AccountGate key={auth} embedded initialTab={auth} onSession={session=>{
        setSessionToken(session.token,session.remembered)
        setUser(session.user)
        setAuth(undefined)
        if (checkoutSku) location.assign(`/app/?pack=${encodeURIComponent(checkoutSku.sku)}&quantity=${checkoutSku.quantity}#recharge`)
      }}/>}
    </Modal>
  </div>
}

createRoot(document.getElementById('root')!).render(<StrictMode><Site /></StrictMode>)
