import { Button } from '../../components/GlassControls'
import { PlatformIcon } from '../../components/PlatformIcon'
import { label as uiLabel, useSiteLanguage } from '../../web/siteLocale'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Empty, Tag } from 'antd'
import Analysis from './Analysis'
import {
  platformRequest,
  openSource,
  platformLabel,
  metric,
  date,
  defaultCriteria,
  type Post,
  type Criteria,
  type Page,
  type Job,
  type Comment,
  type Platform,
} from './api'
import { useAction, Pager, localDate } from './shared'

function localTodayYmd() {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function localNowDateTime() {
  const now = new Date()
  const hh = String(now.getHours()).padStart(2, '0')
  const mm = String(now.getMinutes()).padStart(2, '0')
  return `${localTodayYmd()}T${hh}:${mm}`
}

function isFutureDate(ymd: string) {
  return Boolean(ymd && ymd > localTodayYmd())
}

function isFutureDateTime(dt: string) {
  if (!dt) return false
  const parsed = Date.parse(dt)
  return Number.isFinite(parsed) && parsed > Date.now()
}

export default function ResearchCenter() {
  const { copy } = useSiteLanguage()
  const a = useAction()
  const [criteria, setCriteria] = useState<Criteria>(defaultCriteria)
  const [page, setPage] = useState(0)
  const [data, setData] = useState<Page<Post>>({ entries: [], total: 0 })
  const [jobs, setJobs] = useState<Job[]>([])
  const [selected, setSelected] = useState<Post | null>(null)
  const [revision, setRevision] = useState(0)
  const key = useRef(crypto.randomUUID())
  const [keywords, setKeywords] = useState('')
  const [range, setRange] = useState({ from: '', to: '' })
  const [shortcut, setShortcut] = useState(false)
  const [post, setPost] = useState({
    platform: 'xiaohongshu' as Platform,
    title: '',
    summary: '',
    url: '',
    keyword: '',
    publishedAt: '',
    likes: '',
    favorites: '',
    comments: '',
  })

  const maxDate = localTodayYmd()
  const maxDateTime = localNowDateTime()

  const load = useCallback(async (c = criteria, p = page) => {
    const [r, j] = await Promise.all([
      platformRequest<Page<Post>>({ action: 'posts', criteria: c, offset: p * 20 }),
      platformRequest<{ entries: Job[] }>({ action: 'jobs' }),
    ])
    if (!r || !Array.isArray(r.entries) || !j || !Array.isArray(j.entries)) {
      throw new Error(uiLabel('检索服务响应无效'))
    }
    setData(r)
    setJobs(j.entries)
    return { r, j: j.entries }
  }, [criteria, page])

  useEffect(() => {
    void a.run(async () => { await load() })
  }, [page, revision]) // eslint-disable-line react-hooks/exhaustive-deps

  // Decoupled background poll for queued search jobs: NEVER clears user notice and NEVER blocks clicks.
  useEffect(() => {
    if (!jobs.some(j => j.state === 'queued')) return
    let active = true
    const timer = window.setTimeout(() => {
      void Promise.all([
        platformRequest<Page<Post>>({ action: 'posts', criteria, offset: page * 20 }),
        platformRequest<{ entries: Job[] }>({ action: 'jobs' }),
      ]).then(([r, j]) => {
        if (!active) return
        if (r && Array.isArray(r.entries)) setData(r)
        if (j && Array.isArray(j.entries)) setJobs(j.entries)
      }).catch(() => { /* Silent poll retry */ })
    }, 1500)
    return () => { active = false; window.clearTimeout(timer) }
  }, [jobs, criteria, page])

  function filter<K extends keyof Criteria>(k: K, v: Criteria[K]) {
    setCriteria(c => ({ ...c, [k]: v }))
    key.current = crypto.randomUUID()
  }

  async function search() {
    if (!shortcut) {
      if (isFutureDate(range.from) || isFutureDate(range.to)) {
        throw new Error(copy(['开始或结束日期不能超过今天。', 'Start or end date cannot be in the future.']))
      }
      if (range.from && range.to && range.from > range.to) {
        throw new Error(copy(['开始日期不能晚于结束日期。', 'Start date cannot be after end date.']))
      }
    }
    const c: Criteria = {
      ...criteria,
      keywords: keywords.split(/[\n,，]/).map(s => s.trim()).filter(Boolean),
      from: shortcut ? criteria.from : localDate(range.from),
      to: shortcut ? criteria.to : localDate(range.to, true),
    }
    const createdJob = await platformRequest<Job | null>({ action: 'search', key: key.current, criteria: c })
    setCriteria(c)
    setPage(0)
    const { r } = await load(c, 0)
    key.current = crypto.randomUUID()
    if (createdJob?.error_code === 'source_unconfigured' || createdJob?.source === 'local') {
      a.setNotice(
        copy([
          `当前未配置外部实时采集源，已在已录入帖子库完成筛选（共 ${r.total} 条）。`,
          `External source is not configured; filtered ${r.total} saved post(s).`,
        ]),
      )
    } else if (r.total === 0) {
      a.setNotice(
        copy([
          '检索完成，当前已录入库中暂无匹配帖子；可展开下方「录入帖子」或调整筛选条件。',
          'Search complete: 0 matching saved posts. Import posts below or adjust filters.',
        ]),
      )
    } else {
      a.setNotice(copy([`检索完成，共匹配 ${r.total} 条已录入帖子。`, `Search complete: ${r.total} post(s) matched.`]))
    }
  }

  if (selected) return <PostDetail post={selected} back={() => { setSelected(null); setRevision(v => v + 1) }} />

  return (
    <div className="platform-page research-surface" data-platform={criteria.platform ?? 'all'}>
      {a.feedback}
      <section>
        <h2>{uiLabel('检索条件')}</h2>
        <div className="platform-grid platform-search-grid">
          <label>
            {uiLabel('关键词')}
            <textarea
              aria-label={uiLabel('检索关键词')}
              rows={2}
              value={keywords}
              onChange={e => { setKeywords(e.target.value); key.current = crypto.randomUUID() }}
            />
          </label>
          <label>
            {uiLabel('平台')}
            <select
              value={criteria.platform ?? ''}
              onChange={e => filter('platform', (e.target.value || null) as Platform | null)}
            >
              <option value="">{uiLabel('全部平台')}</option>
              <option value="xiaohongshu">{uiLabel('小红书')}</option>
              <option value="xianyu">{uiLabel('闲鱼')}</option>
              <option value="douyin">{uiLabel('抖音')}</option>
            </select>
          </label>
          <label>
            {uiLabel('开始日期')}
            <input
              type="date"
              max={maxDate}
              value={range.from}
              onChange={e => {
                const val = e.target.value
                if (val && val > maxDate) return
                setShortcut(false)
                setRange({ ...range, from: val })
                key.current = crypto.randomUUID()
              }}
            />
          </label>
          <label>
            {uiLabel('结束日期')}
            <input
              type="date"
              max={maxDate}
              value={range.to}
              onChange={e => {
                const val = e.target.value
                if (val && val > maxDate) return
                setShortcut(false)
                setRange({ ...range, to: val })
                key.current = crypto.randomUUID()
              }}
            />
          </label>
          <label>
            {uiLabel('排序')}
            <select
              aria-label={uiLabel('帖子排序')}
              value={criteria.sort}
              onChange={e => filter('sort', e.target.value)}
            >
              {Object.entries({
                comments: uiLabel('评论优先'),
                favorites: uiLabel('收藏优先'),
                likes: uiLabel('点赞优先'),
                heat: uiLabel('综合热度'),
                newest: uiLabel('发布时间从近到远'),
                oldest: uiLabel('发布时间从远到近'),
              }).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
        </div>

        <div className="platform-actions">
          <div className="platform-shortcuts" aria-label={uiLabel('快捷时间范围')}>
            {[1, 3, 7, 30, 90].map(n => (
              <Button
                key={n}
                onClick={() => {
                  const to = new Date()
                  const from = new Date(to.getTime() - n * 86400000)
                  const c = {
                    ...criteria,
                    from: from.toISOString(),
                    to: to.toISOString(),
                    keywords: keywords.split(/[,，\n]/).filter(Boolean),
                  }
                  setShortcut(true)
                  setRange({ from: from.toISOString().slice(0, 10), to: localTodayYmd() })
                  setCriteria(c)
                  key.current = crypto.randomUUID()
                  void a.run(async () => { await load(c, 0) })
                  setPage(0)
                }}
              >
                {n === 1 ? uiLabel('最近24小时') : uiLabel('最近{n}天').replace('{n}', String(n))}
              </Button>
            ))}
          </div>
          <Button loading={a.busy} disabled={a.busy} type="primary" onClick={() => void a.run(search)}>
            {uiLabel('检索已录入帖子')}
          </Button>
          <Button icon={<PlatformIcon platform="xiaohongshu" size={16} decorative />} onClick={() => void a.run(() => openSource('https://www.xiaohongshu.com/explore'))}>{uiLabel('打开小红书')}</Button>
          <Button icon={<PlatformIcon platform="xianyu" size={16} decorative />} onClick={() => void a.run(() => openSource('https://www.goofish.com/'))}>{uiLabel('打开闲鱼')}</Button>
          <Button icon={<PlatformIcon platform="douyin" size={16} decorative />} onClick={() => void a.run(() => openSource('https://www.douyin.com/'))}>{copy(['打开抖音', 'Open Douyin'])}</Button>
        </div>

        <details>
          <summary>{uiLabel('排序权重')}</summary>
          <p>{uiLabel('同一筛选范围内分别按平台最大值归一化，缺失指标为 UNKNOWN，并重新分配可用权重。热度不代表跨平台的绝对市场规模。')}</p>
          <div className="platform-grid">
            {['评论权重', '收藏权重', '点赞权重'].map((label, i) => (
              <label key={label}>
                {label}
                <input
                  type="number"
                  min={0}
                  max={1}
                  step="0.1"
                  value={criteria.weights[i]}
                  onChange={e => filter('weights', criteria.weights.map((v, j) => j === i ? Number(e.target.value) : v))}
                />
              </label>
            ))}
          </div>
        </details>
      </section>

      <section>
        <details>
          <summary>{uiLabel('录入帖子')}</summary>
          <p>{uiLabel('只录入你人工选定的公开内容。未知互动量和发布时间留空。')}</p>
          <div className="platform-grid">
            <label>
              {uiLabel('录入平台')}
              <select value={post.platform} onChange={e => setPost({ ...post, platform: e.target.value as Platform })}>
                <option value="xiaohongshu">{uiLabel('小红书')}</option>
                <option value="xianyu">{uiLabel('闲鱼')}</option>
                <option value="douyin">{uiLabel('抖音')}</option>
              </select>
            </label>
            {(['title', 'url', 'keyword', 'summary', 'publishedAt', 'likes', 'favorites', 'comments'] as const).map((k, i) => (
              <label key={k}>
                {['帖子标题', '原帖链接', '来源关键词', '帖子摘要', '发布时间', '点赞数量', '收藏数量', '评论数量'][i]}
                <input
                  aria-label={['帖子标题', '原帖链接', '来源关键词', '帖子摘要', '发布时间', '点赞数量', '收藏数量', '评论数量'][i]}
                  type={k === 'publishedAt' ? 'datetime-local' : ['likes', 'favorites', 'comments'].includes(k) ? 'number' : 'text'}
                  min={k === 'publishedAt' ? undefined : 0}
                  max={k === 'publishedAt' ? maxDateTime : undefined}
                  value={post[k]}
                  onChange={e => {
                    if (k === 'publishedAt' && isFutureDateTime(e.target.value)) return
                    setPost({ ...post, [k]: e.target.value })
                  }}
                />
              </label>
            ))}
          </div>
          <Button
            disabled={a.busy || !post.title || !post.url}
            onClick={() => void a.run(async () => {
              if (isFutureDateTime(post.publishedAt)) {
                throw new Error(copy(['发布时间不能晚于当前时间。', 'Publish time cannot be in the future.']))
              }
              await platformRequest({
                action: 'import_post',
                post: {
                  ...post,
                  sourceType: 'manual',
                  publishedAt: localDate(post.publishedAt),
                  likes: post.likes === '' ? null : Number(post.likes),
                  favorites: post.favorites === '' ? null : Number(post.favorites),
                  comments: post.comments === '' ? null : Number(post.comments),
                },
              })
              await load()
              a.setNotice(uiLabel('人工帖子已保存；相同平台与链接会更新原记录。'))
            })}
          >
            {uiLabel('保存人工帖子')}
          </Button>
        </details>
      </section>

      <section>
        <h2>{uiLabel('帖子热度排行榜')} <Tag>{data.total} {uiLabel('条')}</Tag></h2>
        {a.busy && <p role="status">{uiLabel('正在加载…')}</p>}
        {!data.entries.length && !a.busy && <Empty description={uiLabel('暂无符合条件的人工选取帖子')} />}
        <div className="platform-table">
          <table>
            <thead>
              <tr>
                {(['帖子 / 来源', '发布时间', '评论', '收藏', '点赞', '综合热度', '操作'] as const).map(s => (
                  <th key={s} className={['评论', '收藏', '点赞', '综合热度'].includes(s) ? 'platform-metric' : undefined}>
                    {uiLabel(s)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.entries.map(p => (
                <tr key={p.id}>
                  <td>
                    <strong>{p.title}</strong>
                    <p>{p.summary}</p>
                    <Tag className="zv-platform-tag">
                      <PlatformIcon platform={p.platform} size={16} decorative />
                      <span>{platformLabel(p.platform)}</span>
                    </Tag>
                    <Tag>人工录入 · {p.authorization}</Tag>
                    <small>采集 {date(p.acquiredAt)} · {p.keyword}</small>
                  </td>
                  <td>{date(p.publishedAt)}</td>
                  <td className="platform-metric">{metric(p.comments)}</td>
                  <td className="platform-metric">{metric(p.favorites)}</td>
                  <td className="platform-metric">{metric(p.likes)}</td>
                  <td className="platform-metric">{metric(p.heat)}<small>完整度 {p.completeness}/3</small></td>
                  <td>
                    <Button onClick={() => setSelected(p)}>{uiLabel('查看评论与需求')}</Button>
                    <Button onClick={() => void a.run(() => openSource(p.url))}>{uiLabel('打开原帖')}</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager page={page} total={data.total} onChange={setPage} />
      </section>

      {jobs.length > 0 && (
        <section>
          <details>
            <summary>{uiLabel('检索记录')}</summary>
            {jobs.map(j => (
              <div className="platform-actions" key={j.id}>
                <small>{j.id} · {date(j.created_at)}</small>
                <Tag>
                  {j.state === 'completed'
                    ? `完成 · ${j.result_ids.length} 条${j.source === 'local' ? '（仅本地已录入）' : ''}`
                    : j.state === 'cancelled'
                      ? uiLabel('已取消')
                      : j.state === 'failed'
                        ? copy(['检索失败', 'Failed'])
                        : '处理中'}
                </Tag>
                {j.error_code === 'source_unconfigured' && <small>{copy(['未配置实时源，仅查已有数据', 'Local records only'])}</small>}
                {j.state === 'queued' && (
                  <Button onClick={() => void a.run(async () => { await platformRequest({ action: 'cancel_search', id: j.id }); await load() })}>
                    {uiLabel('取消整理')}
                  </Button>
                )}
                <Button onClick={() => void a.run(async () => { setCriteria(j.criteria); setKeywords(j.criteria.keywords.join('，')); setPage(0); await load(j.criteria, 0) })}>
                  {uiLabel('复用条件')}
                </Button>
              </div>
            ))}
          </details>
        </section>
      )}
    </div>
  )
}

function PostDetail({ post, back }: { post: Post; back: () => void }) {
  const { copy } = useSiteLanguage()
  const a = useAction()
  const [comments, setComments] = useState<Comment[]>([])
  const [oldest, setOldest] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [category, setCategory] = useState('')
  const [page, setPage] = useState(0)
  const [selected, setSelected] = useState<Comment | null>(null)
  const [form, setForm] = useState({ nickname: '', content: '', date: '', basis: '', days: 7 })
  const maxDateTime = localNowDateTime()

  async function load() {
    const r = await platformRequest<{ entries: Comment[] }>({ action: 'comments', post_id: post.id, oldest, keyword })
    setComments(r.entries)
    setPage(0)
  }
  useEffect(() => { void a.run(load) }, [post.id, oldest]) // eslint-disable-line react-hooks/exhaustive-deps
  const filtered = comments.filter(c => !category || c.demandCategory === category)
  return (
    <div className="platform-page">
      {a.feedback}
      <Button onClick={back}>{uiLabel('返回检索')}</Button>
      <section>
        <Tag className="zv-platform-tag">
          <PlatformIcon platform={post.platform} size={16} decorative />
          <span>{platformLabel(post.platform)} · 人工录入</span>
        </Tag>
        <h2>{post.title}</h2>
        <p>{post.summary}</p>
        <Button onClick={() => void a.run(() => openSource(post.url))}>{uiLabel('打开原帖')}</Button>
        <Analysis target={post.id} kinds={['topics', 'keywords', 'advice']} />
      </section>
      <section>
        <h2>{uiLabel('评论与需求')}</h2>
        <p>本帖可用评论 {comments.length} 条。公开内容不等于营销许可；逐条选择，并记录合法处理依据。不会读取额外账号身份或联系方式。</p>
        <div className="platform-grid">
          <label>{uiLabel('评论关键词')}<input value={keyword} onChange={e => setKeyword(e.target.value)} /></label>
          <label>
            {uiLabel('时间排序')}
            <select value={oldest ? 'old' : 'new'} onChange={e => setOldest(e.target.value === 'old')}>
              <option value="new">{uiLabel('最新评论')}</option>
              <option value="old">{uiLabel('最早评论')}</option>
            </select>
          </label>
          <label>
            {uiLabel('需求类别')}
            <select value={category} onChange={e => { setCategory(e.target.value); setPage(0) }}>
              <option value="">{uiLabel('全部类别')}</option>
              {[...new Set(comments.map(c => c.demandCategory ?? '未分析'))].map(c => <option key={c}>{c}</option>)}
            </select>
          </label>
        </div>
        <Button onClick={() => void a.run(load)}>{uiLabel('筛选 / 刷新分析')}</Button>
        {!filtered.length && <Empty description={uiLabel('暂无可用评论')} />}
        {filtered.slice(page * 20, page * 20 + 20).map(c => (
          <article key={c.id}>
            <strong>{c.publicNickname}</strong>
            <p>{c.content}</p>
            <small>{uiLabel('评论')} {date(c.commentCreatedAt)} · 获取 {date(c.acquiredAt)} · 保留至 {date(c.retentionUntil)}</small>
            <Tag>{c.sourceType} · {c.authorization}</Tag>
            <Tag>{c.analysisSimulated ? '预览 · ' : ''}{c.demandCategory ?? '未分析'} · {metric(c.demandScore)}</Tag>
            <div className="platform-actions">
              <Button onClick={() => setSelected(c)}>{uiLabel('需求分析')}</Button>
              <Button disabled={!form.basis.trim()} onClick={() => void a.run(async () => { await platformRequest({ action: 'save_lead', comment_id: c.id, basis: form.basis }); a.setNotice(uiLabel('已保存至潜在客户管理；重复选择不会新增重复线索。')) })}>{uiLabel('选为潜客线索')}</Button>
              <Button danger onClick={() => void a.run(async () => { await platformRequest({ action: 'delete_comment', id: c.id }); if (selected?.id === c.id) setSelected(null); await load() })}>{uiLabel('删除评论及关联线索')}</Button>
            </div>
          </article>
        ))}
        <Pager page={page} total={filtered.length} onChange={setPage} />
        {selected && <Analysis key={selected.id} target={selected.id} />}
        <details>
          <summary>{uiLabel('逐条录入公开评论 / 设置处理依据')}</summary>
          <div className="platform-grid">
            <label>{uiLabel('公开昵称')}<input value={form.nickname} onChange={e => setForm({ ...form, nickname: e.target.value })} /></label>
            <label>{uiLabel('评论正文')}<textarea value={form.content} onChange={e => setForm({ ...form, content: e.target.value })} /></label>
            <label>
              {uiLabel('评论时间（未知留空）')}
              <input
                type="datetime-local"
                max={maxDateTime}
                value={form.date}
                onChange={e => {
                  if (isFutureDateTime(e.target.value)) return
                  setForm({ ...form, date: e.target.value })
                }}
              />
            </label>
            <label>{uiLabel('合法处理依据（保存线索也需要）')}<textarea aria-label={uiLabel('合法处理依据')} value={form.basis} onChange={e => setForm({ ...form, basis: e.target.value })} placeholder={uiLabel('记录必要性、告知及授权情况，不代表获得营销许可')} /></label>
            <label>{uiLabel('保留天数（1–30）')}<input type="number" min={1} max={30} value={form.days} onChange={e => setForm({ ...form, days: Number(e.target.value) })} /></label>
          </div>
          <Button
            disabled={a.busy || !form.basis.trim() || !form.nickname.trim() || !form.content.trim()}
            onClick={() => void a.run(async () => {
              if (isFutureDateTime(form.date)) {
                throw new Error(copy(['评论时间不能晚于当前时间。', 'Comment time cannot be in the future.']))
              }
              await platformRequest({
                action: 'add_comment',
                post_id: post.id,
                nickname: form.nickname,
                content: form.content,
                comment_created_at: localDate(form.date),
                basis: form.basis,
                retention_days: form.days,
              })
              setForm({ ...form, nickname: '', content: '' })
              await load()
            })}
          >
            {uiLabel('保存人工评论')}
          </Button>
        </details>
      </section>
    </div>
  )
}
