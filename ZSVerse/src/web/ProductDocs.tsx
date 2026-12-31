import { useState } from 'react'
import { ZsSailingOutline } from './ZsSailingOutline'
import { ArrowRight, BookOpen, CheckCircle2, HelpCircle, Search, Sparkles } from 'lucide-react'
import { PlatformBadge, SUPPORTED_PLATFORM_IDS } from '../components/PlatformIcon'
import { useSiteLanguage, type Translation } from './siteLocale'
import { releases, userManual } from './publicRelease'

type DocChapter = {
  id: string
  group: Translation
  title: Translation
  summary: Translation
  steps: ReadonlyArray<Translation>
  tips: Translation
  troubleshooting: Translation
  workspaceHash?: string
  externalHref?: string
}

const chapters: readonly DocChapter[] = [
  {
    id: 'overview',
    group: ['快速上手', 'Getting Started'],
    title: ['产品介绍', 'Overview'],
    summary: ['智枢万象 ZSVerse 是面向闲鱼、小红书与内容创作者的一站式 AI 工作台，涵盖 10 大独立业务模块。', 'ZSVerse unifies 10 independent modules for Xianyu, Xiaohongshu, and creator workflows.'],
    steps: [
      ['运营增长模块：闲鱼运营、小红书运营与市场研究彼此独立，数据与草稿互不混淆。', 'Growth: Xianyu, Xiaohongshu, and Market Research stay strictly separated.'],
      ['创作生产模块：内容创作负责结构化爆款文案，智枢 AI 助手负责多轮自然对话，Image Studio 专注商业生图与改图。', 'Creation: Copywriting, AI Assistant, and Image Studio each have dedicated workflows.'],
      ['资产与账户：内容库、智能发布、Credits 钱包与账户设置支持 Web 与 Windows 双端同步。', 'Assets & Account: Library, Smart Publishing, Credits Wallet, and Settings sync across Web & Windows.'],
    ],
    tips: ['本手册所有章节均可免登录完整阅读，随时对照操作。', 'Every guide here is publicly readable without signing in.'],
    troubleshooting: ['如双端显示版本不一致，请确认 Windows 端已更新至官网推荐版本并刷新 Web 工作台。', 'Ensure your Windows app matches the latest release if you notice layout differences.'],
    workspaceHash: '/app/',
  },
  {
    id: 'start',
    group: ['快速上手', 'Getting Started'],
    title: ['注册与快速开始', 'Sign Up & Quick Start'],
    summary: ['使用邮箱或手机号注册账户，填写你的个人昵称即可进入明亮清爽的工作台。', 'Register with email or phone and set your display nickname to start immediately.'],
    steps: [
      ['在官网右上角点击「登录」并切换至「邮箱注册」或「手机验证码注册」。', 'Click Sign in in the header and choose Email or Phone registration.'],
      ['填写昵称（2–24 个字符）、邮箱及至少 12 位安全密码，完成安全验证即可登录。', 'Enter a nickname (2–24 chars), email, and 12+ character password.'],
      ['登录后右上角可随时使用月亮图标进行海浪式深浅色切换，并实时查看 Credits 余额。', 'Use the top-right moon button for wave theme switching and live Credits tracking.'],
    ],
    tips: ['昵称会同步显示在官网、工作台顶栏以及智枢 AI 助手的专属欢迎语中。', 'Your nickname appears in the top bar and AI Assistant welcome greeting.'],
    troubleshooting: ['若收不到验证码邮件，请检查垃圾邮件箱或稍后 60 秒重新获取。', 'Check spam folders or wait 60 seconds before requesting a new verification code.'],
    workspaceHash: '/app/',
  },
  {
    id: 'install',
    group: ['安装与同步', 'Install & Sync'],
    title: ['Windows 客户端安装', 'Windows Installation'],
    summary: ['下载官方 x64 安装包并核对 SHA256，解锁本地文件直存与深度选题采集能力。', 'Download the x64 installer, verify SHA256, and unlock desktop-native features.'],
    steps: [
      ['访问下载中心获取最新版 ZSVerse x64 安装程序（支持 Windows 10 / 11 + WebView2）。', 'Visit the download page for the latest Windows 10/11 x64 installer.'],
      ['运行 PowerShell `Get-FileHash` 核对页面公布的 SHA256 校验值。', 'Verify the SHA256 checksum using PowerShell Get-FileHash.'],
      ['安装完成后使用同一账户登录，已同步的草稿、模板与 Credits 余额自动就绪。', 'Sign in with the same account to share credits and synced content.'],
    ],
    tips: ['升级新版本前请先完全退出正在运行的客户端。', 'Quit any running desktop instance before upgrading.'],
    troubleshooting: ['若首次运行出现 Windows SmartScreen 提示，核对 SHA256 无误后点击「更多信息 → 仍要运行」。', 'After verifying SHA256, click More info → Run anyway if SmartScreen prompts.'],
    externalHref: '/download/',
  },
  {
    id: 'assistant',
    group: ['十大功能详解', 'Core Modules'],
    title: ['智枢 AI 助手', 'ZS AI Assistant'],
    summary: ['自然语言多轮对话主界面，集成文档解析、语音输入与扑克牌扇形生图体验。', 'Natural multi-turn AI workspace with document reading, voice input, and poker-card image previews.'],
    steps: [
      ['点击顶部「智枢 AI 助手 ⌄」大标题，平滑下拉展开历史对话列表或一键新建对话。', 'Click the AI Assistant title to toggle the collapsible history drawer or start a new chat.'],
      ['底部冰银棱镜输入框支持直接拖放/粘贴图片及 6 类文档（TXT/MD/CSV/JSON/PDF/DOCX），也支持麦克风语音输入。', 'Attach images, 6 document formats, or use voice dictation directly in the prism composer.'],
      ['对话中生成多张图片时，右侧以扑克牌扇形叠放；点击任意牌即可抽出居中预览、自定义本地保存文件名，或一键「下载此组 X 张」。', 'Click any fanned poker card on the right to inspect, rename for local download, or batch-download as ZIP.'],
    ],
    tips: ['预览框编辑的文件名将严格保留真实图片扩展名，并仅作用于本地下载保存。', 'Custom filenames keep the true image extension and apply directly to local download.'],
    troubleshooting: ['若任务处于处理中，切换页面不会中断后台生成；请勿短时间内重复提交同一问题。', 'Switching tabs will not cancel running jobs; check usage records before retrying.'],
    workspaceHash: '/app/#assistant',
  },
  {
    id: 'images',
    group: ['十大功能详解', 'Core Modules'],
    title: ['Image Studio 商业生图', 'Image Studio'],
    summary: ['独立的专业生图与改图画布，内置零积分高频商业样图库与统一扑克牌选图。', 'Dedicated image generation & editing canvas with zero-credit commercial samples.'],
    steps: [
      ['选择「生成图片」或「编辑图片」，设定画幅比例（1:1 / 3:4 / 4:3 / 9:16 / 16:9）与张数（1–4 张）。', 'Pick Generate or Edit, choose aspect ratio and count (1–4).'],
      ['浏览下方分类样例画廊（电商主图、抖音封面、人物模特、艺术插画、小红书种草、品牌海报），可零积分直接下载样图或一键填入同款提示词。', 'Browse categorized samples for 0-credit download or one-click prompt reuse.'],
      ['生成结果与最近任务均支持扑克牌点击抽出居中预览、单张保存与组图打包下载。', 'Inspect and batch-download outputs with the unified poker-card deck.'],
    ],
    tips: ['画廊顶部支持实时切换「A+B 融合 / 方案 A 斜向流 / 方案 B 横向画廊」三种视觉布局。', 'Switch between Blend, Diagonal Flow, and Horizontal Gallery views anytime.'],
    troubleshooting: ['编辑图片时仅支持单张参考图，大小不超过 5 MB（PNG / JPEG / WebP）。', 'Image editing accepts one reference image up to 5 MB (PNG, JPEG, or WebP).'],
    workspaceHash: '/app/#image',
  },
  {
    id: 'copy',
    group: ['十大功能详解', 'Core Modules'],
    title: ['内容创作、闲鱼与小红书运营', 'Copywriting & Platform Ops'],
    summary: ['严格区分闲鱼与小红书双平台规则，将选题筛选、爆款写作与平台草稿闭环打通。', 'Separate Xianyu and Xiaohongshu workflows linking topic curation, copywriting, and drafts.'],
    steps: [
      ['在「闲鱼运营」或「小红书运营」页面查看对应平台选题，选题读取状态与 AI 写作状态独立展示、互不干扰。', 'Browse platform-specific topics with independent status displays for topics and AI writing.'],
      ['在「内容创作」输入商品亮点与风格（专业实用 / 真实分享 / 简明直接），可一次生成 1–3 篇结构化帖子。', 'Generate 1–3 structured posts per run with selectable tone and optional reference image.'],
      ['点击「编辑为草稿」即可转入内容库，并一键进入「智能发布」生成最终图文发布包。', 'Save outputs as drafts and prepare final bundles in Smart Publishing.'],
    ],
    tips: ['所有对外发布操作均保留人工最终核验确认，不会擅自向第三方平台自动发帖。', 'Every external publication requires explicit human confirmation.'],
    troubleshooting: ['若选题列表为空，可先在「市场研究」录入公开参考帖子，或在 Windows 端使用「选题采集」。', 'Import reference posts in Market Research or use Desktop Discovery if topics are empty.'],
    workspaceHash: '/app/#copy',
  },
  {
    id: 'research',
    group: ['十大功能详解', 'Core Modules'],
    title: ['市场研究、内容库与智能发布', 'Research, Library & Publishing'],
    summary: ['整合互动权重排行、评论需求洞察、云端草稿模板与人工确认发布材料包。', 'Combine engagement ranking, comment insights, cloud assets, and publish bundles.'],
    steps: [
      ['市场研究：按关键词、时间范围与评论/收藏/点赞自定义权重排序，查看原帖与评论区用户痛点。', 'Filter posts by keywords, date range, and custom engagement weights.'],
      ['内容库：集中管理云端草稿、可复用模板与高清图片素材，支持跨设备继续编辑。', 'Manage synced drafts, reusable templates, and uploaded images in one place.'],
      ['智能发布：核对封面顺序、标题标签与闲鱼价格规格，导出完整图文材料包后人工确认发布。', 'Verify cover order, tags, and specs, then export a clean publish package.'],
    ],
    tips: ['导出发布包前系统会自动检查图片尺寸与张数（建议不超过 9 张）。', 'Image dimensions and count limits are automatically verified before export.'],
    troubleshooting: ['跨端同步草稿遇版本冲突时，系统会提示选择保留本地副本或载入云端最新版本。', 'Conflict prompts protect your edits so neither local nor cloud changes are lost.'],
    workspaceHash: '/app/#research',
  },
  {
    id: 'credits',
    group: ['计费与安全', 'Billing & Support'],
    title: ['Credits 钱包与计费说明', 'Credits & Billing'],
    summary: ['透明展示四口径余额（普通可用、赠送体验、托管额度、本任务可用），按需充值零自动续费。', 'Transparent four-bucket balance breakdown with pay-as-you-go CNY packs.'],
    steps: [
      ['在 Credits 钱包查看普通可用余额、赠送额度、支付宝托管额度及预占冻结明细。', 'Inspect standard credits, welcome grants, hosted quota, and frozen holds separately.'],
      ['充值套餐支持 1–20 份灵活选购，每一笔付款均由你在支付宝安全确认，到账即时生效。', 'Select 1–20 credit packs and confirm every payment directly in Alipay.'],
      ['使用流水页面内置惯性日历滚轮筛选器，可按日期、业务类型与任务号回溯每一笔消耗。', 'Filter usage history by date reel, module type, or task ID.'],
    ],
    tips: ['系统严格区分「真实余额不足」与「服务暂无报价 / 试用截止 / 额度用尽 / 报价超范围」，仅真实余额不足时才引导充值。', 'Top-up prompts appear only for genuine insufficient balance, never for configuration limits.'],
    troubleshooting: ['支付或任务状态处于「待核对」时，请先点击「查询原记录」等待同步，切勿重复下单或重复提交。', 'Always query the original order or task when status is pending reconciliation.'],
    externalHref: '/plan',
  },
  {
    id: 'updates',
    group: ['计费与安全', 'Billing & Support'],
    title: ['更新记录与客户支持', 'Releases & Support'],
    summary: ['查看各版本迭代记录、获取完整用户手册，或通过官方邮箱与微信客服联系支持团队。', 'Track release history, download the user manual, or reach our support team.'],
    steps: [
      ['历史安装包、版本变更日志与校验清单均公开托管于官方 GitHub Releases。', 'Check installers, changelogs, and SHA256 manifests on GitHub Releases.'],
      ['联系客服排查订单或任务问题时，请一并提供订单号或任务编号，切勿向任何人泄露密码或验证码。', 'Include order or task IDs when contacting support; never share passwords or codes.'],
    ],
    tips: ['可点击下方按钮下载离线版《智枢万象用户手册》或查阅历史版本。', 'Download the offline user manual or browse release archives below.'],
    troubleshooting: ['如遇网络波动无法访问 GitHub，可通过官网「Windows 下载」页直接获取主镜像安装包。', 'Use the primary mirror on the Windows Download page if GitHub is slow.'],
    externalHref: releases,
  },
]

export function ProductDocs() {
  const { copy } = useSiteLanguage()
  const [query, setQuery] = useState('')
  const [id, setId] = useState(() => new URLSearchParams(location.search).get('chapter') || 'overview')
  const chapter = chapters.find(item => item.id === id) ?? chapters[0]!
  const normalized = query.trim().toLowerCase()
  const matches = chapters.filter(item =>
    !normalized ||
    [item.title, item.summary, item.tips, item.troubleshooting, ...item.steps]
      .some(value => copy(value).toLowerCase().includes(normalized)),
  )

  const grouped = Array.from(new Set(matches.map(m => m.group[1]))).map(groupKey => ({
    label: matches.find(m => m.group[1] === groupKey)!.group,
    items: matches.filter(m => m.group[1] === groupKey),
  }))

  function choose(chapterId: string) {
    setId(chapterId)
    history.replaceState(null, '', `?chapter=${chapterId}`)
    window.scrollTo({ top: 0, behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }

  return (
    <main className="zv-docs">
      <aside className="zv-docs-sidebar">
        <div className="zv-docs-badge"><BookOpen size={15} /><span>{copy(['公开文档 · 免登录直读', 'Public Docs · No Sign-in Needed'])}</span></div>
        <label className="zv-docs-search">
          <Search size={15} />
          <input
            type="search"
            value={query}
            placeholder={copy(['搜索文档章节与问题…', 'Search documentation…'])}
            aria-label={copy(['搜索文档', 'Search docs'])}
            onChange={event => setQuery(event.target.value)}
          />
        </label>
        <nav aria-label={copy(['文档章节', 'Chapters'])}>
          {grouped.map(group => (
            <div key={group.label[1]} className="zv-docs-group">
              <p className="zv-docs-group-title">{copy(group.label)}</p>
              {group.items.map(item => (
                <a
                  key={item.id}
                  href={`?chapter=${item.id}`}
                  aria-current={item.id === chapter.id ? 'page' : undefined}
                  onClick={event => {
                    if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
                      event.preventDefault()
                      choose(item.id)
                    }
                  }}
                >
                  {copy(item.title)}
                </a>
              ))}
            </div>
          ))}
        </nav>
        {matches.length === 0 && <p className="zv-docs-empty">{copy(['没有找到匹配章节。', 'No matching chapters.'])}</p>}
      </aside>

      <article className="zv-docs-article">
        <span className="zv-docs-crumb">{copy(chapter.group)}</span>
        <h1>{copy(chapter.title)}</h1>
        <p className="zv-docs-lead">{copy(chapter.summary)}</p>
        {['overview', 'copy', 'research', 'images'].includes(chapter.id) && (
          <div className="zv-docs-platforms" aria-label={copy(['支持的自媒体平台', 'Supported social platforms'])} style={{ display: 'flex', flexWrap: 'wrap', gap: 10, margin: '0 0 18px' }}>
            {SUPPORTED_PLATFORM_IDS.map(pid => (
              <span key={pid} className={`zv-platform-pill ${pid}`}>
                <PlatformBadge platform={pid} size={16} />
              </span>
            ))}
          </div>
        )}

        <section id="steps" className="zv-docs-section">
          <h2><CheckCircle2 size={18} />{copy(['操作步骤', 'Step-by-Step Guide'])}</h2>
          <ol className="zv-docs-steps">
            {chapter.steps.map((step, i) => (
              <li key={i}>
                <span className="zv-docs-step-index">{i + 1}</span>
                <span>{copy(step)}</span>
              </li>
            ))}
          </ol>
        </section>

        <section id="tips" className="zv-docs-callout">
          <h2><Sparkles size={17} />{copy(['实用提示', 'Pro Tip'])}</h2>
          <p>{copy(chapter.tips)}</p>
        </section>

        <section id="help" className="zv-docs-section">
          <h2><HelpCircle size={18} />{copy(['常见问题与排查', 'Troubleshooting'])}</h2>
          <p>{copy(chapter.troubleshooting)}</p>
          <div className="zv-docs-actions">
            <a className="zv-docs-secondary-btn" href={userManual} target="_blank" rel="noopener noreferrer">
              {copy(['下载离线用户手册', 'Download user guide'])}
            </a>
            {chapter.externalHref && (
              <a
                className="zv-docs-secondary-btn"
                href={chapter.externalHref}
                target={chapter.externalHref.startsWith('http') ? '_blank' : undefined}
                rel={chapter.externalHref.startsWith('http') ? 'noopener noreferrer' : undefined}
              >
                {copy(['查看相关公开页面', 'Open public page'])}
              </a>
            )}
          </div>
        </section>

        <footer className="zv-docs-article-footer">
          <span>{copy(['已准备好动手体验？', 'Ready to try it out?'])}</span>
          <a href={chapter.workspaceHash || '/app/'}>
            {copy(['前往工作台体验', 'Open Workspace'])}
            <ArrowRight size={15} />
          </a>
        </footer>
      </article>

      <ZsSailingOutline key={chapter.id} />
    </main>
  )
}
