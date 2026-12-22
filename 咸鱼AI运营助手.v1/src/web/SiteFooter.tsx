import { BrandMark } from '../components/BrandMark'
import { icpRegistry, supportEmail, supportWechat } from '../components/productInfo'
import { useSiteLanguage } from './siteLocale'

type LinkItem = { label: [string, string]; href: string }
const groups: Array<{ title: [string, string]; links: LinkItem[] }> = [
  { title: ['产品', 'Product'], links: [
    { label: ['智枢 AI 助手', 'ZS AI Assistant'], href: '/app/#assistant' },
    { label: ['内容创作', 'Content creation'], href: '/app/#copy' },
    { label: ['Image Studio', 'Image Studio'], href: '/app/#image' },
    { label: ['市场研究', 'Market research'], href: '/app/#research' },
  ] },
  { title: ['资源', 'Resources'], links: [
    { label: ['Docs', 'Docs'], href: '/docs/' },
    { label: ['Windows 下载', 'Windows download'], href: '/download/' },
    { label: ['GitHub', 'GitHub'], href: 'https://github.com/dor2zorotop-max/zsverse' },
  ] },
  { title: ['账户与购买', 'Account and billing'], links: [
    { label: ['ZS Plan', 'ZS Plan'], href: '/plan' },
    { label: ['使用记录', 'Usage history'], href: '/app/#usage' },
    { label: ['账户设置', 'Account settings'], href: '/app/#settings' },
  ] },
  { title: ['支持', 'Support'], links: [
    { label: ['隐私政策', 'Privacy policy'], href: '/privacy/' },
    { label: ['用户服务协议', 'Terms of service'], href: '/terms/' },
    { label: ['退款与 Credits 规则', 'Refunds and credits'], href: '/docs/?chapter=credits' },
    { label: [supportEmail, supportEmail], href: 'mailto:' + supportEmail },
  ] },
]

export function SiteFooter({policeRegistration}: {policeRegistration?: {number:string; url:string; icon:string}}) {
  const { copy } = useSiteLanguage()
  return <footer className="zv-site-footer">
    <div className="zv-site-footer-main">
      <div className="zv-site-footer-brand">
        <a href="/" className="zv-site-footer-mark"><BrandMark size={42} /><span>智枢万象<small>ZSVerse</small></span></a>
      </div>
      <nav className="zv-site-footer-links" aria-label={copy(['网站页脚导航', 'Footer navigation'])}>
        {groups.map(group => <div key={group.title[0]}>
          <h2>{copy(group.title)}</h2>
          {group.title[1] === 'Support' && <span>{copy(['微信客服','WeChat'])} {supportWechat}</span>}
          {group.links.map(link => <a key={link.href + link.label[0]} href={link.href} target={link.href.startsWith('http') ? '_blank' : undefined} rel={link.href.startsWith('http') ? 'noreferrer' : undefined}>{copy(link.label)}</a>)}
        </div>)}
      </nav>
    </div>
    <div className="zv-site-footer-legal">
      <span>© 2026 智枢万象 ZSVerse</span>
      <a href="/privacy/">{copy(['隐私政策', 'Privacy policy'])}</a>
      <a href="/terms/">{copy(['用户服务协议', 'Terms of service'])}</a>
      <a href={icpRegistry} target="_blank" rel="noopener noreferrer">浙ICP备2026106116号-2</a>
      {policeRegistration && <a href={policeRegistration.url} rel="noopener noreferrer" target="_blank"><img src={policeRegistration.icon} width="16" height="16" alt=""/> {policeRegistration.number}</a>}
      <a href="https://db-ip.com/" rel="noopener noreferrer" target="_blank">IP data by DB-IP</a>
    </div>
  </footer>
}
