import { useSamples } from './samples'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import {
  ArrowDown, ArrowRight, Code2, Download, Flame, Image as ImageIcon,
  MessageSquare, Pause, Play, RotateCcw, ScanSearch, Send, Sparkles, TrendingUp, Zap, CheckCircle2,
} from 'lucide-react'
import { BrandMark } from '../components/BrandMark'
import { useSiteLanguage, type Translation } from './siteLocale'
import { repository, windowsRelease } from './publicRelease'
import { WelcomeOffer } from './WelcomeOffer'
import { useTheme } from '../theme/ThemeProvider'

const heroPrompts: readonly Translation[] = [
  ['今天有什么任务？一起搞定！例如：调研小红书秋冬轻奢女包爆款选题', 'What are we creating today? e.g., Find trending fall bag topics'],
  ['帮我生成 3 篇高转化闲鱼商品文案，突出成色与验货保障', 'Write 3 high-converting Xianyu product listings with clear highlights'],
  ['生成一组 4 张冰银极简风格香水棚拍电商主图（3:4）', 'Generate 4 studio perfume product shots in luminous silver-blue'],
]

const heroScenes: ReadonlyArray<{
  id: string
  tag: Translation
  headline: Translation
  sub: Translation
  paletteLight: [string, string, string]
  paletteDark: [string, string, string]
}> = [
  {
    id: 'aurora',
    tag: ['智枢万象 V1.0 · 多模态 AI 创作者引擎', 'ZSVerse V1.0 · Multimodal Creator Engine'],
    headline: ['把每个灵感，聊成爆款作品', 'Turn Every Spark into Winning Work'],
    sub: [
      '面向小红书、闲鱼、抖音与内容创作者。深度检索热点、自然对话创作、商业级生图与智能发布，一站贯通。',
      'Built for creators and e-commerce sellers. Deep research, AI chat, studio imagery, and publishing in one luminous workspace.',
    ],
    paletteLight: ['#2484ff', '#22c1dc', '#7cc4ff'],
    paletteDark: ['#64aeff', '#52e0d8', '#d4eeff'],
  },
  {
    id: 'studio',
    tag: ['Image Studio · 商业级 4K 视觉画布', 'Image Studio · Commercial 4K Visual Canvas'],
    headline: ['一句话出大片，质感跃然屏上', 'Studio-Grade Visuals from One Prompt'],
    sub: [
      '内置 0 Credits 高频商业灵感图例库，斜向动态画布与扑克牌扇形选图，支持改图续作与无损批量打包。',
      'Built-in 0-Credit commercial gallery, fanned poker deck inspection, seamless image editing, and instant ZIP export.',
    ],
    paletteLight: ['#5b5cf6', '#38bdf8', '#a5b4fc'],
    paletteDark: ['#818cf8', '#38bdf8', '#e0e7ff'],
  },
  {
    id: 'signals',
    tag: ['深度市场研究 · 全平台运营中枢', 'Deep Market Research · Omnichannel Ops'],
    headline: ['洞察全网痛点，精准驱动转化', 'Decode Buyer Signals, Drive Conversion'],
    sub: [
      '打通小红书、闲鱼、抖音热门选题、结构化文案与多图发布清单，数据与创作无缝衔接。',
      'Connect Xiaohongshu, Xianyu, and Douyin trends directly to structured copywriting and publishing workflows.',
    ],
    paletteLight: ['#0ea5e9', '#10b981', '#67e8f9'],
    paletteDark: ['#38bdf8', '#34d399', '#a5f3fc'],
  },
]

const heroOrbitPills: ReadonlyArray<{ id: string; slot: string; tag: Translation; text: Translation; metric: string }> = [
  { id: 'xhs', slot: 'left-top', tag: ['小红书热帖', 'Xiaohongshu'], text: ['早秋轻奢通勤包实测清单', 'Autumn commuter bag review'], metric: '12.4k 赞' },
  { id: 'xy', slot: 'left-bottom', tag: ['闲鱼热评', 'Xianyu'], text: ['“成色超新，顺丰当天发，求链接”', '“Mint condition, fast shipping!”'], metric: '98% 好评' },
  { id: 'danmu', slot: 'right-top', tag: ['实时弹幕', 'Live Signal'], text: ['同款冰银礼盒主图点击率 +42%', 'CTR +42% on studio visuals'], metric: 'TOP 3' },
  { id: 'trend', slot: 'right-bottom', tag: ['热搜趋势', 'Trending'], text: ['高转化封面 + 痛点拆解模板', 'High-CTR cover + hook formula'], metric: '+186%' },
]

const captureCards: ReadonlyArray<{ id: string; side: 'left' | 'right'; platform: Translation; title: Translation; metric: string; accent: string }> = [
  { id: 'c1', side: 'left', platform: ['小红书笔记', 'Xiaohongshu'], title: ['极简桌面美学好物合集', 'Minimalist desk setup picks'], metric: '点赞 18.2k · 收藏 6.4k', accent: '#ff4d6d' },
  { id: 'c2', side: 'left', platform: ['闲鱼商品', 'Xianyu'], title: ['99新轻奢通勤托特包 附验货码', 'Like-new leather tote w/ proof'], metric: '想要 342 · 咨询 89', accent: '#f59e0b' },
  { id: 'c3', side: 'left', platform: ['评论区痛点', 'Comments'], title: ['“有没有不撞款、耐脏又轻便的款式？”', '“Looking for lightweight & durable”'], metric: '高频痛点 · 权重 94', accent: '#0ea5e9' },
  { id: 'c4', side: 'right', platform: ['价格区间', 'Pricing'], title: ['¥199–¥399 转化率峰值带', '¥199–¥399 peak conversion band'], metric: '成交占比 61%', accent: '#10b981' },
  { id: 'c5', side: 'right', platform: ['违禁词检测', 'Compliance'], title: ['自动过滤敏感夸大词，保留真实卖点', 'Filters restricted words automatically'], metric: '合规通过 100%', accent: '#6366f1' },
  { id: 'c6', side: 'right', platform: ['竞品爆文', 'Competitor'], title: ['首图 3 秒停顿构图 + 清单式正文', '3-sec visual hook + checklist body'], metric: '互动率 8.7%', accent: '#2484ff' },
]

const demoScenes = [
  {
    id: 'research',
    icon: ScanSearch,
    label: ['深度检索与抓取', 'Deep Research'] as Translation,
    title: ['全网多源热点实时汇聚，自动提炼爆款因子', 'Aggregate trending signals and extract winning angles'] as Translation,
    query: ['秋季轻奢通勤女包 高互动选题', 'Autumn commuter bag trending angles'] as Translation,
    steps: [
      ['扫描小红书与闲鱼公开热帖 · 锁定 48 条高互动样本', 'Scanned 48 high-engagement posts'],
      ['识别评论区 3 大高频痛点：容量 / 自重 / 真伪验货', 'Extracted top 3 buyer pain points'],
      ['生成结构化选题库，一键带入内容创作', 'Structured topic briefs ready for drafting'],
    ] as ReadonlyArray<Translation>,
    kpis: [{ label: ['已提取样本', 'Samples'] as Translation, value: '48' }, { label: ['痛点聚类', 'Insights'] as Translation, value: '12' }, { label: ['选题评分', 'Score'] as Translation, value: '96.4' }],
  },
  {
    id: 'assistant',
    icon: MessageSquare,
    label: ['智枢 AI 助手 · 扑克牌生图', 'AI Assistant & Deck'] as Translation,
    title: ['一句自然对话，文图协同输出与扑克牌扇形选图', 'Natural conversation with fanned poker-card image delivery'] as Translation,
    query: ['帮我写一段轻奢香水种草文案，并出 3 张冰银水波棚拍图', 'Draft perfume copy and generate 3 glacial studio photos'] as Translation,
    steps: [
      ['自动路由：文案生成 + 高精度文生图并行准备', 'Auto-routed copy + studio image task'],
      ['右侧扑克牌扇形呈现组图，点击即抽出居中改名与批量下载', 'Fanned poker deck with instant lightbox & batch ZIP'],
      ['对话历史收纳于大标题抽屉，留白专注每一轮创作', 'Collapsible title drawer keeps canvas clean'],
    ] as ReadonlyArray<Translation>,
    kpis: [{ label: ['本次出图', 'Images'] as Translation, value: '3 张' }, { label: ['文档附件', 'Docs'] as Translation, value: '6 格式' }, { label: ['语音输入', 'Voice'] as Translation, value: '已就绪' }],
  },
  {
    id: 'copy',
    icon: Send,
    label: ['内容创作与智能发布', 'Copy & Publishing'] as Translation,
    title: ['按平台语境精准成稿，图文打包人工确认发布', 'Platform-tuned drafts with structured publish bundles'] as Translation,
    query: ['同步生成小红书种草笔记 + 闲鱼商品描述与话题标签', 'Create Xiaohongshu note & Xianyu listing with tags'] as Translation,
    steps: [
      ['独立保留闲鱼 / 小红书双平台语气、价格与规格字段', 'Dedicated Xianyu & Xiaohongshu field rules'],
      ['自动整理段落与 #话题标签，关联封面图与多图排序', 'Auto-formatted tags & cover ordering'],
      ['生成标准发布材料包，所有最终发布均由人工核验确认', 'Exportable publish kit with human confirmation'],
    ] as ReadonlyArray<Translation>,
    kpis: [{ label: ['平台适配', 'Platforms'] as Translation, value: '双端独立' }, { label: ['草稿云同步', 'Cloud Sync'] as Translation, value: '实时' }, { label: ['合规核验', 'Review'] as Translation, value: '人工确认' }],
  },
  {
    id: 'studio',
    icon: ImageIcon,
    label: ['Image Studio 商业画廊', 'Image Studio'] as Translation,
    title: ['独立商业生图画布，内置零积分高频灵感样图库', 'Dedicated image canvas with zero-credit commercial samples'] as Translation,
    query: ['3:4 电商主图 · 冰川蓝银光感折射质感', '3:4 e-commerce hero · glacial silver-blue lighting'] as Translation,
    steps: [
      ['支持斜向交错背景流 / 横向精选画廊，灵感即点即用', 'Diagonal ambient flow + horizontal sample gallery'],
      ['电商主图 / 抖音封面 / 人物模特 / 品牌海报 6 大分类免费下载', '6 commercial categories downloadable at 0 Credits'],
      ['生成结果无缝复用扑克牌扇形查看、单张保存与组图打包', 'Unified poker-card deck & batch download'],
    ] as ReadonlyArray<Translation>,
    kpis: [{ label: ['样例下载', 'Samples'] as Translation, value: '0 Credits' }, { label: ['画幅比例', 'Ratios'] as Translation, value: '5 种' }, { label: ['改图续作', 'Image Edit'] as Translation, value: '一键选中' }],
  },
] as const

const dwell = 6800
const reduceMotion = '(prefers-reduced-motion: reduce)'

function HeroParticles({ running, dark, palette }: { running: boolean; dark: boolean; palette: readonly [string, string, string] }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const paletteRef = useRef(palette)
  paletteRef.current = palette
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const zParticles = Array.from({ length: 140 }, (_, i) => {
      const seg = i % 3
      const u = ((i * 37) % 100) / 100
      return { seg, u, phase: i * 1.618, size: i % 9 === 0 ? 2.6 : 1.1 + (i % 4) * 0.35, orbit: (i % 7 - 3) * 0.018 }
    })

    let width = 1, height = 1, frame = 0, previous = 0
    const start = performance.now()
    const resize = new ResizeObserver(() => {
      const scale = Math.min(1.5, window.devicePixelRatio || 1)
      width = Math.max(1, canvas.clientWidth)
      height = Math.max(1, canvas.clientHeight)
      canvas.width = Math.round(width * scale)
      canvas.height = Math.round(height * scale)
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
    })
    resize.observe(canvas)

    const draw = (now: number) => {
      if (running) frame = requestAnimationFrame(draw)
      if (running && now - previous < 33) return
      previous = now
      ctx.clearRect(0, 0, width, height)
      const t = (now - start) / 1000
      const motion = t * 0.32

      // 1. Original ZSVerse 45-strand silky aurora ribbon (upgraded to luminous bright blue-cyan-silver)
      ctx.save()
      ctx.lineCap = 'round'
      for (let strand = 0; strand < 42; strand++) {
        const spread = (strand - 20.5) / 20.5
        ctx.beginPath()
        for (let step = 0; step <= 60; step++) {
          const progress = step / 60
          const x = (progress * 1.24 - 0.12) * width
          const envelope = Math.sin(progress * Math.PI)
          const opening = Math.pow(envelope, 2.6)
          const wave = Math.sin(progress * 8.2 + motion + spread * (1.25 + opening))
          const fold = Math.sin(progress * 13 - motion * 0.65 + spread * 2.1)
          const y = height * (0.64 - 0.36 * progress + (0.17 * wave + 0.08 * fold + spread * 0.12) * envelope)
          if (step === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        }
        const [p0, p1, p2] = paletteRef.current
        ctx.strokeStyle = strand % 7 ? (strand < 21 ? p0 : p1) : p2
        ctx.globalAlpha = (dark ? 0.09 + 0.24 * (1 - Math.abs(spread)) : 0.07 + 0.19 * (1 - Math.abs(spread))) * Math.min(1, t * 2 + 0.4)
        ctx.lineWidth = strand % 7 ? 0.9 : 1.7
        ctx.stroke()
      }
      ctx.restore()

      // 2. Subtle Composite Z-Spiral orbital micro-sparks (graceful, never obscures center text)
      const cx = width * 0.5
      const cy = height * 0.48
      const zw = Math.min(width * 0.62, 760)
      const zh = Math.min(height * 0.62, 420)
      ctx.save()
      for (const p of zParticles) {
        const u = (p.u + t * 0.045) % 1
        let zx = 0, zy = 0
        if (p.seg === 0) {
          zx = cx - zw * 0.42 + zw * 0.84 * u
          zy = cy - zh * 0.38
        } else if (p.seg === 1) {
          zx = cx + zw * 0.42 - zw * 0.84 * u
          zy = cy - zh * 0.38 + zh * 0.76 * u
        } else {
          zx = cx - zw * 0.42 + zw * 0.84 * u
          zy = cy + zh * 0.38
        }
        const swirl = p.phase + t * 0.9
        const x = zx + Math.cos(swirl) * (24 + Math.abs(p.orbit) * 900)
        const y = zy + Math.sin(swirl) * (16 + Math.abs(p.orbit) * 600)
        // Fade particles near center text zone to maintain crisp readability
        const distCenter = Math.hypot((x - cx) / (width * 0.26), (y - cy) / (height * 0.26))
        const edgeBoost = Math.min(1, Math.max(0.18, (distCenter - 0.55) * 1.1))
        ctx.fillStyle = p.size > 2 ? (dark ? '#d5f5ff' : '#1264d1') : (dark ? '#7cc4ff' : '#22c1dc')
        ctx.globalAlpha = (dark ? 0.38 : 0.28) * edgeBoost * (0.65 + 0.35 * Math.sin(swirl))
        ctx.beginPath()
        ctx.arc(x, y, p.size, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()
    }

    draw(performance.now())
    return () => { cancelAnimationFrame(frame); resize.disconnect() }
  }, [running, dark])

  return <canvas ref={ref} className="zv-hero-particles" aria-hidden="true" />
}

export function SiteShowcase({ openLogin }: { openLogin: (prompt?: string) => void }) {
  const { copy } = useSiteLanguage()
  const samples = useSamples()
  const featured = ['ecommerce', 'model', 'douyin', 'xiaohongshu', 'poster'].map(
    category => samples.find(sample => sample.category === category),
  )
  const { resolved } = useTheme()
  const [index, setIndex] = useState(0)
  const [heroSlide, setHeroSlide] = useState(0)
  const [heroPaused, setHeroPaused] = useState(false)
  const [promptIdx, setPromptIdx] = useState(0)
  const [heroInput, setHeroInput] = useState('')
  const [pulseCount, setPulseCount] = useState(1284)
  const [manualPaused, setManualPaused] = useState(false)
  const [keyboardFocused, setKeyboardFocused] = useState(false)
  const [reduced, setReduced] = useState(() => matchMedia(reduceMotion).matches)
  const [heroVisible, setHeroVisible] = useState(true)
  const [demoVisible, setDemoVisible] = useState(false)
  const [documentVisible, setDocumentVisible] = useState(() => !document.hidden)
  const heroRef = useRef<HTMLDivElement>(null)
  const demoRef = useRef<HTMLDivElement>(null)
  const scene = demoScenes[index]!
  const heroRunning = !reduced && heroVisible && documentVisible
  const demoRunning = !reduced && demoVisible && documentVisible && !manualPaused && !keyboardFocused

  useEffect(() => {
    const media = matchMedia(reduceMotion)
    const preference = () => setReduced(media.matches)
    const visibility = () => setDocumentVisible(!document.hidden)
    const heroObserver = new IntersectionObserver(([entry]) => setHeroVisible(!!entry?.isIntersecting), { threshold: 0.1 })
    const demoObserver = new IntersectionObserver(([entry]) => setDemoVisible(!!entry?.isIntersecting), { threshold: 0.15 })
    if (heroRef.current) heroObserver.observe(heroRef.current)
    if (demoRef.current) demoObserver.observe(demoRef.current)
    media.addEventListener('change', preference)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      heroObserver.disconnect()
      demoObserver.disconnect()
      media.removeEventListener('change', preference)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])

  useEffect(() => {
    if (!demoRunning) return
    const timer = window.setTimeout(() => setIndex(current => (current + 1) % demoScenes.length), dwell)
    return () => window.clearTimeout(timer)
  }, [demoRunning, index])

  useEffect(() => {
    if (reduced || heroInput) return
    const timer = window.setInterval(() => setPromptIdx(i => (i + 1) % heroPrompts.length), 4200)
    return () => window.clearInterval(timer)
  }, [reduced, heroInput])

  useEffect(() => {
    if (!heroRunning || heroPaused || heroInput) return
    const timer = window.setInterval(() => setHeroSlide(s => (s + 1) % heroScenes.length), 6200)
    return () => window.clearInterval(timer)
  }, [heroRunning, heroPaused, heroInput])

  useEffect(() => {
    if (reduced) return
    const timer = window.setInterval(() => setPulseCount(c => c + 1), 2200)
    return () => window.clearInterval(timer)
  }, [reduced])

  const submitHero = (event: React.FormEvent) => {
    event.preventDefault()
    openLogin(heroInput.trim())
  }

  return (
    <section
      className="zv-showcase"
      data-scene={scene.id}
      data-running={demoRunning}
      style={{ '--showcase-dwell': `${dwell}ms` } as CSSProperties}
    >
      {/* ── HERO: Minimax-Caliber Kinetic Rotating Stage + Preserved Command Bar (#4) ── */}
      {(() => {
        const activeHero = heroScenes[heroSlide]!
        const palette = resolved === 'dark' ? activeHero.paletteDark : activeHero.paletteLight
        return (
      <div className="zv-launch-hero" data-hero-scene={activeHero.id} ref={heroRef}>
        <div className="zv-hero-atmosphere" aria-hidden="true">
          <div className="zv-hero-morph zv-hero-morph-a" />
          <div className="zv-hero-morph zv-hero-morph-b" />
          <div className="zv-hero-morph zv-hero-morph-c" />
        </div>
        <HeroParticles running={heroRunning} dark={resolved === 'dark'} palette={palette} />

        {/* 4 Feather-light outer orbit fragments (desktop >= 1120px only, never obscures center) */}
        <div className="zv-hero-orbit-layer" aria-hidden="true">
          {heroOrbitPills.map(pill => (
            <div key={pill.id} className={`zv-orbit-chip zv-orbit-${pill.slot}`}>
              <span className="zv-orbit-tag">{copy(pill.tag)}</span>
              <span className="zv-orbit-text">{copy(pill.text)}</span>
              <strong className="zv-orbit-metric">{pill.metric}</strong>
            </div>
          ))}
        </div>

        <div className="zv-launch-hero-inner">
          <div className="zv-showcase-brand">
            <BrandMark size={38} />
            <h1>{copy(['智枢万象', 'ZSVerse'])}{copy([' ZSVerse', ''])}</h1>
            <span key={activeHero.id} className="zv-hero-badge zv-hero-slide-in"><Sparkles size={13} />{copy(activeHero.tag)}</span>
          </div>

          <div key={`story-${activeHero.id}`} className="zv-showcase-story zv-hero-slide-in">
            <h2><span>{copy(activeHero.headline)}</span></h2>
            <p>{copy(activeHero.sub)}</p>
          </div>

          {/* #3 Preserved MiniMax-Style Frosted Glass Command Bar */}
          <form className="zv-minimax-bar" onSubmit={submitHero} role="search" aria-label={copy(['立即体验智枢万象', 'Try ZSVerse now'])}>
            <span className="zv-minimax-caret" aria-hidden="true" />
            <input
              type="text"
              value={heroInput}
              onChange={e => setHeroInput(e.target.value)}
              placeholder={copy(heroPrompts[promptIdx]!)}
              aria-label={copy(['输入你想完成的任务', 'Describe your task'])}
              maxLength={300}
            />
            <button type="submit" className="zv-minimax-submit">
              {copy(['立即体验', 'Try Now'])}
              <ArrowRight size={16} />
            </button>
          </form>

          {/* #2 Preserved Elevated Glass Dual Pill Buttons right beneath the command bar */}
          <div className="zv-hero-quick-links">
            <a className="zv-hero-glass-btn primary" href={windowsRelease.primaryUrl}>
              <Download size={16} />
              <span>Download for Windows</span>
            </a>
            <a className="zv-hero-glass-btn" href={repository} target="_blank" rel="noopener noreferrer">
              <Code2 size={16} />
              <span>{copy(['在 GitHub 查看', 'View on GitHub'])}</span>
            </a>
          </div>

          <WelcomeOffer />

          {/* Minimax-style Hero Scene Progress Dots & Playback Control */}
          <div className="zv-hero-stage-controls" role="group" aria-label={copy(['首屏场景切换', 'Hero scenes'])}>
            {heroScenes.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                className={`zv-hero-dot${idx === heroSlide ? ' active' : ''}`}
                aria-label={copy(item.tag)}
                aria-pressed={idx === heroSlide}
                onClick={() => setHeroSlide(idx)}
              >
                <span className="zv-hero-dot-fill" />
              </button>
            ))}
            <button
              type="button"
              className="zv-hero-pause"
              aria-label={heroPaused ? copy(['播放首屏转场', 'Play hero transition']) : copy(['暂停首屏转场', 'Pause hero transition'])}
              onClick={() => setHeroPaused(v => !v)}
            >
              {heroPaused ? <Play size={11} /> : <Pause size={11} />}
            </button>
          </div>

          <a className="zv-showcase-more" href="#capture-flow" aria-label={copy(['浏览核心能力', 'Explore capabilities'])}>
            <ArrowDown size={17} />
          </a>
        </div>
      </div>
        )
      })()}

      {/* ── #4 DATA CAPTURE & DEEP RESEARCH VISUAL CURRENT STAGE ── */}
      <div className="zv-capture-stage" id="capture-flow">
        <div className="zv-section-intro">
          <span className="zv-eyebrow"><Zap size={14} />{copy(['深度检索与多源捕获', 'Deep Signal Capture'])}</span>
          <h3>{copy(['全网热点实时汇聚，脉冲电流直连创作中枢', 'Live Market Signals Flowing Straight into Your Workspace'])}</h3>
          <p>{copy([
            '实时聚合小红书高赞笔记、闲鱼热卖评价与评论区真实痛点，自动清洗提炼为可直接创作的结构化选题。',
            'Synthesize Xiaohongshu notes, Xianyu listings, and buyer comments into structured briefs ready for creation.',
          ])}</p>
        </div>

        <div className="zv-capture-grid">
          <div className="zv-capture-col">
            {captureCards.filter(c => c.side === 'left').map(card => (
              <article key={card.id} className="zv-signal-card">
                <div className="zv-signal-head">
                  <span className="zv-signal-dot" style={{ background: card.accent }} />
                  <span>{copy(card.platform)}</span>
                </div>
                <strong>{copy(card.title)}</strong>
                <small>{card.metric}</small>
              </article>
            ))}
          </div>

          <div className="zv-capture-core">
            {/* SVG Data Current Pulses converging from left & right */}
            <svg className="zv-current-svg" viewBox="0 0 640 320" preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <linearGradient id="zvCurrentGrad" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#2484ff" stopOpacity="0.15" />
                  <stop offset="50%" stopColor="#22c1dc" stopOpacity="0.95" />
                  <stop offset="100%" stopColor="#1264d1" stopOpacity="0.2" />
                </linearGradient>
              </defs>
              <path className="zv-wire-base" d="M 0 56 C 140 56, 175 135, 320 160" />
              <path className="zv-wire-base" d="M 0 160 C 130 160, 190 160, 320 160" />
              <path className="zv-wire-base" d="M 0 264 C 140 264, 175 185, 320 160" />
              <path className="zv-wire-base" d="M 640 56 C 500 56, 465 135, 320 160" />
              <path className="zv-wire-base" d="M 640 160 C 510 160, 450 160, 320 160" />
              <path className="zv-wire-base" d="M 640 264 C 500 264, 465 185, 320 160" />

              <path className="zv-wire-pulse p1" d="M 0 56 C 140 56, 175 135, 320 160" stroke="url(#zvCurrentGrad)" />
              <path className="zv-wire-pulse p2" d="M 0 160 C 130 160, 190 160, 320 160" stroke="url(#zvCurrentGrad)" />
              <path className="zv-wire-pulse p3" d="M 0 264 C 140 264, 175 185, 320 160" stroke="url(#zvCurrentGrad)" />
              <path className="zv-wire-pulse p4" d="M 640 56 C 500 56, 465 135, 320 160" stroke="url(#zvCurrentGrad)" />
              <path className="zv-wire-pulse p5" d="M 640 160 C 510 160, 450 160, 320 160" stroke="url(#zvCurrentGrad)" />
              <path className="zv-wire-pulse p6" d="M 640 264 C 500 264, 465 185, 320 160" stroke="url(#zvCurrentGrad)" />
            </svg>

            <div className="zv-hub-card">
              <div className="zv-hub-logo">
                <BrandMark size={40} />
                <div>
                  <strong>{copy(['ZSVerse 智枢检索中枢', 'ZSVerse Research Core'])}</strong>
                  <span><TrendingUp size={13} />{copy(['实时结构化入库中', 'Structuring live insights'])}</span>
                </div>
              </div>
              <div className="zv-hub-metrics">
                <div><span>{copy(['今日捕获', 'Captured'])}</span><strong>{pulseCount.toLocaleString()}</strong></div>
                <div><span>{copy(['高转化选题', 'Top Briefs'])}</span><strong>86</strong></div>
                <div><span>{copy(['双平台覆盖', 'Channels'])}</span><strong>{copy(['闲鱼 · 小红书', 'Xianyu · XHS'])}</strong></div>
              </div>
              <div className="zv-hub-feed">
                <div><CheckCircle2 size={14} /><span>{copy(['已提取「轻奢通勤包」3 项高转化卖点', 'Extracted 3 conversion hooks for commuter bags'])}</span></div>
                <div><Flame size={14} /><span>{copy(['评论区高频痛点已同步至内容创作工作台', 'Buyer pain points synced to Copywriting'])}</span></div>
              </div>
            </div>
          </div>

          <div className="zv-capture-col">
            {captureCards.filter(c => c.side === 'right').map(card => (
              <article key={card.id} className="zv-signal-card">
                <div className="zv-signal-head">
                  <span className="zv-signal-dot" style={{ background: card.accent }} />
                  <span>{copy(card.platform)}</span>
                </div>
                <strong>{copy(card.title)}</strong>
                <small>{card.metric}</small>
              </article>
            ))}
          </div>
        </div>
      </div>

      {/* ── #5 ORCA-STYLE INTERACTIVE SYSTEM DEMO STAGE ── */}
      <div className="zv-launch-preview" id="product" ref={demoRef}>
        <div className="zv-section-intro">
          <span className="zv-eyebrow"><Sparkles size={14} />{copy(['全链路动态系统演示', 'Interactive Product Tour'])}</span>
          <h3>{copy(['一个明亮流畅的工作台，覆盖 10 大独立业务闭环', 'One Luminous Workspace Across 10 Independent Modules'])}</h3>
        </div>

        <div
          className="zv-showcase-controls"
          aria-label={copy(['产品展示', 'Product preview'])}
          onFocus={event => {
            if (event.target instanceof HTMLElement && event.target.matches(':focus-visible')) {
              setKeyboardFocused(true)
            }
          }}
          onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) setKeyboardFocused(false)
          }}
        >
          {demoScenes.map((value, i) => {
            const Icon = value.icon
            return (
              <button
                key={value.id}
                type="button"
                aria-pressed={i === index}
                aria-controls="zv-showcase-product"
                onClick={() => setIndex(i)}
              >
                <Icon size={15} aria-hidden="true" />
                <span>{copy(value.label)}</span>
              </button>
            )
          })}
          <span className="zv-showcase-playback">
            <button
              type="button"
              aria-pressed={manualPaused}
              aria-label={manualPaused ? copy(['继续播放演示', 'Resume product tour']) : copy(['暂停演示', 'Pause product tour'])}
              onClick={() => setManualPaused(v => !v)}
            >
              {manualPaused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
              <span>{manualPaused ? copy(['播放', 'Play']) : copy(['暂停', 'Pause'])}</span>
            </button>
            <button
              type="button"
              aria-label={copy(['重播演示', 'Replay product tour'])}
              onClick={() => { setIndex(0); setManualPaused(false); setKeyboardFocused(false) }}
            >
              <RotateCcw size={14} aria-hidden="true" />
              <span>{copy(['重播', 'Replay'])}</span>
            </button>
          </span>
        </div>

        <figure className="zv-orca-window" id="zv-showcase-product" aria-label={copy(scene.label)}>
          <div className="zv-orca-chrome">
            <div className="zv-orca-dots"><span /><span /><span /></div>
            <div className="zv-orca-url">zhishuverse.cn/app/#{scene.id}</div>
            <div className="zv-orca-pill">{copy(['Web & Windows 双端一致', 'Web & Windows Synced'])}</div>
          </div>

          <div className="zv-orca-body" key={scene.id}>
            <aside className="zv-orca-sidebar" aria-hidden="true">
              <div className="zv-orca-side-brand"><BrandMark size={20} /><span>ZSVerse</span></div>
              {demoScenes.map((item, i) => {
                const Icon = item.icon
                return (
                  <div key={item.id} className={`zv-orca-nav-item${i === index ? ' active' : ''}`}>
                    <Icon size={14} />
                    <span>{copy(item.label)}</span>
                  </div>
                )
              })}
            </aside>

            <div className="zv-orca-stage">
              <div className="zv-orca-stage-head">
                <h4>{copy(scene.title)}</h4>
                <div className="zv-orca-query-pill">
                  <span className="zv-orca-pulse-dot" />
                  <span>{copy(scene.query)}</span>
                </div>
              </div>

              <div className="zv-orca-stage-grid">
                <div className="zv-orca-steps">
                  {scene.steps.map((step, i) => (
                    <div key={i} className="zv-orca-step" style={{ animationDelay: `${i * 180}ms` }}>
                      <span className="zv-orca-step-num">0{i + 1}</span>
                      <p>{copy(step)}</p>
                    </div>
                  ))}
                  <div className="zv-orca-kpis">
                    {scene.kpis.map((kpi, i) => (
                      <div key={i} className="zv-orca-kpi">
                        <span>{copy(kpi.label)}</span>
                        <strong>{kpi.value}</strong>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="zv-orca-visual">
                  {scene.id === 'assistant' || scene.id === 'studio' ? (
                    <div className="zv-orca-mini-deck">
                      <img src={featured[0]?.src} loading="lazy" crossOrigin="anonymous" alt="" className="c1" />
                      <img src={featured[1]?.src} loading="lazy" crossOrigin="anonymous" alt="" className="c2" />
                      <img src={featured[2]?.src} loading="lazy" crossOrigin="anonymous" alt="" className="c3" />
                      <span className="zv-orca-deck-caption">{copy(['扑克牌扇形选图 · 点击居中预览', 'Poker Deck · Click to Inspect'])}</span>
                    </div>
                  ) : (
                    <div className="zv-orca-preview-cards">
                      <img src={featured[3]?.src} loading="lazy" crossOrigin="anonymous" alt="" />
                      <img src={featured[4]?.src} loading="lazy" crossOrigin="anonymous" alt="" />
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </figure>
      </div>
    </section>
  )
}
