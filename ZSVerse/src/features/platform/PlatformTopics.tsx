import { Button } from '../../components/GlassControls'
import { useEffect, useState } from 'react'
import { Alert, Empty, Input, Tag } from 'antd'
import { ExternalLink, RefreshCw, Search, Sparkles } from 'lucide-react'
import { PlatformIcon } from '../../components/PlatformIcon'
import { useSiteLanguage } from '../../web/siteLocale'
import './platform-ops.css'
import { defaultCriteria, openSource, platformLabel, platformRequest, type Platform, type Post, type Page } from './api'

export default function PlatformTopics({ platform, onCreate }: { platform: Platform; onCreate: (topic: string) => void }) {
  const { copy } = useSiteLanguage()
  const [keyword, setKeyword] = useState('')
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<Post[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let active = true
    setLoading(true)
    setError(false)
    setRows([])
    void platformRequest<Page<Post>>({
      action: 'posts',
      criteria: { ...defaultCriteria, platform, keywords: query ? [query] : [] },
      offset: 0,
    })
      .then(page => {
        if (active) setRows(page.entries.filter(item => item.platform === platform))
      })
      .catch(() => {
        if (active) setError(true)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [platform, query, revision])

  const workspaceBadge = platform === 'xianyu'
    ? copy(['闲鱼独立工作区', 'Xianyu Workspace'])
    : platform === 'douyin'
      ? copy(['抖音独立工作区', 'Douyin Workspace'])
      : copy(['小红书独立工作区', 'Xiaohongshu Workspace'])

  const heading = platform === 'xianyu'
    ? copy(['商品选题库', 'Listing Topics'])
    : platform === 'douyin'
      ? copy(['短视频选题库', 'Short-Video Topics'])
      : copy(['笔记选题库', 'Note Topics'])

  const placeholder = platform === 'xianyu'
    ? copy(['输入商品关键词筛选或直接写闲鱼文案…', 'Filter listing topics or write directly…'])
    : platform === 'douyin'
      ? copy(['输入热点关键词筛选或直接写抖音脚本…', 'Filter video topics or draft directly…'])
      : copy(['输入笔记关键词筛选或直接写种草文案…', 'Filter note topics or write directly…'])

  const ctaLabel = platform === 'xianyu'
    ? copy(['写商品文案', 'Write a listing'])
    : platform === 'douyin'
      ? copy(['写抖音脚本', 'Write a script'])
      : copy(['写笔记文案', 'Write a note'])

  const tagColor = platform === 'xianyu' ? 'gold' : platform === 'douyin' ? 'geekblue' : 'magenta'

  return (
    <section className="platform-page zv-ops-topics" data-platform={platform}>
      <div className="zv-ops-head">
        <div>
          <span className={`zv-platform-pill ${platform}`}>
            <PlatformIcon platform={platform} size={16} decorative />
            <span>{workspaceBadge}</span>
          </span>
          <h2>{heading}</h2>
        </div>
        <div className="zv-ops-status-pill" role="status">
          <Tag color={error ? 'error' : loading ? 'processing' : 'success'}>
            {error
              ? copy(['选题读取异常（不影响独立 AI 写作）', 'Topic load failed (AI writing unaffected)'])
              : loading
                ? copy(['正在读取选题…', 'Loading topics…'])
                : copy([`选题读取正常 · ${rows.length} 条`, `Topics ready · ${rows.length}`])}
          </Tag>
        </div>
      </div>

      <form
        className="zv-ops-search-bar"
        onSubmit={event => { event.preventDefault(); setQuery(keyword.trim()) }}
      >
        <Input
          aria-label={copy(['关键词', 'Keyword'])}
          prefix={<Search size={15} style={{ color: 'var(--zv-ink-muted)' }} />}
          placeholder={placeholder}
          value={keyword}
          onChange={e => setKeyword(e.target.value)}
        />
        <Button htmlType="submit">{copy(['筛选', 'Filter'])}</Button>
        <Button icon={<RefreshCw size={14} />} onClick={() => setRevision(r => r + 1)}>{copy(['刷新', 'Refresh'])}</Button>
        <Button type="primary" icon={<Sparkles size={15} />} onClick={() => onCreate(keyword.trim())}>
          {ctaLabel}
        </Button>
      </form>

      {error ? (
        <Alert
          type="warning"
          showIcon
          title={copy(['当前平台选题库读取失败，可重试刷新或直接点击右上角开始独立 AI 写作。', 'Could not load platform topics. Retry or start AI writing directly.'])}
          action={<Button size="small" onClick={() => setRevision(r => r + 1)}>{copy(['重试读取', 'Retry'])}</Button>}
        />
      ) : rows.length === 0 && !loading ? (
        <div className="zv-ops-empty">
          <Empty
            description={copy([
              '暂无已录入的该平台选题。你可以在「市场研究」录入公开热帖，或直接点击上方按钮按主题创作。',
              'No saved topics for this platform yet. Import public posts in Market Research or draft directly above.',
            ])}
          />
        </div>
      ) : (
        <ul className="zv-ops-card-grid">
          {rows.map(post => (
            <li key={post.id} className="zv-ops-topic-card">
              <div className="zv-ops-card-top">
                <Tag color={tagColor} className="zv-platform-tag">
                  <PlatformIcon platform={platform} size={16} decorative />
                  <span>{platformLabel(platform)}</span>
                </Tag>
                {post.keyword && <span className="zv-muted">#{post.keyword}</span>}
              </div>
              <strong>{post.title}</strong>
              <p>{post.summary || copy(['暂无摘要，可打开原帖查看详情。', 'No summary yet.'])}</p>
              <div className="zv-ops-card-metrics">
                {post.likes != null && <span>赞 {post.likes}</span>}
                {post.favorites != null && <span>藏 {post.favorites}</span>}
                {post.comments != null && <span>评 {post.comments}</span>}
              </div>
              <div className="zv-ops-card-actions">
                <Button size="small" icon={<ExternalLink size={13} />} onClick={() => void openSource(post.url)}>
                  {copy(['查看来源', 'Source'])}
                </Button>
                <Button size="small" type="primary" ghost icon={<Sparkles size={13} />} onClick={() => onCreate(post.title)}>
                  {copy(['一键转创作', 'Use topic'])}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
