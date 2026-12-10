import {useState} from 'react'
import {Search} from 'lucide-react'
import {useSiteLanguage, type Translation} from './siteLocale'
import {releases, userManual} from './publicRelease'

type Chapter = readonly [string, Translation, Translation, Translation, string]
const chapters: Chapter[] = [
  ['overview',['产品介绍','Overview'],['用智枢 AI 助手、市场研究、内容库和发布中心完成创作。','Bring research, AI creation, assets, and publishing together.'],['使用同一账户打开 Web 或 Windows 工作台。','Use the same account on Web and Windows.'],'/app/'],
  ['start',['快速开始','Quick start'],['打开工作台，注册或登录，然后进入内容创作。','Open the workspace, create an account or sign in, then start a draft.'],['如果登录失败，确认网络和邮箱后重试。','If sign-in fails, verify your connection and email address.'],'/app/'],
  ['install',['Windows 安装','Windows installation'],['下载 x64 安装程序，按下载页核对 SHA256 后运行。','Download the x64 installer and check its SHA256 before running it.'],['需要 Windows 10 或 11 和 WebView2。','You need Windows 10 or 11 and WebView2.'],'/download/'],
  ['account',['账户与登录','Accounts and sign-in'],['使用邮箱注册与登录。登录后在账户设置里管理资料。','Register and sign in with email, then manage your profile in settings.'],['手机验证受服务开通状态影响。','Phone verification depends on service availability.'],'/app/#settings'],
  ['assistant',['智枢 AI 助手','AI assistant'],['打开对话，输入问题或附上参考图片。','Start a conversation with a prompt or a reference image.'],['请求无响应时先查询原任务状态。','If a request stalls, check the original task status.'],'/app/#assistant'],
  ['images',['图片生成与编辑','Image generation and editing'],['在 Image Studio 描述要生成的图片，或选取参考图编辑。','Describe the image you want in Image Studio or attach a reference for editing.'],['生成后预览，再选择下载或保存。','Preview the result before downloading or saving.'],'/app/#image'],
  ['copy',['内容创作','Copywriting'],['选择平台，输入卖点，生成并编辑文案。','Choose a platform and add selling points, then generate and edit a draft.'],['保留可复用版本时手动保存。','Save a reusable copy when it is ready.'],'/app/#copy'],
  ['research',['市场研究','Market research'],['选择平台与关键词，整理来源和互动信息。','Choose a platform and keywords to review sources and engagement.'],['保留来源链接，便于复核。','Keep source links so you can verify them later.'],'/app/#research'],
  ['library',['内容库','Content library'],['查找已同步的草稿、模板和图片素材。','Find synced drafts, templates, and images.'],['本地导出文件仍在原设备上。','Local exports stay on their original device.'],'/app/#drafts'],
  ['publish',['发布材料','Publishing materials'],['检查文案、图片和平台要求，再导出发布材料。','Review copy, images, and platform requirements, then export the materials.'],['在目标平台确认最终发布。','Confirm publication on the destination platform.'],'/app/#publish'],
  ['credits',['Credits 与充值','Credits and top-ups'],['查看余额或选择人民币套餐。每份付款由你在支付宝确认。','Review your balance or choose a CNY credit pack. Confirm each payment in Alipay.'],['支付待确认时查询原订单。','Look up the original order when a payment is pending.'],'/plan'],
  ['rewards',['奖励活动','Rewards'],['在钱包查看当前活动、奖励概率和记录。','See current offers, prize odds, and history in your wallet.'],['以账户中显示的活动状态为准。','Availability follows the status shown in your account.'],'/app/#lottery'],
  ['support',['隐私与帮助','Privacy and support'],['在账户设置查看服务信息，或通过客服邮箱提交问题。','Review service information in settings or email support.'],['提供订单号或任务编号，妥善保管验证码和密码。','Include an order or task ID and keep verification codes and passwords private.'],'/app/#settings'],
  ['updates',['更新记录','Release history'],['查看各版本的内容、安装包和校验清单。','View release notes, installers, and checksum files.'],['更换版本前关闭正在运行的客户端。','Close the running application before installing another version.'],releases],
]

export function ProductDocs() {
  const {copy} = useSiteLanguage()
  const [query,setQuery] = useState('')
  const [id,setId] = useState(new URLSearchParams(location.search).get('chapter') || 'overview')
  const chapter = chapters.find(item=>item[0]===id) ?? chapters[0]!
  const matches = chapters.filter(([,title,body,help])=>[title,body,help].some(value=>copy(value).toLowerCase().includes(query.trim().toLowerCase())))
  function choose(chapterId:string) {
    setId(chapterId)
    history.replaceState(null,'',`?chapter=${chapterId}`)
    window.scrollTo(0,0)
  }
  return <main className="zv-docs">
    <aside className="zv-docs-sidebar">
      <label className="zv-docs-search"><Search size={16}/><input type="search" value={query} placeholder={copy(['搜索文档','Search docs'])} aria-label={copy(['搜索文档','Search docs'])} onChange={event=>setQuery(event.target.value)}/></label>
      <nav aria-label={copy(['文档章节','Chapters'])}>{matches.map(([value,title])=><a key={value} href={`?chapter=${value}`} aria-current={value===chapter[0]?'page':undefined} onClick={event=>{if (!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey) {event.preventDefault(); choose(value)}}}>{copy(title)}</a>)}</nav>
      {matches.length===0 && <p>{copy(['没有找到匹配章节。','No matching chapters.'])}</p>}
    </aside>
    <article className="zv-docs-article">
      <h1>{copy(chapter[1])}</h1>
      <section id="using"><h2>{copy(['操作步骤','How to use it'])}</h2><p>{copy(chapter[2])}</p><a href={chapter[4]}>{copy(['打开对应页面','Open the relevant page'])}</a></section>
      <section id="help"><h2>{copy(['问题处理','Troubleshooting'])}</h2><p>{copy(chapter[3])}</p><a href={userManual}>{copy(['下载用户手册','Download the user guide'])}</a></section>
    </article>
    <aside className="zv-docs-outline"><strong>{copy(['本页目录','On this page'])}</strong><a href="#using">{copy(['操作步骤','How to use it'])}</a><a href="#help">{copy(['问题处理','Troubleshooting'])}</a></aside>
  </main>
}
