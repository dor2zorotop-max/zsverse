import { useSamples } from './samples'
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import {
  ArrowRight, Bell, BookOpen, Check, CheckCircle2, ChevronLeft, ChevronRight,
  Clapperboard, FolderOpen, Heart, Image as ImageIcon, MessageSquare,
  Pause, Play, Plus, RefreshCw, RotateCcw, ScanSearch, Search, Send,
  Settings, ShoppingBag, Sparkles, Tag, TrendingUp, Wallet,
} from 'lucide-react'
import { BrandMark } from '../components/BrandMark'
import { ZsMemberCard } from '../components/ZsMemberCard'
import { useSiteLanguage, type Translation } from './siteLocale'
import { repository, windowsRelease } from './publicRelease'
import { WelcomeOffer } from './WelcomeOffer'

const typewriterPrompts: readonly Translation[] = [
  ['今天有什么任务？一起搞定！例如：调研小红书秋冬轻奢女包爆款选题', 'What shall we create today? e.g., Find trending fall bag topics'],
  ['帮我写 3 篇高转化闲鱼商品文案，突出成色实拍与验货保障', 'Write 3 high-converting Xianyu product listings with clear highlights'],
  ['用 Image Studio 生成 4 张极简冰银香水商业棚拍主图（3:4）', 'Generate 4 minimalist studio perfume hero shots in Image Studio'],
  ['设计一组高点击率抖音爆款视频封面与 3 秒开场脚本', 'Create high-CTR Douyin video covers and a 3-second opening hook'],
]

const heroHotPills: ReadonlyArray<{
  id: string
  slot: 'left-top' | 'left-bottom' | 'right-top' | 'right-bottom'
  icon: 'heart' | 'tag' | 'trend' | 'video'
  label: Translation
  metric?: string
  prompt: Translation
  depth: number
}> = [
  {
    id: 'xhs',
    slot: 'left-top',
    icon: 'heart',
    label: ['小红书热帖', 'Xiaohongshu Hot'],
    metric: '12.4k赞',
    prompt: ['调研小红书秋冬轻奢女包爆款选题，提炼高互动封面与标题', 'Research trending Xiaohongshu commuter bag topics and high-CTR titles'],
    depth: 1,
  },
  {
    id: 'xy',
    slot: 'left-bottom',
    icon: 'tag',
    label: ['闲鱼热评', 'Xianyu Reviews'],
    metric: '98%好评',
    prompt: ['帮我写 3 篇高转化闲鱼商品文案，突出成色实拍与验货保障', 'Draft 3 high-converting Xianyu listings highlighting mint condition'],
    depth: 0.75,
  },
  {
    id: 'trend',
    slot: 'right-top',
    icon: 'trend',
    label: ['热搜趋势', 'Trending Now'],
    metric: '+186%',
    prompt: ['分析近期全网热搜趋势，整理 5 个高转化内容选题清单', 'Analyze current trending topics and build a 5-angle content brief'],
    depth: 0.9,
  },
  {
    id: 'douyin',
    slot: 'right-bottom',
    icon: 'video',
    label: ['抖音爆款封面', 'Douyin Viral Cover'],
    prompt: ['设计一组高点击率抖音爆款视频封面与 3 秒开场脚本', 'Design high-CTR Douyin covers with a 3-second video hook'],
    depth: 0.8,
  },
]

type TheaterScene = {
  id: 'social' | 'research' | 'assistant' | 'studio' | 'library'
  label: Translation
  workspacePath: Translation
  insightTitle: Translation
  centerNodeTitle: Translation
  centerBadge: Translation
  centerDraftTitle: Translation
  centerDraftLine: Translation
  progress: number
  params: ReadonlyArray<{ k: Translation; v: Translation }>
  signals: ReadonlyArray<{
    id: string
    platform: Translation
    color: string
    time: Translation
    title: Translation
    excerpt: Translation
    stat: string
    sampleIdx: number
  }>
  targets: ReadonlyArray<{
    id: string
    name: Translation
    sub: Translation
    color: string
    badge: string
  }>
}

const theaterScenes: readonly TheaterScene[] = [
  {
    id: 'social',
    label: ['自媒体平台运营', 'Social Ops'],
    workspacePath: ['自媒体平台运营工作流', 'Social Platform Ops Flow'],
    insightTitle: ['热点拆解', 'Topic Brief'],
    centerNodeTitle: ['AI 生成', 'AI Generate'],
    centerBadge: ['全链路协同渲染', 'Live Pipeline'],
    centerDraftTitle: ['实时成稿', 'Live Draft'],
    centerDraftLine: ['秋冬轻奢通勤包 · 3 秒视觉钩子 + 痛点清单', 'Commuter bag · 3-sec hook + pain-point list'],
    progress: 86,
    params: [
      { k: ['语气风格', 'Tone'], v: ['真实种草', 'Editorial'] },
      { k: ['配图规格', 'Visuals'], v: ['3:4 商业主图', '3:4 Studio'] },
    ],
    signals: [
      { id: 's1', platform: ['小红书热帖', 'Xiaohongshu'], color: '#ef4444', time: ['2小时前', '2h ago'], title: ['早秋轻奢通勤包实测清单', 'Autumn commuter bag review'], excerpt: ['高频痛点：自重轻、能装电脑、不撞款设计…', 'Top needs: lightweight, laptop-ready, minimalist…'], stat: '12.4k 赞 · 3.8k 藏', sampleIdx: 0 },
      { id: 's2', platform: ['闲鱼热卖', 'Xianyu'], color: '#f59e0b', time: ['1小时前', '1h ago'], title: ['99新通勤托特包 附验货保障', 'Like-new leather tote w/ proof'], excerpt: ['买家热评关注成色细节图与顺丰当日发…', 'Buyers ask for close-up details & same-day shipping…'], stat: '342 想要 · 98% 好评', sampleIdx: 1 },
      { id: 's3', platform: ['抖音热点', 'Douyin'], color: '#111827', time: ['35分钟前', '35m ago'], title: ['极简开箱封面点击率 +42%', 'Minimal unboxing CTR +42%'], excerpt: ['前 3 秒特写对比 + 高反差留白标题条…', '3-sec detail close-up + crisp contrast title…'], stat: '热搜 +186%', sampleIdx: 2 },
    ],
    targets: [
      { id: 't1', name: ['小红书', 'Xiaohongshu'], sub: ['图文种草笔记', 'Visual Note'], color: '#ef4444', badge: '红' },
      { id: 't2', name: ['闲鱼', 'Xianyu'], sub: ['高转化商品页', 'Listing Copy'], color: '#f59e0b', badge: '闲' },
      { id: 't3', name: ['抖音', 'Douyin'], sub: ['封面 + 口播稿', 'Cover & Script'], color: '#18181b', badge: '抖' },
      { id: 't4', name: ['内容库', 'Library'], sub: ['云端草稿归档', 'Cloud Archive'], color: '#2563eb', badge: '库' },
    ],
  },
  {
    id: 'research',
    label: ['市场研究', 'Market Research'],
    workspacePath: ['市场研究与痛点聚类', 'Market Research & Insights'],
    insightTitle: ['多源抓取', 'Signal Mining'],
    centerNodeTitle: ['痛点聚类', 'Pain Clustering'],
    centerBadge: ['互动权重实时计算', 'Weighted Rank'],
    centerDraftTitle: ['结构化报告', 'Structured Brief'],
    centerDraftLine: ['¥199–¥399 转化峰值带 · 3 大购买顾虑已提取', '¥199–¥399 peak band · Top 3 buyer objections'],
    progress: 94,
    params: [
      { k: ['权重模型', 'Weight'], v: ['评论 × 2.5', 'Comment ×2.5'] },
      { k: ['合规过滤', 'Compliance'], v: ['违禁词已清零', '100% Clean'] },
    ],
    signals: [
      { id: 'r1', platform: ['评论区洞察', 'Comments'], color: '#2563eb', time: ['实时', 'Live'], title: ['“有没有耐脏又轻便的通勤包？”', '“Lightweight & stain-resistant?”'], excerpt: ['累计出现 128 次，情绪权重 94 分…', 'Mentioned 128 times · Priority score 94…'], stat: '权重 94 · TOP 1', sampleIdx: 3 },
      { id: 'r2', platform: ['价格带分析', 'Price Band'], color: '#10b981', time: ['近7天', '7d'], title: ['¥199–¥399 成交占比达 61%', '¥199–¥399 holds 61% share'], excerpt: ['附带实拍质感图商品转化率提升 1.8x…', 'Real studio photos lift conversion 1.8x…'], stat: '成交占比 61%', sampleIdx: 4 },
      { id: 'r3', platform: ['竞品爆文', 'Competitor'], color: '#6366f1', time: ['今日', 'Today'], title: ['清单式正文 + 场景对比封面', 'Checklist copy + split cover'], excerpt: ['平均收藏赞比 0.41，复购话题集中…', 'Save-to-like ratio 0.41 across top notes…'], stat: '互动率 8.7%', sampleIdx: 0 },
    ],
    targets: [
      { id: 'rt1', name: ['小红书选题', 'XHS Topics'], sub: ['12 条高潜选题', '12 High-CTR Topics'], color: '#ef4444', badge: '红' },
      { id: 'rt2', name: ['闲鱼卖点', 'Xianyu Hooks'], sub: ['信任背书清单', 'Trust Checklist'], color: '#f59e0b', badge: '闲' },
      { id: 'rt3', name: ['内容创作', 'Copywriting'], sub: ['一键带入写作', 'Send to Draft'], color: '#2563eb', badge: '写' },
      { id: 'rt4', name: ['研究档案', 'Archive'], sub: ['可复用模板库', 'Reusable Brief'], color: '#10b981', badge: '档' },
    ],
  },
  {
    id: 'assistant',
    label: ['智枢 AI 助手', 'ZS AI Assistant'],
    workspacePath: ['智枢 AI 助手 · 多模态对话', 'ZS AI Assistant · Multimodal'],
    insightTitle: ['多模态输入', 'Context Input'],
    centerNodeTitle: ['文图协同', 'Text + Image'],
    centerBadge: ['文档解析 + 扑克牌出图', 'Docs + Deck'],
    centerDraftTitle: ['对话产出', 'Chat Output'],
    centerDraftLine: ['水波折射香水种草文案 + 3 张商业主图已就绪', 'Perfume copy + 3 commercial shots ready'],
    progress: 91,
    params: [
      { k: ['文档支持', 'Docs'], v: ['PDF / DOCX / CSV', '6 Formats'] },
      { k: ['交互形式', 'Delivery'], v: ['扑克牌扇形预览', 'Poker Deck'] },
    ],
    signals: [
      { id: 'a1', platform: ['文档附件', 'Document'], color: '#2563eb', time: ['刚刚', 'Now'], title: ['2026 新品卖点手册.pdf', '2026 Product Brief.pdf'], excerpt: ['已自动解析核心香调、材质参数与目标客群…', 'Extracted fragrance notes & target persona…'], stat: '15 附件上限', sampleIdx: 0 },
      { id: 'a2', platform: ['参考图', 'Reference'], color: '#0ea5e9', time: ['刚刚', 'Now'], title: ['极简冷银棚拍光影参考', 'Glacial silver lighting ref'], excerpt: ['提取透明玻璃折射光比与晨曦白背景构图…', 'Matched glass refraction & morning backdrop…'], stat: '3:4 · 4K', sampleIdx: 1 },
      { id: 'a3', platform: ['语音指令', 'Voice'], color: '#10b981', time: ['实时', 'Live'], title: ['“写一段克制高级的种草文案”', '“Draft an understated editorial note”'], excerpt: ['自动分句排版，附加合规 #话题标签…', 'Formatted with clean paragraphs & tags…'], stat: '语音转写就绪', sampleIdx: 2 },
    ],
    targets: [
      { id: 'at1', name: ['扑克牌选图', 'Poker Deck'], sub: ['点击抽出改名', 'Inspect & Rename'], color: '#2563eb', badge: '图' },
      { id: 'at2', name: ['批量打包', 'Batch ZIP'], sub: ['无损原图下载', 'Lossless Export'], color: '#18181b', badge: '包' },
      { id: 'at3', name: ['内容库', 'Library'], sub: ['一键归档目录', 'Save to Folder'], color: '#10b981', badge: '库' },
      { id: 'at4', name: ['双端同步', 'Cloud Sync'], sub: ['Web & Windows', 'Cross-Device'], color: '#6366f1', badge: '云' },
    ],
  },
  {
    id: 'studio',
    label: ['Image Studio', 'Image Studio'],
    workspacePath: ['Image Studio · 商业生图画布', 'Image Studio · Visual Canvas'],
    insightTitle: ['风格模板', 'Style Seed'],
    centerNodeTitle: ['商业精绘', '4K Render'],
    centerBadge: ['零积分样图库 + 改图续作', '0-Credit Samples'],
    centerDraftTitle: ['成片输出', 'Studio Output'],
    centerDraftLine: ['4 张冰川银光棚拍主图 · 透明折射零畸变', '4 glacial silver studio hero shots · crisp'],
    progress: 100,
    params: [
      { k: ['画幅比例', 'Ratio'], v: ['3:4 / 9:16 / 16:9', '5 Ratios'] },
      { k: ['样图下载', 'Samples'], v: ['0 Credits 免费', '0 Credits'] },
    ],
    signals: [
      { id: 'st1', platform: ['电商主图', 'E-Commerce'], color: '#2563eb', time: ['精选', 'Featured'], title: ['水波折射冰银香水棚拍', 'Glacial perfume studio hero'], excerpt: ['柔和晨曦高光，突出瓶身通透与商业质感…', 'Soft morning highlight & glass clarity…'], stat: '3:4 · 0 Credits', sampleIdx: 0 },
      { id: 'st2', platform: ['时尚人像', 'Editorial'], color: '#6366f1', time: ['精选', 'Featured'], title: ['都市轻奢极简通勤大片', 'Urban minimalist fashion'], excerpt: ['自然窗光 + 珍珠白建筑留白排版…', 'Soft daylight + clean architectural space…'], stat: '3:4 · 0 Credits', sampleIdx: 1 },
      { id: 'st3', platform: ['抖音封面', 'Douyin Cover'], color: '#18181b', time: ['精选', 'Featured'], title: ['3D 透明磨砂冰蓝耳机视觉', '3D frosted audio cover'], excerpt: ['高点击率主体构图，预留安全字幕区…', 'High-CTR framing with safe title margin…'], stat: '9:16 · 0 Credits', sampleIdx: 2 },
    ],
    targets: [
      { id: 'stt1', name: ['小红书主图', 'XHS Cover'], sub: ['3:4 高清裁切', '3:4 Crisp Fit'], color: '#ef4444', badge: '红' },
      { id: 'stt2', name: ['闲鱼实拍风', 'Xianyu Hero'], sub: ['商品首图适配', 'Listing Ready'], color: '#f59e0b', badge: '闲' },
      { id: 'stt3', name: ['抖音封面', 'Douyin 9:16'], sub: ['竖屏吸睛首帧', 'Vertical Cover'], color: '#18181b', badge: '抖' },
      { id: 'stt4', name: ['改图续作', 'Image Edit'], sub: ['一键局部微调', 'Iterative Edit'], color: '#2563eb', badge: '改' },
    ],
  },
  {
    id: 'library',
    label: ['内容库', 'Content Library'],
    workspacePath: ['内容库 · 3D 毛玻璃资产归档', 'Content Library · 3D Folders'],
    insightTitle: ['多维资产', 'Asset Intake'],
    centerNodeTitle: ['3D 归档', '3D Organize'],
    centerBadge: ['云端目录 + 本地备份', 'Cloud + Local'],
    centerDraftTitle: ['发布材料包', 'Publish Bundle'],
    centerDraftLine: ['图文草稿 + 封面排序 + 标签模板已对齐', 'Draft + ordered covers + tags aligned'],
    progress: 100,
    params: [
      { k: ['归档方式', 'Folders'], v: ['3D 磨砂文件夹', '3D Glass Folder'] },
      { k: ['跨端同步', 'Sync'], v: ['Web / Windows', 'Real-Time'] },
    ],
    signals: [
      { id: 'l1', platform: ['爆款合集', 'Collection'], color: '#2563eb', time: ['14 项', '14 items'], title: ['2026 秋冬通勤包种草库', '2026 Commuter Bag Series'], excerpt: ['含 6 篇结构化草稿、8 张高清棚拍图…', '6 structured drafts & 8 studio visuals…'], stat: '已云同步', sampleIdx: 0 },
      { id: 'l2', platform: ['模板资产', 'Templates'], color: '#10b981', time: ['9 项', '9 items'], title: ['高转化闲鱼验货话术模板', 'Xianyu trust copy templates'], excerpt: ['支持一键复用并自动替换价格与成色字段…', 'One-click reuse with price & spec slots…'], stat: '可复用', sampleIdx: 4 },
      { id: 'l3', platform: ['Excel 归档', 'Archive'], color: '#6366f1', time: ['便携导出', 'Portable'], title: ['图文素材离线迁移归档包', 'Portable image & copy archive'], excerpt: ['完整保留原图二进制与文件夹目录结构…', 'Preserves lossless images & folder tree…'], stat: '零损耗', sampleIdx: 5 },
    ],
    targets: [
      { id: 'lt1', name: ['小红书发布', 'XHS Publish'], sub: ['人工确认材料包', 'Manual Confirm'], color: '#ef4444', badge: '红' },
      { id: 'lt2', name: ['闲鱼上架', 'Xianyu List'], sub: ['价格规格已核对', 'Specs Checked'], color: '#f59e0b', badge: '闲' },
      { id: 'lt3', name: ['抖音草稿', 'Douyin Kit'], sub: ['封面脚本成套', 'Cover + Script'], color: '#18181b', badge: '抖' },
      { id: 'lt4', name: ['团队分享', 'Export'], sub: ['本地安全导出', 'Local Export'], color: '#2563eb', badge: '导' },
    ],
  },
]

const tenIndependentModules: ReadonlyArray<{
  id: string
  icon: typeof ShoppingBag
  accent: string
  label: Translation
}> = [
  { id: 'xianyu', icon: ShoppingBag, accent: '#f59e0b', label: ['闲鱼运营', 'Xianyu Ops'] },
  { id: 'xiaohongshu', icon: BookOpen, accent: '#ef4444', label: ['小红书运营', 'Xiaohongshu Ops'] },
  { id: 'research', icon: ScanSearch, accent: '#2563eb', label: ['市场研究', 'Market Research'] },
  { id: 'copy', icon: Sparkles, accent: '#6366f1', label: ['内容创作', 'Copywriting'] },
  { id: 'assistant', icon: MessageSquare, accent: '#0ea5e9', label: ['智枢AI助手', 'ZS AI Assistant'] },
  { id: 'studio', icon: ImageIcon, accent: '#0f172a', label: ['Image Studio', 'Image Studio'] },
  { id: 'library', icon: FolderOpen, accent: '#2563eb', label: ['内容库', 'Content Library'] },
  { id: 'publish', icon: Send, accent: '#10b981', label: ['智能发布', 'Smart Publishing'] },
  { id: 'wallet', icon: Wallet, accent: '#0f172a', label: ['Credits钱包', 'Credits Wallet'] },
  { id: 'settings', icon: Settings, accent: '#64748b', label: ['账户设置', 'Account Settings'] },
]

const folderTags: ReadonlyArray<{ id: string; label: Translation }> = [
  { id: 'all', label: ['标签', 'Tags'] },
  { id: 'douyin', label: ['抖音', 'Douyin'] },
  { id: 'xhs', label: ['小红书', 'Xiaohongshu'] },
  { id: 'xianyu', label: ['闲鱼', 'Xianyu'] },
]

const dwell = 6000
const reduceMotion = '(prefers-reduced-motion: reduce)'

function WindowsGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M1 2.5L7.4 1.6V7.5H1V2.5ZM8.4 1.5L15 0.6V7.5H8.4V1.5ZM1 8.5H7.4V14.4L1 13.5V8.5ZM8.4 8.5H15V15.4L8.4 14.5V8.5Z" />
    </svg>
  )
}

function GitHubGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 0.5C5.37 0.5 0 5.87 0 12.5c0 5.3 3.44 9.8 8.21 11.39.6.11.82-.26.82-.58 0-.29-.01-1.05-.02-2.06-3.34.73-4.04-1.61-4.04-1.61-.55-1.39-1.34-1.76-1.34-1.76-1.09-.74.08-.73.08-.73 1.21.08 1.84 1.24 1.84 1.24 1.07 1.84 2.81 1.31 3.5 1 .11-.78.42-1.31.76-1.61-2.67-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.13-.3-.54-1.52.12-3.18 0 0 1.01-.32 3.3 1.23a11.5 11.5 0 0 1 6 0c2.29-1.55 3.3-1.23 3.3-1.23.66 1.66.25 2.88.12 3.18.77.84 1.24 1.91 1.24 3.22 0 4.61-2.81 5.62-5.48 5.92.43.37.81 1.1.81 2.22 0 1.61-.01 2.9-.01 3.29 0 .32.22.7.82.58A12.01 12.01 0 0 0 24 12.5C24 5.87 18.63 0.5 12 0.5Z" />
    </svg>
  )
}

function HeroSilkWaves() {
  return (
    <div className="zv-hero-silk-wrap" aria-hidden="true">
      <svg className="zv-hero-silk" viewBox="0 0 1440 760" preserveAspectRatio="xMidYMid slice" fill="none">
        <defs>
          <linearGradient id="zvSilkSilverA" x1="0%" y1="15%" x2="100%" y2="85%">
            <stop offset="0%" stopColor="var(--zv-silk-silver)" stopOpacity="0.06" />
            <stop offset="32%" stopColor="var(--zv-silk-silver)" stopOpacity="0.42" />
            <stop offset="68%" stopColor="var(--zv-silk-ice)" stopOpacity="0.34" />
            <stop offset="100%" stopColor="var(--zv-silk-silver)" stopOpacity="0.06" />
          </linearGradient>
          <linearGradient id="zvSilkSilverB" x1="100%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="var(--zv-silk-ice)" stopOpacity="0.08" />
            <stop offset="45%" stopColor="var(--zv-silk-silver)" stopOpacity="0.36" />
            <stop offset="80%" stopColor="var(--zv-silk-ice)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--zv-silk-silver)" stopOpacity="0.04" />
          </linearGradient>
          <linearGradient id="zvSilkPulse" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#93c5fd" stopOpacity="0" />
            <stop offset="50%" stopColor="#60a5fa" stopOpacity="0.72" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
        </defs>

        <g className="zv-silk-group zv-silk-drift-a">
          <path d="M-90 570 C 190 420, 420 595, 760 405 C 1020 260, 1240 315, 1520 190" stroke="url(#zvSilkSilverA)" strokeWidth="1.5" />
          <path d="M-80 592 C 210 444, 445 612, 780 422 C 1035 280, 1255 335, 1530 212" stroke="url(#zvSilkSilverA)" strokeWidth="1.15" />
          <path d="M-70 614 C 230 468, 468 628, 800 440 C 1052 302, 1270 356, 1540 236" stroke="url(#zvSilkSilverA)" strokeWidth="0.9" />
          <path d="M-110 546 C 170 398, 396 575, 738 386 C 1002 240, 1225 292, 1510 168" stroke="url(#zvSilkSilverA)" strokeWidth="1.2" />
          <path className="zv-silk-spark s1" d="M-90 570 C 190 420, 420 595, 760 405 C 1020 260, 1240 315, 1520 190" stroke="url(#zvSilkPulse)" strokeWidth="2.2" />
        </g>

        <g className="zv-silk-group zv-silk-drift-b">
          <path d="M-80 445 C 240 545, 520 355, 860 470 C 1110 554, 1295 450, 1530 355" stroke="url(#zvSilkSilverB)" strokeWidth="1.4" />
          <path d="M-70 468 C 260 568, 535 382, 875 492 C 1126 574, 1310 472, 1540 378" stroke="url(#zvSilkSilverB)" strokeWidth="1.05" />
          <path d="M-60 492 C 280 592, 550 408, 892 515 C 1142 594, 1324 494, 1550 404" stroke="url(#zvSilkSilverB)" strokeWidth="0.85" />
          <path className="zv-silk-spark s2" d="M-80 445 C 240 545, 520 355, 860 470 C 1110 554, 1295 450, 1530 355" stroke="url(#zvSilkPulse)" strokeWidth="2" />
        </g>

        <circle className="zv-silk-node n1" cx="215" cy="485" r="3" fill="#93c5fd" />
        <circle className="zv-silk-node n2" cx="1165" cy="300" r="3.2" fill="#93c5fd" />
        <circle className="zv-silk-node n3" cx="1310" cy="456" r="2.6" fill="#cbd5e1" />
        <circle className="zv-silk-node n4" cx="138" cy="542" r="2.4" fill="#cbd5e1" />
      </svg>
    </div>
  )
}

function PillIcon({ kind }: { kind: 'heart' | 'tag' | 'trend' | 'video' }) {
  if (kind === 'heart') return <Heart size={13} className="zv-hot-icon is-heart" aria-hidden="true" />
  if (kind === 'tag') return <Tag size={13} className="zv-hot-icon is-tag" aria-hidden="true" />
  if (kind === 'trend') return <TrendingUp size={13} className="zv-hot-icon is-trend" aria-hidden="true" />
  return <Clapperboard size={13} className="zv-hot-icon is-video" aria-hidden="true" />
}

export function SiteShowcase({ openLogin }: { openLogin: (prompt?: string) => void }) {
  const { copy, language } = useSiteLanguage()
  const samples = useSamples()
  const showcaseSamples = samples.slice(0, 6)

  const [index, setIndex] = useState(0)
  const [heroInput, setHeroInput] = useState('')
  const [inputFocused, setInputFocused] = useState(false)
  const [typedText, setTypedText] = useState('')
  const [promptCursor, setPromptCursor] = useState(0)
  const [manualPaused, setManualPaused] = useState(false)
  const [theaterHovered, setTheaterHovered] = useState(false)
  const [keyboardFocused, setKeyboardFocused] = useState(false)
  const [publishFeedback, setPublishFeedback] = useState(false)
  const [activeFolderTag, setActiveFolderTag] = useState('all')
  const [reduced, setReduced] = useState(() => matchMedia(reduceMotion).matches)
  const [heroVisible, setHeroVisible] = useState(true)
  const [demoVisible, setDemoVisible] = useState(false)
  const [documentVisible, setDocumentVisible] = useState(() => !document.hidden)
  const [parallax, setParallax] = useState({ x: 0, y: 0 })
  const [peekProgress, setPeekProgress] = useState(0)

  const heroRef = useRef<HTMLDivElement>(null)
  const demoRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const scene = theaterScenes[index]!
  const demoRunning = !reduced && demoVisible && documentVisible && !manualPaused && !theaterHovered && !keyboardFocused

  useEffect(() => {
    const media = matchMedia(reduceMotion)
    const preference = () => setReduced(media.matches)
    const visibility = () => setDocumentVisible(!document.hidden)
    const hasIO = typeof IntersectionObserver !== 'undefined'
    const heroObserver = hasIO ? new IntersectionObserver(([entry]) => setHeroVisible(!!entry?.isIntersecting), { threshold: 0.1 }) : null
    const demoObserver = hasIO ? new IntersectionObserver(([entry]) => setDemoVisible(!!entry?.isIntersecting), { threshold: 0.15 }) : null
    if (heroObserver && heroRef.current) heroObserver.observe(heroRef.current)
    if (demoObserver && demoRef.current) demoObserver.observe(demoRef.current)
    media.addEventListener('change', preference)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      heroObserver?.disconnect()
      demoObserver?.disconnect()
      media.removeEventListener('change', preference)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])

  // Scroll-linked subtle scale reveal for Hero bottom workbench peek
  useEffect(() => {
    if (reduced) {
      setPeekProgress(1)
      return
    }
    const updateScroll = () => {
      const ratio = Math.max(0, Math.min(1, window.scrollY / 260))
      setPeekProgress(ratio)
    }
    updateScroll()
    window.addEventListener('scroll', updateScroll, { passive: true })
    return () => window.removeEventListener('scroll', updateScroll)
  }, [reduced])

  // Real typewriter placeholder cycling across 4 prompts when empty & unfocused
  useEffect(() => {
    if (reduced || heroInput || inputFocused || !heroVisible || !documentVisible) {
      setTypedText('')
      return
    }
    const target = copy(typewriterPrompts[promptCursor]!)
    let charIndex = 0
    let deleting = false
    let timer = 0

    const step = () => {
      if (!deleting) {
        charIndex += 1
        setTypedText(target.slice(0, charIndex))
        if (charIndex >= target.length) {
          deleting = true
          timer = window.setTimeout(step, 2200)
        } else {
          timer = window.setTimeout(step, 46)
        }
      } else {
        charIndex -= 1
        setTypedText(target.slice(0, charIndex))
        if (charIndex <= 0) {
          setPromptCursor(prev => (prev + 1) % typewriterPrompts.length)
        } else {
          timer = window.setTimeout(step, 22)
        }
      }
    }

    timer = window.setTimeout(step, 260)
    return () => window.clearTimeout(timer)
  }, [reduced, heroInput, inputFocused, heroVisible, documentVisible, promptCursor, language, copy])

  // Auto-rotate theater scenes every 6s when visible and unpaused
  useEffect(() => {
    if (!demoRunning) return
    const timer = window.setTimeout(() => {
      setPublishFeedback(false)
      setIndex(current => (current + 1) % theaterScenes.length)
    }, dwell)
    return () => window.clearTimeout(timer)
  }, [demoRunning, index])

  const handleHeroPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (reduced) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const nx = ((event.clientX - rect.left) / rect.width - 0.5) * 2
    const ny = ((event.clientY - rect.top) / rect.height - 0.5) * 2
    setParallax({
      x: Math.max(-10, Math.min(10, nx * 10)),
      y: Math.max(-10, Math.min(10, ny * 10)),
    })
  }

  const handleHeroPointerLeave = () => {
    setParallax({ x: 0, y: 0 })
  }

  const handleHotPillClick = (prompt: Translation) => {
    setHeroInput(copy(prompt))
    inputRef.current?.focus()
  }

  const submitHero = (event: React.FormEvent) => {
    event.preventDefault()
    openLogin(heroInput.trim())
  }

  const peekScale = (0.96 + 0.04 * peekProgress).toFixed(4)
  const peekLift = (-8 * peekProgress).toFixed(1)
  const fallbackPlaceholder = copy(typewriterPrompts[0]!)
  const showTypewriterOverlay = !reduced && !heroInput && !inputFocused

  return (
    <section
      className="zv-showcase"
      data-scene={scene.id}
      data-running={demoRunning}
      style={{ '--showcase-dwell': `${dwell}ms` } as CSSProperties}
    >
      {/* ── H1A: Apple × MiniMax Morning Optical Minimalism Hero ── */}
      <div
        className="zv-launch-hero"
        ref={heroRef}
        onPointerMove={handleHeroPointerMove}
        onPointerLeave={handleHeroPointerLeave}
      >
        <HeroSilkWaves />

        {/* 4 Interactive Depth-of-Field Floating Hot-Topic Pills (desktop >= 1024px) */}
        <div className="zv-hero-orbit-layer">
          {heroHotPills.map(pill => (
            <button
              key={pill.id}
              type="button"
              className={`zv-orbit-chip zv-orbit-${pill.slot}`}
              style={{
                '--zv-px': `${(parallax.x * pill.depth).toFixed(1)}px`,
                '--zv-py': `${(parallax.y * pill.depth).toFixed(1)}px`,
              } as CSSProperties}
              onClick={() => handleHotPillClick(pill.prompt)}
            >
              <PillIcon kind={pill.icon} />
              <span className="zv-orbit-label">{copy(pill.label)}</span>
              {pill.metric && <strong className="zv-orbit-metric">{pill.metric}</strong>}
            </button>
          ))}
        </div>

        <div className="zv-launch-hero-inner">
          <div className="zv-hero-badge zv-hero-reveal">
            <BrandMark variant="mark" size={16} alt="" />
            <span>{copy(['智枢万象 ZSVerse · 多模态 AI 创作者引擎', 'ZSVerse · Multimodal AI Creator Engine'])}</span>
          </div>

          <div className="zv-showcase-story zv-hero-reveal">
            <h1>{copy(['把每个灵感，聊成爆款作品', 'Turn Every Spark into Winning Work'])}</h1>
            <p>
              {copy([
                '面向小红书、闲鱼、抖音与内容创作者。深度检索热点、自然对话创作、商业级生图与智能发布，一站贯通。',
                'Built for Xiaohongshu, Xianyu, Douyin, and creators. Deep trend research, AI dialogue, studio visuals, and smart publishing in one workspace.',
              ])}
            </p>
          </div>

          {/* Dynamic MiniMax Frosted Glass Command Bar */}
          <form
            className="zv-minimax-bar zv-hero-reveal"
            onSubmit={submitHero}
            role="search"
            aria-label={copy(['立即体验智枢万象', 'Try ZSVerse now'])}
          >
            <div className="zv-minimax-input-wrap">
              <input
                ref={inputRef}
                type="text"
                value={heroInput}
                onFocus={() => setInputFocused(true)}
                onBlur={() => setInputFocused(false)}
                onChange={e => setHeroInput(e.target.value)}
                placeholder={showTypewriterOverlay ? '' : fallbackPlaceholder}
                aria-label={copy(['输入你想完成的任务', 'Describe your task'])}
                maxLength={300}
              />
              {showTypewriterOverlay && (
                <span className="zv-typewriter-ghost" aria-hidden="true">
                  <span>{typedText || fallbackPlaceholder}</span>
                  <i className="zv-typewriter-cursor" />
                </span>
              )}
            </div>
            <button type="submit" className="zv-minimax-submit">
              <span>{copy(['立即体验', 'Try Now'])}</span>
              <ArrowRight size={15} className="zv-btn-arrow" aria-hidden="true" />
            </button>
          </form>

          {/* Dual Auxiliary Pill Buttons */}
          <div className="zv-hero-quick-links zv-hero-reveal">
            <a className="zv-hero-glass-btn" href={windowsRelease.primaryUrl}>
              <WindowsGlyph />
              <span>Download for Windows</span>
            </a>
            <a className="zv-hero-glass-btn" href={repository} target="_blank" rel="noopener noreferrer">
              <GitHubGlyph />
              <span>{copy(['在 GitHub 查看', 'View on GitHub'])}</span>
            </a>
          </div>

          <WelcomeOffer />
        </div>

        {/* Hero Bottom Workbench Window Peek (Scroll-Linked Reveal) */}
        <div className="zv-hero-peek-wrap" aria-hidden="true">
          <div
            className="zv-hero-peek"
            style={{ transform: `translate3d(0, ${peekLift}px, 0) scale(${peekScale})` }}
          >
            <div className="zv-hero-peek-bar">
              <div className="zv-hero-peek-nav">
                <BrandMark variant="mark" size={18} alt="" />
                <ChevronLeft size={14} />
                <ChevronRight size={14} />
                <RefreshCw size={13} />
              </div>
              <div className="zv-hero-peek-search">
                <Search size={13} />
                <span className="zv-peek-bar-line" />
                <kbd>⌘ K</kbd>
              </div>
              <div className="zv-hero-peek-right">
                <Bell size={14} />
                <Plus size={14} />
                <span className="zv-peek-avatar" />
              </div>
            </div>
            <div className="zv-hero-peek-grid">
              <div className="zv-peek-col-side">
                <span className="zv-peek-row is-active" />
                <span className="zv-peek-row" />
                <span className="zv-peek-row short" />
              </div>
              <div className="zv-peek-col-chart">
                <span className="zv-peek-chip" />
                <svg viewBox="0 0 180 62" fill="none">
                  <path d="M4 50 C 32 48, 48 16, 82 28 C 110 38, 134 10, 176 16" stroke="#2563eb" strokeWidth="2.2" strokeLinecap="round" />
                  <path d="M4 50 C 32 48, 48 16, 82 28 C 110 38, 134 10, 176 16 L 176 62 L 4 62 Z" fill="url(#zvPeekChartGrad)" />
                  <defs>
                    <linearGradient id="zvPeekChartGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#2563eb" stopOpacity="0.16" />
                      <stop offset="100%" stopColor="#2563eb" stopOpacity="0" />
                    </linearGradient>
                  </defs>
                </svg>
              </div>
              <div className="zv-peek-col-thumbs">
                {showcaseSamples.slice(0, 3).map(sample => (
                  <img key={sample.id} src={sample.src} alt="" loading="lazy" />
                ))}
              </div>
              <div className="zv-peek-col-note">
                <span className="zv-peek-chip" />
                <span className="zv-peek-spark-box"><Sparkles size={14} /></span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── H1B Part 1: Orca-Style Dynamic 3-Stage Collaboration Theater (#product) ── */}
      <div className="zv-theater-section" id="product" ref={demoRef}>
        <div className="zv-section-intro">
          <span className="zv-eyebrow-plain">{copy(['深度检索与全链路协同', 'Deep Research & Full-Chain Collaboration'])}</span>
          <h2>{copy(['从爆款洞察到一键发布，同屏实时运转', 'From Viral Insights to One-Click Publishing, Live in One View'])}</h2>
        </div>

        {/* 5 Interactive Scene-Switching Pills + Accessible Playback Controls */}
        <div
          className="zv-theater-controls-bar"
          onFocus={event => {
            if (event.target instanceof HTMLElement && event.target.matches(':focus-visible')) {
              setKeyboardFocused(true)
            }
          }}
          onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) setKeyboardFocused(false)
          }}
        >
          <div className="zv-theater-tabs" role="group" aria-label={copy(['产品展示', 'Product preview'])}>
            {theaterScenes.map((item, i) => (
              <button
                key={item.id}
                type="button"
                className="zv-theater-tab"
                aria-pressed={i === index}
                aria-controls="zv-showcase-product"
                onClick={() => {
                  setPublishFeedback(false)
                  setIndex(i)
                }}
              >
                <span>{copy(item.label)}</span>
              </button>
            ))}
          </div>

          <div className="zv-showcase-playback">
            <button
              type="button"
              className="zv-playback-btn"
              aria-pressed={manualPaused}
              aria-label={manualPaused ? copy(['继续播放演示', 'Resume product tour']) : copy(['暂停演示', 'Pause product tour'])}
              onClick={() => setManualPaused(v => !v)}
            >
              {manualPaused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
              <span>{manualPaused ? copy(['播放', 'Play']) : copy(['暂停', 'Pause'])}</span>
            </button>
            <button
              type="button"
              className="zv-playback-btn"
              aria-label={copy(['重播演示', 'Replay product tour'])}
              onClick={() => {
                setPublishFeedback(false)
                setIndex(0)
                setManualPaused(false)
                setKeyboardFocused(false)
              }}
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>{copy(['重播', 'Replay'])}</span>
            </button>
          </div>
        </div>

        {/* Dynamic 3-Stage Collaboration Window */}
        <figure
          className="zv-theater-window"
          id="zv-showcase-product"
          aria-label={copy(scene.label)}
          onMouseEnter={() => setTheaterHovered(true)}
          onMouseLeave={() => setTheaterHovered(false)}
        >
          <div className="zv-theater-chrome">
            <div className="zv-orca-dots"><span /><span /><span /></div>
            <div className="zv-theater-path">
              <BrandMark variant="mark" size={16} alt="" />
              <span>ZSVerse / {copy(scene.workspacePath)}</span>
            </div>
            <div className="zv-theater-live">
              <span className="zv-live-dot" />
              <span className="zv-live-bar" />
              <span className="zv-live-avatar" />
            </div>
          </div>

          <div className="zv-theater-canvas" key={scene.id}>
            {/* Left Column: Live Viral Data Insights */}
            <div className="zv-theater-col zv-theater-col-left">
              <div className="zv-theater-col-head">{copy(['爆款数据洞察', 'Viral Data Insights'])}</div>
              <div className="zv-theater-signal-list">
                {scene.signals.map((sig, sIdx) => {
                  const thumb = showcaseSamples[sig.sampleIdx % showcaseSamples.length]?.src
                  return (
                    <article
                      key={sig.id}
                      className="zv-t-signal-card"
                      style={{ '--sig-delay': `${sIdx * 0.65}s` } as CSSProperties}
                    >
                      <div className="zv-t-signal-body">
                        <div className="zv-t-signal-meta">
                          <span className="zv-t-dot" style={{ background: sig.color }} />
                          <strong>{copy(sig.platform)}</strong>
                          <small>{copy(sig.time)}</small>
                        </div>
                        <p className="zv-t-signal-title">{copy(sig.title)}</p>
                        <p className="zv-t-signal-excerpt">{copy(sig.excerpt)}</p>
                        <span className="zv-t-signal-stat">{sig.stat}</span>
                      </div>
                      {thumb && <img className="zv-t-signal-thumb" src={thumb} alt="" loading="lazy" />}
                    </article>
                  )
                })}
              </div>
            </div>

            {/* Dynamic SVG Cobalt Current Connectors (Left -> Center) */}
            <div className="zv-theater-wire-col" aria-hidden="true">
              <svg className="zv-theater-wires-desktop" viewBox="0 0 74 320" preserveAspectRatio="none" fill="none">
                <path className="zv-tw-base" d="M0 58 C 36 58, 36 160, 74 160" />
                <path className="zv-tw-base" d="M0 160 L 74 160" />
                <path className="zv-tw-base" d="M0 262 C 36 262, 36 160, 74 160" />
                <path className="zv-tw-pulse p1" d="M0 58 C 36 58, 36 160, 74 160" />
                <path className="zv-tw-pulse p2" d="M0 160 L 74 160" />
                <path className="zv-tw-pulse p3" d="M0 262 C 36 262, 36 160, 74 160" />
                <circle cx="4" cy="58" r="3" fill="#2563eb" />
                <circle cx="4" cy="160" r="3" fill="#2563eb" />
                <circle cx="4" cy="262" r="3" fill="#2563eb" />
                <circle cx="70" cy="160" r="3.5" fill="#2563eb" />
              </svg>
              <svg className="zv-theater-wires-mobile" viewBox="0 0 40 36" fill="none">
                <path className="zv-tw-base" d="M20 0 L 20 36" />
                <path className="zv-tw-pulse p1" d="M20 0 L 20 36" />
                <circle cx="20" cy="32" r="3" fill="#2563eb" />
              </svg>
            </div>

            {/* Center Column: Interactive Full-Chain Collaboration Node Canvas */}
            <div className="zv-theater-col zv-theater-col-center">
              <div className="zv-theater-col-head">
                <span>{copy(['全链路协同工作台', 'Full-Chain Collaboration Canvas'])}</span>
                <span className="zv-theater-head-tag">{copy(scene.centerBadge)}</span>
              </div>

              <div className="zv-node-stage">
                <div className="zv-node-card is-source">
                  <span className="zv-node-kicker"><ScanSearch size={12} />{copy(scene.insightTitle)}</span>
                  <span className="zv-node-line" />
                  <span className="zv-node-line short" />
                  <span className="zv-node-pill-ok">{copy(['已提取', 'Ready'])}</span>
                </div>

                <div className="zv-node-arrow" aria-hidden="true">→</div>

                <div className="zv-node-card is-core">
                  <div className="zv-node-core-head">
                    <Sparkles size={13} />
                    <strong>{copy(scene.centerNodeTitle)}</strong>
                    <span className="zv-node-pct">{scene.progress}%</span>
                  </div>
                  <div className="zv-node-visual">
                    <img
                      src={showcaseSamples[index % showcaseSamples.length]?.src}
                      alt=""
                      loading="lazy"
                    />
                    <span className="zv-node-play-badge"><Sparkles size={12} /></span>
                  </div>
                  <div className="zv-node-progress-track">
                    <span style={{ width: `${scene.progress}%` }} />
                  </div>
                </div>

                <div className="zv-node-arrow" aria-hidden="true">→</div>

                <div className="zv-node-card is-output">
                  <span className="zv-node-kicker"><CheckCircle2 size={12} />{copy(scene.centerDraftTitle)}</span>
                  <p className="zv-node-draft-text">{copy(scene.centerDraftLine)}</p>
                  <div className="zv-node-params">
                    {scene.params.map((param, pIdx) => (
                      <div key={pIdx} className="zv-node-param-row">
                        <span>{copy(param.k)}</span>
                        <strong>{copy(param.v)}</strong>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Dynamic SVG Cobalt Current Connectors (Center -> Right) */}
            <div className="zv-theater-wire-col" aria-hidden="true">
              <svg className="zv-theater-wires-desktop" viewBox="0 0 74 320" preserveAspectRatio="none" fill="none">
                <path className="zv-tw-base" d="M0 160 C 38 160, 38 56, 74 56" />
                <path className="zv-tw-base" d="M0 160 C 38 160, 38 124, 74 124" />
                <path className="zv-tw-base" d="M0 160 C 38 160, 38 196, 74 196" />
                <path className="zv-tw-base" d="M0 160 C 38 160, 38 264, 74 264" />
                <path className="zv-tw-pulse p2" d="M0 160 C 38 160, 38 56, 74 56" />
                <path className="zv-tw-pulse p3" d="M0 160 C 38 160, 38 124, 74 124" />
                <path className="zv-tw-pulse p1" d="M0 160 C 38 160, 38 196, 74 196" />
                <path className="zv-tw-pulse p2" d="M0 160 C 38 160, 38 264, 74 264" />
                <circle cx="4" cy="160" r="3.5" fill="#2563eb" />
                <circle cx="70" cy="56" r="2.8" fill="#10b981" />
                <circle cx="70" cy="124" r="2.8" fill="#10b981" />
                <circle cx="70" cy="196" r="2.8" fill="#10b981" />
                <circle cx="70" cy="264" r="2.8" fill="#10b981" />
              </svg>
              <svg className="zv-theater-wires-mobile" viewBox="0 0 40 36" fill="none">
                <path className="zv-tw-base" d="M20 0 L 20 36" />
                <path className="zv-tw-pulse p2" d="M20 0 L 20 36" />
                <circle cx="20" cy="32" r="3" fill="#10b981" />
              </svg>
            </div>

            {/* Right Column: One-Click Multi-Platform Publishing */}
            <div className="zv-theater-col zv-theater-col-right">
              <div className="zv-theater-col-head">{copy(['一键多平台发布', 'One-Click Publishing'])}</div>
              <div className="zv-theater-target-list">
                {scene.targets.map((target, tIdx) => (
                  <div
                    key={target.id}
                    className={`zv-t-target-row${publishFeedback ? ' is-confirmed' : ''}`}
                    style={{ '--target-delay': `${tIdx * 120}ms` } as CSSProperties}
                  >
                    <span className="zv-t-target-badge" style={{ background: target.color }}>{target.badge}</span>
                    <div className="zv-t-target-info">
                      <strong>{copy(target.name)}</strong>
                      <small>{copy(target.sub)}</small>
                    </div>
                    <span className="zv-t-ready-pill">
                      <i aria-hidden="true" />
                      {publishFeedback ? copy(['已打包', 'Packed']) : copy(['就绪', 'Ready'])}
                    </span>
                  </div>
                ))}
              </div>
              <div className="zv-theater-target-foot">
                <button
                  type="button"
                  className="zv-t-refresh-btn"
                  onClick={() => {
                    setPublishFeedback(false)
                    setIndex(current => (current + 1) % theaterScenes.length)
                  }}
                >
                  {copy(['切换场景', 'Next Flow'])}
                </button>
                <button
                  type="button"
                  className={`zv-t-publish-btn${publishFeedback ? ' is-done' : ''}`}
                  onClick={() => setPublishFeedback(v => !v)}
                >
                  {publishFeedback ? <Check size={13} aria-hidden="true" /> : <Send size={13} aria-hidden="true" />}
                  <span>{publishFeedback ? copy(['已就绪 · 待人工确认', 'Bundle Ready']) : copy(['一键发布', 'Publish Kit'])}</span>
                </button>
              </div>
            </div>
          </div>
        </figure>
      </div>

      {/* ── H1B Part 2: Apple Bento 4-Tile Interactive Feature Matrix ── */}
      <div className="zv-bento-section" aria-label={copy(['核心能力矩阵', 'Core capabilities matrix'])}>
        <div className="zv-bento-grid">
          {/* Tile 1 (6 cols): Image Studio Commercial Visuals */}
          <article className="zv-bento-card zv-bento-studio">
            <div className="zv-bento-head">
              <div>
                <h3>{copy(['Image Studio 商业生图', 'Image Studio Commercial Visuals'])}</h3>
                <p>{copy(['高精商业视觉 · 懂产品更懂审美', 'Studio-grade commercial visuals tailored for conversion'])}</p>
              </div>
              <button
                type="button"
                className="zv-bento-mini-cta"
                onClick={() => openLogin(copy(typewriterPrompts[2]!))}
              >
                {copy(['立即体验', 'Try'])}
                <ArrowRight size={13} />
              </button>
            </div>
            <div className="zv-bento-gallery">
              {showcaseSamples.slice(0, 5).map(sample => (
                <button
                  key={sample.id}
                  type="button"
                  className="zv-bento-sample"
                  onClick={() => openLogin(copy(sample.prompt))}
                  title={copy(sample.title)}
                >
                  <img src={sample.src} alt={copy(sample.title)} loading="lazy" />
                  <span className="zv-bento-sample-meta">
                    <strong>{copy(sample.categoryLabel)}</strong>
                    <small>{sample.ratio}</small>
                  </span>
                </button>
              ))}
            </div>
          </article>

          {/* Tile 2 (6 cols): Content Library · 3D Frosted Glass Folder */}
          <article className="zv-bento-card zv-bento-folder">
            <div className="zv-bento-folder-info">
              <div className="zv-bento-head">
                <div>
                  <h3>{copy(['内容库 · 3D 毛玻璃文件夹', 'Library · 3D Frosted Glass Folders'])}</h3>
                  <p>{copy(['多维资产沉淀 · 智能标签检索', 'Multi-dimensional asset folders with smart tag search'])}</p>
                </div>
              </div>
              <div className="zv-bento-folder-tags" role="group" aria-label={copy(['内容库标签筛选', 'Library tag filters'])}>
                {folderTags.map(tag => (
                  <button
                    key={tag.id}
                    type="button"
                    className={`zv-bento-tag${activeFolderTag === tag.id ? ' is-active' : ''}`}
                    aria-pressed={activeFolderTag === tag.id}
                    onClick={() => setActiveFolderTag(tag.id)}
                  >
                    {copy(tag.label)}
                  </button>
                ))}
              </div>
              <div className="zv-bento-mini-thumbs">
                {showcaseSamples.slice(0, 4).map(sample => (
                  <img key={sample.id} src={sample.src} alt="" loading="lazy" />
                ))}
              </div>
            </div>

            <div className="zv-bento-folder-stage" aria-label={copy(['3D 毛玻璃文件夹交互预览', 'Interactive 3D frosted glass folder preview'])}>
              <div className="zv-glass-folder-3d" tabIndex={0}>
                <div className="zv-gf-back">
                  <span className="zv-gf-tab" />
                </div>
                <div className="zv-gf-sheets">
                  <span className="zv-gf-sheet s1">
                    {showcaseSamples[0] && <img src={showcaseSamples[0].src} alt="" loading="lazy" />}
                  </span>
                  <span className="zv-gf-sheet s2">
                    {showcaseSamples[1] && <img src={showcaseSamples[1].src} alt="" loading="lazy" />}
                  </span>
                  <span className="zv-gf-sheet s3">
                    {showcaseSamples[2] && <img src={showcaseSamples[2].src} alt="" loading="lazy" />}
                  </span>
                </div>
                <div className="zv-gf-front">
                  <span className="zv-gf-badge"><FolderOpen size={13} />{copy(['爆款资产', 'Assets'])}</span>
                  <span className="zv-gf-count">24</span>
                </div>
              </div>
            </div>
          </article>

          {/* Tile 3 (7 cols): 10 Independent Modules Matrix */}
          <article className="zv-bento-card zv-bento-modules">
            <div className="zv-bento-head">
              <div>
                <h3>{copy(['十大独立模块矩阵', '10 Independent Module Matrix'])}</h3>
                <p>{copy(['原子化能力按需启用，全链路深度协同', 'Atomic modules with strict boundaries, unified in one workflow'])}</p>
              </div>
            </div>
            <ul className="zv-module-pills" aria-label={copy(['十大独立模块', 'Ten independent modules'])}>
              {tenIndependentModules.map(mod => {
                const Icon = mod.icon
                return (
                  <li key={mod.id} className="zv-module-pill">
                    <span className="zv-module-pill-icon" style={{ color: mod.accent }}>
                      <Icon size={15} aria-hidden="true" />
                    </span>
                    <span>{copy(mod.label)}</span>
                  </li>
                )
              })}
            </ul>
          </article>

          {/* Tile 4 (5 cols): ZS Card & ZS Plan Dark Showcase */}
          <article className="zv-bento-card zv-bento-zscard">
            <div className="zv-bento-zscard-inner">
              <ZsMemberCard
                preview
                compact
                cardNumber="000001"
                className="zv-bento-member-card"
              />
              <a className="zv-bento-plan-link" href="/plan">
                <span>{copy(['探索 ZS Plan', 'Explore ZS Plan'])}</span>
                <ArrowRight size={15} aria-hidden="true" />
              </a>
            </div>
          </article>
        </div>
      </div>
    </section>
  )
}
