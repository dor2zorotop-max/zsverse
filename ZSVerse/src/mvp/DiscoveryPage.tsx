import { Alert, Tag } from 'antd'
import { tx, displayDate } from './locale'
import { UITextArea, UISelect, UIButton, UIInput, UIDrawer, UIDialog , UIEmpty, UILoading, UIForm } from './ui'
import { useEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { mvpApi, type Platform } from './api'
import { PlatformIcon } from '../components/PlatformIcon'
import { platformLabel } from '../features/platform/api'
import type { DiscoveryOutput, DiscoveryPost, DiscoveryTimeWindow, TopicReference } from './discovery'
import { notify } from './toast'
import { discoveryError } from './discoveryError'
import { copyPostUrl, openPostUrl, validPostUrl } from './discoveryLinks'

const stages: Record<string, string> = { understanding_topic: tx("正在准备主题…"), planning_queries: tx("正在选择搜索来源…"), searching: tx("正在独立浏览器中搜索…"), collecting_sources: tx("正在读取真实结果…"), deduplicating: tx("正在去重…"), analysing: tx("正在核对时间…"), completed: tx("搜索完成"), failed: tx("搜索未完成") }
function timeGroup(post: DiscoveryPost, days: DiscoveryTimeWindow) {
  if (post.timeStatus) return post.timeStatus
  if (!post.publishedAt) return 'unknown'
  const published = Date.parse(post.publishedAt), anchor = Date.parse(post.retrievedAt)
  if (!Number.isFinite(published) || !Number.isFinite(anchor)) return 'unknown'
  if(typeof days !== 'number')return 'unknown' // Month windows require the authoritative backend calendar classification.
  return published <= anchor && published >= anchor - days * 86400000 ? 'within' : 'outside'
}
function Post({post}:{post:DiscoveryPost}){
 const text=post.summary&&post.summary!==post.title?post.summary:post.rawBody
 return <><h3>{post.title}</h3><div className="studio-post-meta"><Tag className="zv-platform-tag"><PlatformIcon platform={post.platform} size={16} decorative /><span>{platformLabel(post.platform)}</span></Tag><span>{tx("发布时间：")}{post.publishedAt?displayDate(post.publishedAt):post.publishedLabel||tx('发布时间待确认')}</span></div>{text?<p className="workflow-post-excerpt">{text}</p>:<p className="mvp-hint">{tx('当前来源暂未提供可读取的正文，请查看原帖。')}</p>}</>
}

export default function DiscoveryPage({ onCreate }: { onCreate?: (input: { topic: string; posts: DiscoveryPost[]; referenceContext: string }) => void }) {
  const [topic, setTopic] = useState('')
  const [platform, setPlatform] = useState<Platform>('xiaohongshu')
  const [days, setDays] = useState<DiscoveryTimeWindow>(7)
  const [output, setOutput] = useState<DiscoveryOutput | null>(null)
  const [runId, setRunId] = useState('')
  const [resultDays, setResultDays] = useState<DiscoveryTimeWindow>(7)
  const [selected, setSelected] = useState<number[]>([])
  const [selectedSaved, setSelectedSaved] = useState<string[]>([])
  const [saved, setSaved] = useState<Awaited<ReturnType<typeof mvpApi.listDiscoverySelections>>>([])
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setErrorMessage] = useState('')
  const setError = (message: string) => { setErrorMessage(message); if (message) notify(message, 'error') }
  const setNotice = (message: string) => { if (message) notify(message) }
  const [tab, setTab] = useState<'results' | 'saved'>('results')
  const [savedSearch, setSavedSearch] = useState('')
  const [detail, setDetail] = useState<(typeof saved)[number] | null>(null)
  const [removeId, setRemoveId] = useState<string | null>(null)
  const reading = useRef(false)
  const workflow = useRef('')
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    void mvpApi.listDiscoverySelections().then(value => { if (active.current) setSaved(value) }).catch(e => { if (active.current) setError(discoveryError(e)) })
    return () => { active.current = false }
  }, [])
  async function search() {
    if (busy || !topic.trim()) return
    setBusy(true); setTab('results'); setError(''); setNotice(''); setOutput(null); setSelected([]); setRunId(''); setProgress(tx("正在准备搜索…"))
    const id = crypto.randomUUID(); workflow.current = id
    let unlisten: (() => void) | undefined
    try {
      unlisten = await listen<{ workflowId: string; stage: string }>('research-progress', event => { if (active.current && event.payload.workflowId === workflow.current) setProgress(stages[event.payload.stage] ?? tx('正在搜索…')) })
      const result = await mvpApi.searchDiscovery({ source: 'auto', topic: topic.trim(), platform, timeWindow: typeof days==='string'?`last_${Number(days.slice(0,-1))}_months`:days === 1 ? 'last_24_hours' : `last_${days}_days`, category: 'all' }, id)
      if (active.current) { setOutput(result.output); setResultDays(days); setRunId(result.runId); setProgress(tx("搜索完成")) }
    } catch (e) { if (active.current) { setError(discoveryError(e)); setProgress('') } }
    finally { unlisten?.(); if (active.current) setBusy(false) }
  }
  async function saveSelected() {
    setBusy(true); setError(''); setNotice('')
    try { const value = await mvpApi.saveDiscoverySelection(runId, selected); setSaved(value); setNotice(tx("已保存 {{v0}} 条选题", {v0: value.length})); setTab('saved'); setSelected([]) }
    catch (e) { setError(discoveryError(e)) } finally { setBusy(false) }
  }
  async function openOriginal(post: DiscoveryPost) { if (!validPostUrl(post.url)) { setError(tx("暂无原文链接")); return }; try { await openPostUrl(post.url); setError(''); setNotice(tx("已在系统浏览器打开原帖")) } catch { setError(tx("无法打开原帖，请复制链接后手动打开")) } }
  async function copyOriginal(post: DiscoveryPost) { if (!validPostUrl(post.url)) { setError(tx("暂无原文链接")); return }; try { await copyPostUrl(post.url); notify(tx("✓ 链接已复制")) } catch { setError(tx("复制链接失败，请检查系统剪贴板权限")) } }
  async function readBody() {
    if (!detail || reading.current) return
    reading.current = true; setBusy(true)
    try {
      const { selection: updated, bodyRead } = await mvpApi.readDiscoveryBody(detail.id)
      setDetail(updated); setSaved(old => old.map(s => s.id === updated.id ? updated : s))
      if (output && updated.runId === runId) setOutput({...output, posts:output.posts.map((p,i)=>i===updated.postIndex?updated.post:p)})
      if (bodyRead) notify(tx("已保存实际可见正文"))
      else notify(tx("当前页面未提供可读取正文，可继续根据主题创作"), 'error')
    } catch(e) { setError((e as {code?:string})?.code === 'INVALID_INPUT' ? tx("当前页面与选题不一致或链接无效，未更新正文。可继续根据主题创作。") : discoveryError(e)) }
    finally { reading.current = false; setBusy(false) }
  }
  function resultCard(post:DiscoveryPost,index:number){return <article key={index} className="workflow-topic-card"><Post post={post}/><div className="mvp-actions workflow-topic-actions"><UIButton onClick={()=>setDetail({id:'',runId,postIndex:index,post,createdAt:''})}>{tx('查看详情')}</UIButton><UIButton disabled={!validPostUrl(post.url)} onClick={()=>void copyOriginal(post)}>{tx('复制链接')}</UIButton><UIButton disabled={!validPostUrl(post.url)} onClick={()=>void openOriginal(post)}>{tx('打开原帖')}</UIButton><label className="mvp-select-post"><UIInput type="checkbox" aria-label={tx('选择 {{v0}}',{v0:post.title})} disabled={busy} checked={selected.includes(index)} onChange={e=>setSelected(old=>e.target.checked?[...old,index]:old.filter(i=>i!==index))}/>{tx('选择参考')}</label></div></article>}
  function createFrom(references: TopicReference[], subject = topic) { if (!references.length || references.length > 3 || !onCreate) return; onCreate({ topic: subject || references[0]?.post.title || '', posts: references.map(r => r.post), referenceContext: JSON.stringify(references) }) }
  return <><UIForm className="mvp-composer"><label>{tx("采集主题")}<UITextArea aria-label={tx("采集主题")} rows={3} maxLength={500} placeholder={tx("例如：APP定制")} value={topic} disabled={busy} onChange={e => setTopic(e.target.value)} /></label>
    <div className="mvp-options discovery-options"><label>{tx("发布平台")}<UISelect aria-label={tx("发布平台")} value={platform} disabled={busy} onChange={e => setPlatform(e.target.value as Platform)}><option value="xiaohongshu">{tx("小红书")}</option><option value="xianyu">{tx("闲鱼")}</option></UISelect></label>
      <label>{tx("时间范围")}<UISelect aria-label={tx("时间范围")} value={days} disabled={busy} onChange={e => setDays((e.target.value.endsWith('m')?e.target.value:Number(e.target.value)) as DiscoveryTimeWindow)}>{([1, 3, 7, 15, 30, "2m", "3m", "4m", "6m"] as const).map(day => <option key={day} value={day}>{typeof day==="number"?tx("最近{{count}}天", {count: day}):day==="6m"?tx("最近半年"):tx("最近{{count}}个月",{count:day.slice(0,-1)})}</option>)}</UISelect></label></div>
    <div className="mvp-actions"><UIButton className="primary" disabled={busy || !topic.trim()} onClick={() => void search()}>{tx("搜索真实帖子")}</UIButton></div>
    <p className="mvp-hint">{tx("将主题发送到所选平台的独立 Edge 窗口，只读取当前有权访问的搜索结果。不调用付费 API，不自动发布。已知时间按所选范围筛选，未知时间会单独标注。")}</p></UIForm>
    {error && <Alert role="region" type="error" showIcon title={error} />}
    {progress && <UILoading active={busy}>{tx(progress)}</UILoading>}
    {!output && !busy && !error && tab === "results" && <UIEmpty><strong>{tx("搜索尚未开始")}</strong><p>{tx("输入主题并搜索真实帖子，或从已保存选题继续创作。")}</p></UIEmpty>}
    {(output || saved.length > 0) && <div className="mvp-actions mvp-discovery-tabs" role="tablist" aria-label={tx("选题列表")}><UIButton role="tab" aria-selected={tab === 'results'} onClick={() => setTab('results')}>{tx("搜索结果")}</UIButton><UIButton role="tab" aria-selected={tab === 'saved'} onClick={() => setTab('saved')}>{tx("已保存选题 ·")}{saved.length}</UIButton></div>}
    {output && tab === 'results' && (() => {
      const inWindow = output.posts.map((post, index) => ({ post, index })).filter(v => timeGroup(v.post, resultDays) === 'within')
      const unknown = output.posts.map((post,index)=>({post,index})).filter(v => timeGroup(v.post, resultDays) === 'unknown')
      const outside = output.posts.map((post,index)=>({post,index})).filter(v => timeGroup(v.post, resultDays) === 'outside')
      return <section aria-label={tx("搜索结果")}><div className="mvp-actions"><h2>{tx("搜索结果 · {{count}} 条", {count:inWindow.length})}</h2><UIButton disabled={busy || !inWindow.length} onClick={() => setSelected(old=>inWindow.every(v=>old.includes(v.index))?old.filter(i=>!inWindow.some(v=>v.index===i)):[...new Set([...old,...inWindow.map(v=>v.index)])])}>{inWindow.every(v=>selected.includes(v.index)) ? tx("取消全选") : tx("全选")}</UIButton><UIButton className="primary" disabled={busy || !selected.length} onClick={() => void saveSelected()}>{tx("保存已选结果（")}{selected.length}{tx("）")}</UIButton></div>
      {inWindow.length === 0 && <p className="mvp-empty">{tx("已执行查询，没有找到发布时间确认在所选时间内的帖子；不会补造数据。")}</p>}
      {onCreate && <div className="mvp-actions mvp-reference-action"><UIButton className="primary" disabled={busy || selected.length < 1 || selected.length > 3} onClick={() => createFrom(selected.map(index => ({runId, postIndex:index, selectionId:null, post:output.posts[index]!})))}>{tx("根据选题 AI 创作（")}{selected.length}{tx("）")}</UIButton><small>{tx("请选择 1–3 条参考；超过 3 条时仍可收藏。")}</small></div>}
      <p className="mvp-hint">{tx("结果来自本次原生排序采集并去重的帖子，不代表平台全部匹配帖子。")}</p>{output.diagnostics?.browser?.rounds?.some(r=>r.status!=="completed")&&<p role="status">{tx("部分原生排序未完成，当前显示已成功采集的结果。详见本地诊断记录。")}</p>}<div className="mvp-discovery-list">{inWindow.map(({post,index})=>resultCard(post,index))}</div>
      {unknown.length>0&&<details className="mvp-unknown-time"><summary>{tx("另有 {{count}} 条发布时间待确认",{count:unknown.length})}</summary><div className="mvp-discovery-list">{unknown.map(({post,index})=>resultCard(post,index))}</div></details>}
      {outside.length>0&&<details className="mvp-unknown-time"><summary>{tx("查看已过滤的")}{outside.length}{tx("条时间外结果")}</summary><div className="mvp-discovery-list">{outside.map(({post,index})=>resultCard(post,index))}</div></details>}</section>
    })()}
    {tab === 'saved' && <section aria-label={tx("已保存选题")}><div className="mvp-actions"><h2>{tx("已保存选题 · {{count}} 条", {count:saved.length})}</h2><UIButton onClick={() => setTab('saved')}>{tx("查看已保存")}</UIButton><label className="mvp-saved-search">{tx("搜索已保存")}<UIInput aria-label={tx("搜索已保存")} value={savedSearch} onChange={e => setSavedSearch(e.target.value)} placeholder={tx("搜索标题")} /></label></div>{onCreate && <div className="mvp-actions mvp-reference-action"><UIButton className="primary" disabled={busy || selectedSaved.length < 1 || selectedSaved.length > 3} onClick={() => { const refs = saved.filter(s => selectedSaved.includes(s.id)); createFrom(refs.map(s => ({runId:s.runId,postIndex:s.postIndex!,selectionId:s.id,post:s.post})), refs[0]?.topic || refs[0]?.post.title || '') }}>{tx("根据选题 AI 创作（")}{selectedSaved.length}{tx("）")}</UIButton><small>{tx("请选择 1–3 条参考。")}</small></div>}{!saved.length && <p className="mvp-empty">{tx("选择真实帖子并保存后，这里会保留参考内容。")}</p>}<div className="mvp-discovery-list">{saved.filter(value => value.post.title.toLocaleLowerCase().includes(savedSearch.toLocaleLowerCase())).map(value => <article className="workflow-topic-card" key={value.id}><UIButton className="mvp-saved-title" onClick={() => setDetail(value)}>{value.post.title}</UIButton><div className="workflow-saved-post"><Post post={value.post} /></div><div className="mvp-actions workflow-topic-actions"><label className="mvp-select-post"><UIInput type="checkbox" aria-label={tx("选择已保存 {{v0}}", {v0: value.post.title})} disabled={busy || (!selectedSaved.includes(value.id) && selectedSaved.length >= 3)} checked={selectedSaved.includes(value.id)} onChange={e => setSelectedSaved(old => e.target.checked ? [...old, value.id] : old.filter(id => id !== value.id))} />{tx("选择参考")}</label><UIButton onClick={()=>setDetail(value)}>{tx("查看详情")}</UIButton><UIButton disabled={!validPostUrl(value.post.url)} onClick={() => void copyOriginal(value.post)}>{tx("复制链接")}</UIButton><UIButton disabled={!validPostUrl(value.post.url)} onClick={() => void openOriginal(value.post)}>{tx("打开原帖")}</UIButton><UIButton disabled={busy} onClick={() => setRemoveId(value.id)}>{tx("移除")}</UIButton></div></article>)}</div></section>}
    {detail && <UIDrawer title={detail.post.title} onClose={() => setDetail(null)}><p className="zv-platform-badge"><span>{tx("平台：")}</span><PlatformIcon platform={detail.post.platform} size={16} decorative /><span>{platformLabel(detail.post.platform)}</span></p><p>{tx("来源：")}{detail.post.source}</p><p>{tx("原文链接：")}{validPostUrl(detail.post.url) ? detail.post.url : tx("暂无原文链接")}</p><p>{tx("发布时间：")}{detail.post.publishedAt ? displayDate(detail.post.publishedAt) : tx("待确认{{v0}}", {v0: detail.post.publishedLabel ? `（${detail.post.publishedLabel}）` : ''})}</p><p>{tx("采集时间：")}{displayDate(detail.post.retrievedAt)}</p><p>{tx("已保存时间：")}{detail.createdAt ? displayDate(detail.createdAt) : tx("暂无保存时间")}</p><p>{tx("浏览 {{views}} · 点赞 {{likes}} · 评论 {{comments}} · 收藏 {{saves}}", { views: detail.post.metrics.views ?? tx("未知"), likes: detail.post.metrics.likes ?? tx("未知"), comments: detail.post.metrics.comments ?? tx("未知"), saves: detail.post.metrics.saves ?? tx("未知") })}</p><h3>{tx("正文摘要")}</h3><p>{detail.post.summary && detail.post.summary !== detail.post.title ? detail.post.summary : tx("当前来源暂未提供可读取的正文，请查看原帖。")}</p><p>{tx("内容状态：")}{detail.post.rawBody ? tx("VISIBLE_BODY（可见正文）") : detail.post.summary && detail.post.summary !== detail.post.title ? tx("PREVIEW_ONLY（仅摘要）") : tx("TITLE_ONLY（仅标题）")}</p><UIButton disabled={busy || !detail.id || detail.post.platform !== 'xiaohongshu' || !validPostUrl(detail.post.url)} onClick={() => void readBody()}>{busy ? tx("正在读取正文…") : tx("补充读取正文")}</UIButton>{detail.post.visibleTags?.length ? <p>{tx("原帖标签：")}{detail.post.visibleTags.join(" ")}</p> : null}<h3>{tx("原始正文")}</h3><p>{detail.post.rawBody || tx('当前来源暂未提供可读取的正文，请查看原帖。')}</p><div className="mvp-actions"><UIButton disabled={!validPostUrl(detail.post.url)} onClick={() => void copyOriginal(detail.post)}>{tx("复制链接")}</UIButton><UIButton disabled={!validPostUrl(detail.post.url)} onClick={() => void openOriginal(detail.post)}>{tx("打开原帖")}</UIButton></div></UIDrawer>}
    {removeId && <UIDialog title={tx("移除这条已保存选题？")} onClose={() => setRemoveId(null)}><p>{tx("已生成的草稿和参考来源不受影响。")}</p><div className="mvp-actions"><UIButton onClick={() => setRemoveId(null)}>{tx("取消")}</UIButton><UIButton disabled={busy} onClick={() => { const id=removeId; setRemoveId(null); setBusy(true); void mvpApi.deleteDiscoverySelection(id).then(() => { setSaved(old => old.filter(p=>p.id!==id)); setSelectedSaved(old=>old.filter(p=>p!==id)); notify(tx("选题已移除")) }).catch(e=>setError(discoveryError(e))).finally(()=>setBusy(false)) }}>{tx("确认移除")}</UIButton></div></UIDialog>}
  </>
}
