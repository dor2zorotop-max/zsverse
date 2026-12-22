import { ActionButton } from '../../components/GlassControls'
import {label as uiLabel} from '../../web/siteLocale'
import { confirmedWithinWindow } from './timeWindow'
import { useTranslation } from 'react-i18next'
import { Check, ExternalLink, LoaderCircle, Search, Sparkles } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { advanceProgress, initialProgress, type ResearchProgressEvent, type WorkflowStage } from './progress'
import { PageHeader } from '../../components/PageHeader'
import { Modal } from '../../components/Modal'
import { UserFacingError } from '../../components/UserFacingError'
import { useToast } from '../../components/ToastContext'
import { api, asAppError } from '../../services/ipc'
import type { ContentTemplateInput, TargetPlatform, ResearchTimeWindow } from '../../types'
import { QIANFAN_OBSERVED_CAPABILITIES } from './qianfan'

type DiscoveryWindow = '1d' | '3d' | '7d' | '15d' | '30d'
type DiscoveryCategory = 'all' | 'rising' | 'hot' | 'ai' | 'business' | 'lifestyle' | 'travel' | 'beauty' | 'custom'
type ProviderId = 'auto' | 'xiaohongshu-qianfan' | 'xiaohongshu-public' | 'xianyu-public' | 'generic-discovery'

interface DiscoveryPost {
  id: string
  title: string
  publishedAt: string | null
  retrievedAt: string
  platform: TargetPlatform
  summary: string
  source: string
  url: string | null
  metrics: { views: number | null; likes: number | null; comments: number | null; saves: number | null }
  topic: string
  trend: '未知'
}

interface DiscoveryDraft {
  title: string
  hook: string
  body: string
  tags: string
  keywords: string
  imageSuggestion: string
}

const stages: Array<{ id: WorkflowStage; label: string }> = [
  { id: 'understanding', label: '理解主题' },
  { id: 'query', label: '生成 Query' },
  { id: 'searching', label: '搜索' },
  { id: 'discovering', label: '发现帖子' },
  { id: 'deduping', label: '去重' },
  { id: 'analysing', label: '整理摘要' },
  { id: 'done', label: '完成' },
]

const windows: Array<{ value: DiscoveryWindow; label: string }> = [
  { value: '1d', label: '今日' }, { value: '3d', label: '3天' }, { value: '7d', label: '7天' }, { value: '15d', label: '15天' }, { value: '30d', label: '30天' },
]

const categories: Array<{ value: DiscoveryCategory; label: string }> = [
  { value: 'all', label: '全部' }, { value: 'rising', label: '上升最快' }, { value: 'hot', label: '热门赛道' }, { value: 'ai', label: 'AI/科技' }, { value: 'business', label: '商业服务' }, { value: 'lifestyle', label: '生活方式' }, { value: 'travel', label: '旅行' }, { value: 'beauty', label: '美妆' }, { value: 'custom', label: '自定义' },
]

const providers: Array<{ id: ProviderId; label: string; state: 'ready' | 'readonly_verified' }> = [
  { id: 'auto', label: '自动', state: 'ready' },
  { id: 'xiaohongshu-qianfan', label: '小红书千帆', state: 'readonly_verified' },
  { id: 'xiaohongshu-public', label: '小红书', state: 'readonly_verified' },
  { id: 'xianyu-public', label: '闲鱼', state: 'readonly_verified' },
  { id: 'generic-discovery', label: '全网', state: 'ready' },
]

const capabilityStatusLabel: Record<string, string> = {
  VERIFIED_BROWSER_READONLY: '页面只读已验证',
  FEATURE_UNAVAILABLE: '当前页面未提供',
  CONTRACT_UNKNOWN: '契约未确认',
}

const categoryTopics: Record<DiscoveryCategory, string> = {
  all: '行业趋势', rising: '快速上升的新需求', hot: '热门赛道机会', ai: 'AI 与科技工具', business: '商业服务获客', lifestyle: '生活方式内容', travel: '旅行体验与攻略', beauty: '美妆消费决策', custom: '自定义主题',
}

export function DiscoveryWorkspace({ onToday, onConfigure }: { onToday: () => void; onConfigure?: () => void }) {
  const { notify } = useToast()
  const { t } = useTranslation()
  const [topic, setTopic] = useState('')
  const [platform, setPlatform] = useState<TargetPlatform>('xiaohongshu')
  const [provider, setProvider] = useState<ProviderId>('auto')
  const [timeWindow, setTimeWindow] = useState<DiscoveryWindow>('7d')
  const [category, setCategory] = useState<DiscoveryCategory>('all')
  const [customCategory, setCustomCategory] = useState('')
  const [progress, setProgress] = useState(initialProgress)
  const [sourceNotice, setSourceNotice] = useState('')
  const subscription = useRef<UnlistenFn | null>(null)
  const activeWorkflow = useRef('')
  useEffect(() => () => { activeWorkflow.current = ''; subscription.current?.() }, [])
  const [posts, setPosts] = useState<DiscoveryPost[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [draft, setDraft] = useState<DiscoveryDraft | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [detail, setDetail] = useState<DiscoveryPost | null>(null)
  const [cost, setCost] = useState<{ provider: string; model: string; queryCount: number; fallback: boolean; execute: () => Promise<void> } | null>(null)
  const [trace, setTrace] = useState<{ sessionId: string | null; resultIds: string[] }>({ sessionId: null, resultIds: [] })

  const effectiveCategory = category === 'custom' && customCategory.trim() ? customCategory.trim() : category
  const selectedPosts = useMemo(() => posts.filter(post => selected.includes(post.id)), [posts, selected])
  const selectedProvider = providers.find(item => item.id === provider)!

  const search = async (useWebFallback = false) => {
    if (!topic.trim() || busy) return
    subscription.current?.(); subscription.current = null
    const workflowId = crypto.randomUUID()
    activeWorkflow.current = workflowId
    let sessionId: string | undefined
    setProgress(initialProgress()); setBusy(true); setError(null); setSourceNotice('')
    setSelected([]); setDraft(null); setPosts([]); setTrace({ sessionId: null, resultIds: [] })
    const cleanup = () => { subscription.current?.(); subscription.current = null; setBusy(false) }
    const fail = (reason: unknown) => {
      if (activeWorkflow.current !== workflowId) return
      setError(reason); setProgress(current => advanceProgress(current, 'failed')); cleanup()
    }
    try {
      const unlisten = await listen<ResearchProgressEvent>('research-progress', event => {
        if (activeWorkflow.current !== workflowId) return
        if (event.payload.workflowId !== workflowId && (!sessionId || event.payload.sessionId !== sessionId)) return
        setProgress(current => advanceProgress(current, event.payload.stage))
      })
      if (activeWorkflow.current !== workflowId) { unlisten(); return }
      subscription.current = unlisten
      const researchWindow: ResearchTimeWindow = timeWindow === '1d' ? 'last_24_hours' : timeWindow === '3d' ? 'last_3_days' : timeWindow === '15d' ? 'last_15_days' : timeWindow === '30d' ? 'last_30_days' : 'last_7_days'
      let fallback = useWebFallback
      if (!useWebFallback && provider !== 'generic-discovery') {
        const output = await api.readDiscoverySource({ source: provider, topic: topic.trim(), platform, timeWindow: researchWindow, category: category === 'custom' ? customCategory : category }, workflowId)
        setSourceNotice(output.notices.map(key => t(key, { count: output.excludedUnknownTime })).join(' '))
        if (!output.researchFallback) {
          setPosts(output.posts.map((row, index) => ({ ...row, id: `${workflowId}:${index}`, topic: topic.trim(), trend: '未知' })))
          cleanup(); return
        }
        fallback = true
        setProgress(initialProgress())
      }
      const request = { topic: topic.trim(), region: '', targetPlatform: platform, timeWindow: researchWindow, language: 'zh-CN', maxQueries: 5, userIntent: category === 'all' ? null : category === 'custom' ? customCategory : categoryTopics[category] }
      const session = await api.createResearchSession({ providerChannelId: null, request }, workflowId)
      sessionId = session.id
      const preview = await api.previewResearchExecution(session.id)
      const execute = async () => {
        setCost(null)
        try {
          const output = await api.executeResearch({ sessionId: session.id, confirmedCost: true, confirmedUnverified: true })
          if (activeWorkflow.current !== workflowId) return
          const confirmed = output.results.filter(result => confirmedWithinWindow(result.publishedAt, researchWindow))
          const excluded = output.results.length - confirmed.length
          setSourceNotice([t('discoverySearch.localTimeFilter'), excluded ? t('discoverySearch.timeExcluded', { count: excluded }) : '', category === 'rising' ? t('discoverySearch.noGrowthMetrics') : ''].filter(Boolean).join(' '))
          setTrace({ sessionId: output.session.id, resultIds: confirmed.map(result => result.id) })
          setPosts(confirmed.map(result => ({ id: result.id, title: result.title, publishedAt: result.publishedAt, retrievedAt: result.retrievedAt, platform, summary: result.snippet ?? '来源未提供摘要。', source: result.sourceDomain, url: result.canonicalUrl || null, metrics: { views: null, likes: null, comments: null, saves: null }, topic: topic.trim(), trend: '未知' })))
          cleanup()
        } catch (reason) { fail(reason) }
      }
      if (preview.mayIncurCost) setCost({ provider: preview.provider, model: preview.model, queryCount: preview.queryCount, fallback, execute })
      else await execute()
    } catch (reason) { fail(reason) }
  }

  const cancelCost = () => {
    setCost(null); setBusy(false); subscription.current?.(); subscription.current = null
    setProgress(current => advanceProgress(current, 'cancelled'))
  }

  const toggle = (id: string) => setSelected(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id])

  const extract = () => {
    if (!selectedPosts.length) return
    const first = selectedPosts[0]
    if (!first) return
    setDraft({
      title: `${first.topic}｜实用内容提案`,
      hook: `先回答一个真实问题：${first.topic}能解决什么问题？`,
      body: selectedPosts.map((post, index) => `${index + 1}. ${post.title}\n${post.summary}`).join('\n\n'),
      tags: ['#' + first.topic.replace(/\s+/g, ''), '#获客', '#运营方法'].join(' '),
      keywords: [first.topic, platform === 'xiaohongshu' ? '小红书' : '闲鱼'].join('、'),
      imageSuggestion: '封面突出一个问题和一个可量化结果；正文配 3 张步骤图。',
    })
  }

  const saveCandidate = async () => {
    if (!draft) return
    try {
      await api.addAcquisitionCandidate({ platform, topic: draft.title, contentGoal: null, researchSessionId: trace.sessionId, resultIds: trace.resultIds })
      notify('已保存到今日候选计划', 'success'); onToday()
    } catch (reason) { setError(reason); notify('保存候选计划失败', 'error') }
  }

  const saveTemplate = async () => {
    if (!draft) return
    const input: ContentTemplateInput = { id: null, title: draft.title || '未命名模板', platform: platform === 'xiaohongshu' ? 'xiaohongshu' : 'xianyu', body: `${draft.hook}\n\n${draft.body}\n\n标签：${draft.tags}\n关键词：${draft.keywords}\n图片建议：${draft.imageSuggestion}` }
    try { await api.saveContentTemplate(input); notify('已保存为内容模板', 'success') } catch (reason) { setError(reason); notify('保存模板失败', 'error') }
  }

  return <div className="page discovery-workspace">
    <PageHeader title={uiLabel("今日榜单采集")} subtitle="从一个问题开始，整理今天值得关注的内容机会。" actions={<ActionButton className="button button-secondary" type="button" onClick={onToday}>已加入候选 {selectedPosts.length} {uiLabel("条")}</ActionButton>} />
    <section className="discovery-prompt-card">
      <div className="discovery-prompt-label"><Sparkles size={18} /><span>{uiLabel("今天你想看什么？")}</span></div>
      <textarea value={topic} onChange={event => setTopic(event.target.value)} rows={2} placeholder="例如：杭州美妆店如何用小红书获得咨询" />
      <div className="discovery-controls"><label>{uiLabel("平台")}<select value={platform} onChange={event => setPlatform(event.target.value as TargetPlatform)}><option value="xiaohongshu">{uiLabel("小红书")}</option><option value="xianyu">{uiLabel("闲鱼")}</option></select></label><label>{uiLabel("数据源")}<select value={provider} onChange={event => setProvider(event.target.value as ProviderId)}>{providers.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label><label>{uiLabel("时间")}<select value={timeWindow} onChange={event => setTimeWindow(event.target.value as DiscoveryWindow)}>{windows.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label><label>{uiLabel("分类")}<select value={category} onChange={event => setCategory(event.target.value as DiscoveryCategory)}>{categories.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label><ActionButton className="button button-primary discovery-search" type="button" disabled={busy || !topic.trim()} onClick={() => void search()}>{busy ? <LoaderCircle className="spin" size={16} /> : <Search size={16} />}开始搜索</ActionButton></div>
      {category === 'custom' ? <input className="discovery-custom-input" value={customCategory} onChange={event => setCustomCategory(event.target.value)} placeholder="输入自定义分类" /> : null}
      {selectedProvider.id === 'xiaohongshu-qianfan' ? <div className="discovery-capability-summary"><div><strong>{uiLabel("小红书千帆")}</strong><span>启动独立浏览器搜索；具体能力与登录状态以本次执行为准</span></div><ul>{QIANFAN_OBSERVED_CAPABILITIES.map(item => <li key={item.key}><span>{item.key}</span><em className={`capability-status capability-${item.status.toLowerCase()}`}>{capabilityStatusLabel[item.status]}</em></li>)}</ul></div> : null}
    </section>
    <section className="discovery-progress" aria-label="搜索进度">{stages.map((item, index) => <div data-state={progress[item.id]} className={progress[item.id] === 'completed' ? 'done' : progress[item.id] === 'running' ? 'active' : progress[item.id] === 'failed' ? 'failed' : ''} key={item.id}><span>{progress[item.id] === 'completed' ? <Check size={14} /> : progress[item.id] === 'failed' ? '×' : index + 1}</span><small>{item.label}</small></div>)}</section>
    {sourceNotice ? <p role="status">{sourceNotice}</p> : null}
    {provider !== 'auto' && provider !== 'generic-discovery' ? <p>{t('discoverySearch.browserHint')}<ActionButton className="text-button" disabled={busy || !topic.trim()} onClick={() => void search(true)}>改用联网检索（需确认费用）</ActionButton></p> : null}
    {error ? (typeof error === 'string' ? <p className="route-failure" role="alert">{error}</p> : <><UserFacingError error={error} />{['PROVIDER_NOT_CONFIGURED', 'API_KEY_NOT_CONFIGURED', 'RESEARCH_PROVIDER_NOT_CONFIGURED', 'AI_CHANNEL_NOT_CONFIGURED', 'AI_DEFAULT_CHANNEL_REQUIRED', 'RESEARCH_CAPABILITY_NOT_ENABLED'].includes(asAppError(error).code ?? '') ? <ActionButton className="button button-secondary" onClick={onConfigure}>{uiLabel("前往设置")}</ActionButton> : null}</>) : null}
    {asAppError(error).code === 'DISCOVERY_AUTH_REQUIRED' ? <ActionButton className="button button-secondary" onClick={() => void api.openPlatform(provider === 'xiaohongshu-qianfan' ? 'qianfan' : platform === 'xiaohongshu' ? 'xiaohongshu' : 'xianyu').catch(setError)}>重新登录</ActionButton> : null}
    <section className="discovery-results-panel"><div className="section-heading"><div><h2>{uiLabel("榜单与帖子")}</h2><p>{posts.length ? `${effectiveCategory === 'all' ? '全部分类' : categoryTopics[category] ?? effectiveCategory} · ${posts.length} 条结果` : '搜索后显示来源、时间和可验证信息。'}</p></div>{posts.length ? <span className="pill">已选 {selected.length}</span> : null}</div>{posts.length ? <><div className="trend-table" role="table"><div className="trend-table-row trend-table-header"><span>序号</span><span>{uiLabel("主题 / 标题")}</span><span>趋势</span><span>{uiLabel("来源")}</span><span>{uiLabel("可用热度")}</span></div>{posts.map((post, index) => <article className="trend-table-row" key={post.id}><label className="checkbox-line"><input type="checkbox" checked={selected.includes(post.id)} onChange={() => toggle(post.id)} />{index + 1}</label><div><strong>{post.title}</strong><p>{post.summary}</p><small>{post.publishedAt ? new Date(post.publishedAt).toLocaleString() : '时间未提供'}</small><ActionButton className="text-button" type="button" onClick={() => setDetail(post)}>{uiLabel("查看详情")}</ActionButton></div><span className={`trend-badge trend-${post.trend}`}>{post.trend}</span><span>{post.source}{post.url ? <a href={post.url}><ExternalLink size={13} /></a> : <small>{uiLabel("暂无公开链接")}</small>}</span><span className="metric-unknown">{Object.entries(post.metrics).filter(([, value]) => value !== null).map(([key, value]) => <small key={key}>{t(`discoverySearch.${key}`)}：{value} </small>)}{Object.values(post.metrics).every(value => value === null) ? uiLabel("暂无数据") : null}</span></article>)}</div><div className="discovery-actions"><ActionButton className="button button-secondary" type="button" disabled={!selected.length} onClick={extract}>{uiLabel("提取并整理发帖文案模板")}</ActionButton><ActionButton className="button button-secondary" type="button" onClick={() => setSelected(posts.map(post => post.id))}>{uiLabel("全选")}</ActionButton><ActionButton className="text-button" type="button" onClick={() => setSelected([])}>{uiLabel("清空选择")}</ActionButton></div></> : <div className="discovery-empty"><Search size={30} /><h3>{uiLabel("还没有搜索结果")}</h3><p>{uiLabel("输入一个具体问题，选择数据源后开始。外部来源失败会明确显示。")}</p></div>}</section>
    {draft ? <Modal title="可编辑的发帖文案" onClose={() => setDraft(null)} footer={<><ActionButton className="button button-secondary" type="button" onClick={saveTemplate}>{uiLabel("保存为素材模板")}</ActionButton><ActionButton className="button button-primary" type="button" onClick={() => void saveCandidate()}>{uiLabel("保存到今日候选计划")}</ActionButton></>}><div className="discovery-draft-form"><label>{uiLabel("标题")}<input value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label><label>Hook<textarea rows={2} value={draft.hook} onChange={event => setDraft({ ...draft, hook: event.target.value })} /></label><label>{uiLabel("正文")}<textarea rows={8} value={draft.body} onChange={event => setDraft({ ...draft, body: event.target.value })} /></label><div className="form-grid"><label>{uiLabel("标签")}<input value={draft.tags} onChange={event => setDraft({ ...draft, tags: event.target.value })} /></label><label>{uiLabel("关键词")}<input value={draft.keywords} onChange={event => setDraft({ ...draft, keywords: event.target.value })} /></label></div><label>{uiLabel("图片建议")}<textarea rows={3} value={draft.imageSuggestion} onChange={event => setDraft({ ...draft, imageSuggestion: event.target.value })} /></label></div></Modal> : null}
    {detail ? <Modal title="词条详情" onClose={() => setDetail(null)} footer={<ActionButton className="button button-secondary" type="button" onClick={() => setDetail(null)}>{uiLabel("关闭")}</ActionButton>}><h3>{detail.title}</h3><p>{detail.summary}</p><p>{uiLabel("平台：")}{detail.platform === 'xiaohongshu' ? uiLabel("小红书") : uiLabel("闲鱼")}</p><p>{uiLabel("来源：")}{detail.source}</p><p>{uiLabel("采集时间：")}{new Date(detail.retrievedAt).toLocaleString()}</p><p>{uiLabel("发布时间：")}{detail.publishedAt ? new Date(detail.publishedAt).toLocaleString() : '时间未提供'}</p>{detail.url ? <a href={detail.url} target="_blank" rel="noreferrer">{uiLabel("打开来源")}</a> : <p>{uiLabel("当前结果没有可验证 URL。")}</p>}<h4>{uiLabel("相关帖子")}</h4>{posts.filter(post => post.topic === detail.topic && post.id !== detail.id).length ? <ul>{posts.filter(post => post.topic === detail.topic && post.id !== detail.id).map(post => <li key={post.id}>{post.title} · {post.source}</li>)}</ul> : <p>{uiLabel("来源未提供可关联的相关帖子。")}</p>}</Modal> : null}
    {cost ? <Modal title="确认研究费用" onClose={cancelCost} footer={<><ActionButton className="button button-secondary" type="button" onClick={cancelCost}>{uiLabel("取消")}</ActionButton><ActionButton className="button button-primary" type="button" onClick={() => void cost.execute()}>{uiLabel("确认执行")}</ActionButton></>}>{cost.fallback ? <p>{t('discoverySearch.fallback')}</p> : null}<p>通道：{cost.provider}</p><p>模型：{cost.model}</p><p>查询数：{cost.queryCount}</p><p>此操作可能产生 API 费用，执行前需要明确确认。</p></Modal> : null}
  </div>
}
