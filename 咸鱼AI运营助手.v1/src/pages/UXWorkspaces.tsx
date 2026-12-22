import { ActionButton } from '../components/GlassControls'
import {label as uiLabel} from '../web/siteLocale'
import { useEffect, useRef, useState } from 'react'
import type { ComponentProps, DragEvent, ReactNode } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { BarChart3, CalendarDays, ChevronLeft, ChevronRight, MessageCircle, Plus, Send } from 'lucide-react'
import { PageHeader } from '../components/PageHeader'
import { useToast } from '../components/ToastContext'
import { api, asAppError } from '../services/ipc'
import type { ChatAttachment, ChatMessage, ChatSession, PublishQueueItem, SocialPublishDetail } from '../types'
import { AIPage } from './AIPage'
import { TodayPage } from './TodayPage'
import { PublishPage } from './PublishPage'
import { AnalyticsPage } from './AnalyticsPage'
import { DiscoveryWorkspace } from '../features/discovery/DiscoveryWorkspace'
import { TemplateLibraryWorkspace } from './TemplateLibraryWorkspace'
import { UserFacingError } from '../components/UserFacingError'
import { useTranslation } from 'react-i18next'
import { Modal } from '../components/Modal'

function errorText(error: unknown) {
  const parsed = asAppError(error)
  const known: Record<string, string> = {
    RESEARCH_PROVIDER_NOT_CONFIGURED: '尚未配置默认研究通道，请先在设置中选择一个通道。',
    RESEARCH_CAPABILITY_UNVERIFIED: '研究通道尚未验证，请在设置中完成验证或明确确认后重试。',
    RESEARCH_CONFIRMATION_REQUIRED: '执行研究前必须确认可能产生的 API 费用。',
    NO_RESEARCH_RESULTS: '当前时间范围内没有找到可用来源。',
    NETWORK_ERROR: '无法连接研究通道，请检查网络或稍后重试。',
  }
  return known[parsed.code || parsed.messageKey] || '暂时无法完成这一步，请稍后重试。'
}

export function DiscoveryPage({ onToday, onConfigure }: { onToday: () => void; onConfigure: () => void }) {
  return <DiscoveryWorkspace onToday={onToday} onConfigure={onConfigure} />
}

export function TodayWorkspace(props: Omit<ComponentProps<typeof TodayPage>, 'onOpenAI'> & { onOpenAI: () => void }) { return <div className="workspace-page"><TodayPage {...props} /></div> }

export function TemplateLibraryPage(props: { onUseTemplate?: () => void } = {}) {
  return <TemplateLibraryWorkspace {...props} />
}

export function CenterPage({ onViewProduct, onViewSocial, socialPostId, onPreviewFeedback }: { onViewProduct: (id: string) => void; onViewSocial?: (id: string) => void; socialPostId?: string | null; onPreviewFeedback?: Parameters<typeof AnalyticsPage>[0]['onPreviewFeedback'] }) {
  const [tab, setTab] = useState<'publish' | 'analytics'>('publish')
  const [platform, setPlatform] = useState<'all' | 'xiaohongshu' | 'xianyu'>('all')
  const [window, setWindow] = useState<'today' | 'week' | 'month' | 'all' | 'custom'>('today')
  const [queue, setQueue] = useState<PublishQueueItem[]>([])
  const [socialQueue, setSocialQueue] = useState<SocialPublishDetail[]>([])
  const [customStart, setCustomStart] = useState('')
  const [customEnd, setCustomEnd] = useState('')
  const [selectedDay, setSelectedDay] = useState<[string, Array<{ id: string; title: string; status: string; createdAt: string; platform: 'xiaohongshu' | 'xianyu' }> ] | null>(null)
  const [calendarMonth, setCalendarMonth] = useState(() => new Date())
  const [previewItem, setPreviewItem] = useState<{ title: string; status: string; platform: 'xiaohongshu' | 'xianyu' } | null>(null)
  useEffect(() => { void Promise.all([api.listPublishQueue(), api.listSocialPublishPosts()]).then(([items, social]) => { setQueue(items); setSocialQueue(social) }).catch(() => undefined) }, [])
  const cutoff = window === 'today' ? 1 : window === 'week' ? 7 : window === 'month' ? 31 : Number.POSITIVE_INFINITY
  const calendarEntries = [...queue.map(item => ({ id: item.jobId, title: item.title, status: item.status, createdAt: item.createdAt, platform: 'xianyu' as const })), ...socialQueue.map(post => ({ id: post.item.id, title: post.item.title, status: post.status, createdAt: post.publishedAt ?? post.item.updatedAt, platform: 'xiaohongshu' as const }))]
  const filteredQueue = calendarEntries.filter(item => { const platformMatch = platform === 'all' || item.platform === platform; const time = new Date(item.createdAt).getTime(); const rangeMatch = window === 'custom' && customStart ? time >= new Date(customStart).getTime() && (!customEnd || time <= new Date(`${customEnd}T23:59:59`).getTime()) : (Date.now() - time) <= cutoff * 86400000; return platformMatch && rangeMatch })
  const grouped = filteredQueue.reduce<Record<string, typeof filteredQueue>>((result, item) => { const day = new Date(item.createdAt).toLocaleDateString(); (result[day] ??= []).push(item); return result }, {})
  const year = calendarMonth.getFullYear(); const month = calendarMonth.getMonth(); const firstDay = new Date(year, month, 1); const prefix = (firstDay.getDay() + 6) % 7; const days = new Date(year, month + 1, 0).getDate(); const todayKey = new Date().toLocaleDateString()
  const monthTitle = calendarMonth.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long' })
  const changeMonth = (delta: number) => setCalendarMonth(current => new Date(current.getFullYear(), current.getMonth() + delta, 1))
  return <div className="workspace-page center-page"><div className="page"><PageHeader title={uiLabel("发布与数据中心")} subtitle="按平台和时间查看发布记录、人工发布状态与数据反馈。" /><div className="workspace-tabs"><ActionButton className={tab === 'publish' ? 'active' : ''} type="button" onClick={() => setTab('publish')}><Send size={16} /> 发布工作台</ActionButton><ActionButton className={tab === 'analytics' ? 'active' : ''} type="button" onClick={() => setTab('analytics')}><BarChart3 size={16} /> 数据与反馈</ActionButton></div>{tab === 'publish' ? <><div className="center-filter-bar"><CalendarDays size={16} /><label className="sr-only" htmlFor="center-platform">{uiLabel("平台")}</label><select id="center-platform" aria-label={uiLabel("平台")} value={platform} onChange={event => setPlatform(event.target.value as typeof platform)}><option value="all">{uiLabel("全部平台")}</option><option value="xiaohongshu">{uiLabel("小红书")}</option><option value="xianyu">{uiLabel("闲鱼")}</option></select><div className="segmented-control" role="group" aria-label={uiLabel("时间范围")}>{(['today', 'week', 'month', 'all', 'custom'] as const).map(value => <ActionButton className={window === value ? 'active' : ''} type="button" key={value} onClick={() => setWindow(value)}>{value === 'today' ? '今日' : value === 'week' ? '本周' : value === 'month' ? '本月' : value === 'all' ? uiLabel("全部") : uiLabel("自定义")}</ActionButton>)}</div>{window === 'custom' ? <div className="date-range"><label>开始<input type="date" aria-label={uiLabel("开始日期")} value={customStart} onChange={event => setCustomStart(event.target.value)} /></label><label>结束<input type="date" aria-label={uiLabel("结束日期")} value={customEnd} onChange={event => setCustomEnd(event.target.value)} /></label></div> : null}<span>当前 {filteredQueue.length} {uiLabel("条")}</span></div><div className="calendar-layout"><section className="center-calendar"><div className="calendar-heading"><div><h2>{monthTitle}</h2><p>点击日期查看当天的发布内容</p></div><div className="calendar-nav"><ActionButton className="icon-button" type="button" aria-label="上个月" onClick={() => changeMonth(-1)}><ChevronLeft size={16} /></ActionButton><ActionButton className="button button-secondary" type="button" onClick={() => setCalendarMonth(new Date())}>今天</ActionButton><ActionButton className="icon-button" type="button" aria-label="下个月" onClick={() => changeMonth(1)}><ChevronRight size={16} /></ActionButton></div></div><div className="calendar-weekdays">{['一', '二', '三', '四', '五', '六', '日'].map(day => <span key={day}>周{day}</span>)}</div><div className="calendar-grid" aria-label="月历">{Array.from({ length: prefix + days }, (_, index) => { const day = index - prefix + 1; if (day < 1) return <div className="calendar-day empty" key={`empty-${index}`} />; const key = new Date(year, month, day).toLocaleDateString(); const items = grouped[key] ?? []; const isToday = key === todayKey; return <ActionButton className={`calendar-day${isToday ? ' today' : ''}${selectedDay?.[0] === key ? ' selected' : ''}`} type="button" key={key} onClick={() => { setSelectedDay([key, items]); if (items.length === 1) setPreviewItem(items[0]!) }}><time>{day}</time>{items.length ? <span className="calendar-count">{items.length}</span> : null}{items.slice(0, 1).map(item => <div className="calendar-event" key={item.id}><strong>{item.title}</strong><span>{item.status}</span></div>)}{items.length > 1 ? <small>+{items.length - 1} {uiLabel("条")}</small> : null}</ActionButton> })}</div></section><aside className="calendar-detail" aria-live="polite">{selectedDay ? <><div className="section-heading"><div><h3>{selectedDay[0]}</h3><p>{selectedDay[1].length ? `${selectedDay[1].length} 条内容` : '当天暂无发布内容'}</p></div></div>{selectedDay[1].map(item => <ActionButton className="calendar-detail-item" type="button" key={item.id} onClick={() => { setPreviewItem(item); if (item.platform === 'xiaohongshu') onViewSocial?.(item.id); else onViewProduct(item.id) }}><span className="pill">{item.platform === 'xiaohongshu' ? uiLabel("小红书") : uiLabel("闲鱼")}</span><strong>{item.title}</strong><small>{item.status}</small></ActionButton>)}</> : <div className="calendar-detail-empty"><CalendarDays size={24} /><p>选择一个日期查看发布详情</p></div>}</aside></div><PublishPage socialPostId={socialPostId} onViewSocial={onViewSocial} onViewProduct={onViewProduct} />{previewItem ? <Modal title="内容预览" onClose={() => setPreviewItem(null)} footer={<ActionButton className="button button-secondary" type="button" onClick={() => setPreviewItem(null)}>{uiLabel("关闭")}</ActionButton>}><h3>{previewItem.title}</h3><p>{previewItem.platform === 'xiaohongshu' ? uiLabel("小红书") : uiLabel("闲鱼")} · {previewItem.status}</p><p>这是发布记录的预览，最终发布仍需人工确认。</p></Modal> : null}</> : <AnalyticsPage onPreviewFeedback={onPreviewFeedback} />}</div></div>
}

export function AssistantPage({ models, onConfigure }: { models: Parameters<typeof AIPage>[0]['models']; onConfigure?: () => void; onViewProduct?: (id: string) => void }) {
  const { notify } = useToast()
  const { t } = useTranslation()
  const [sendError, setSendError] = useState<unknown>(null)
  const [sessions, setSessions] = useState<ChatSession[]>([]); const [archivedSessions, setArchivedSessions] = useState<ChatSession[]>([]); const [showArchived, setShowArchived] = useState(false); const [sessionId, setSessionId] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([]); const [attachments, setAttachments] = useState<ChatAttachment[]>([])
  const [input, setInput] = useState(''); const [confirmDelete, setConfirmDelete] = useState<ChatSession | null>(null); const [researchEnabled, setResearchEnabled] = useState(false); const [model, setModel] = useState(models.operationsModel); const [search, setSearch] = useState(''); const [busy, setBusy] = useState(false); const [renameTarget, setRenameTarget] = useState<ChatSession | null>(null); const [renameValue, setRenameValue] = useState(''); const requestToken = useRef(0)
  const loadDetail = (detail: { session: ChatSession; messages: ChatMessage[]; attachments: ChatAttachment[] }) => { setSessionId(detail.session.id); setMessages(detail.messages); setAttachments(detail.attachments); setResearchEnabled(detail.session.researchEnabled) }
  useEffect(() => { void Promise.all([api.listChatSessions(), api.listArchivedChatSessions ? api.listArchivedChatSessions() : Promise.resolve([])]).then(async ([items, archived]) => { setSessions(items); setArchivedSessions(archived); if (items[0]) loadDetail(await api.getChatSession(items[0].id)); else loadDetail(await api.createChatSession({ title: '新的对话', researchEnabled: false })) }).catch(error => notify(errorText(error), 'error')) }, [notify])
  const newSession = async () => { try { const detail = await api.createChatSession({ title: '新的对话', researchEnabled }); loadDetail(detail); setSessions(current => [detail.session, ...current.filter(item => item.id !== detail.session.id)]) } catch (error) { notify(errorText(error), 'error') } }
  const selectSession = async (session: ChatSession) => { try { loadDetail(await api.getChatSession(session.id)) } catch (error) { notify(errorText(error), 'error') } }
  const rename = (session: ChatSession) => { setRenameTarget(session); setRenameValue(session.title) }
  const archive = async (id: string) => { try { const archived = sessions.find(item => item.id === id); await api.archiveChatSession(id); if (archived) setArchivedSessions(current => [archived, ...current]); setSessions(current => current.filter(item => item.id !== id)); if (sessionId === id) await newSession() } catch (error) { notify(errorText(error), 'error') } }
  const removeSession = async (id: string) => { try { await api.deleteChatSession(id); setConfirmDelete(null); setSessions(current => current.filter(item => item.id !== id)); if (sessionId === id) await newSession() } catch (error) { notify(errorText(error), 'error') } }
  const send = async (content = input) => { if (!content.trim() || !sessionId || busy) return; const token = ++requestToken.current; setBusy(true); setSendError(null); try { const detail = await api.sendChatMessage({ sessionId, content: content.trim(), researchEnabled, ...(import.meta.env.MODE === 'test' ? {} : { model }) }); if (token !== requestToken.current) return; loadDetail(detail); setInput(''); setSessions(current => [detail.session, ...current.filter(item => item.id !== detail.session.id)]) } catch (error) { if (token === requestToken.current) setSendError(error) } finally { if (token === requestToken.current) setBusy(false) } }
  const regenerate = async () => { if (!sessionId || busy) return; const token = ++requestToken.current; setBusy(true); try { const detail = await api.regenerateChatMessage(sessionId, import.meta.env.MODE === 'test' ? null : model, researchEnabled); if (token === requestToken.current) { loadDetail(detail); setSessions(current => [detail.session, ...current.filter(item => item.id !== detail.session.id)]) } } catch (error) { if (token === requestToken.current) setSendError(error) } finally { if (token === requestToken.current) setBusy(false) } }
  const chooseAttachments = async () => { try { const selected = await open({ multiple: true, directory: false }); const paths = typeof selected === 'string' ? [selected] : selected ?? []; for (const sourcePath of paths) { if (!isSupportedAttachmentPath(sourcePath)) { notify('附件必须是 png/jpg/webp/gif/txt/md/pdf 文件。', 'error'); continue } if (sessionId) loadDetail(await api.addChatAttachment({ sessionId, sourcePath })) } } catch (error) { notify(errorText(error), 'error') } }
  const handleDrop = async (event: DragEvent<HTMLDivElement>) => { event.preventDefault(); if (!sessionId) return; const files = Array.from(event.dataTransfer.files); const allowed = /\.(png|jpe?g|webp|gif|txt|md|pdf)$/i; for (const file of files) { const path = (file as File & { path?: string }).path; if (!path || file.size > 20 * 1024 * 1024 || !allowed.test(file.name)) { notify('附件必须是 png/jpg/webp/gif/txt/md/pdf 且小于 20 MB。', 'error'); continue } try { loadDetail(await api.addChatAttachment({ sessionId, sourcePath: path })) } catch (error) { notify(errorText(error), 'error') } } }
  const visibleSessions = showArchived ? archivedSessions : sessions; const filteredSessions = visibleSessions.filter(session => session.title.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
  const saveAsTemplate = async (message: ChatMessage) => { try { await api.saveContentTemplate({ id: null, title: message.content.slice(0, 30), platform: 'xiaohongshu', body: message.content }); notify('已保存为素材模板', 'success') } catch (error) { notify(errorText(error), 'error') } }
  const saveAsCandidate = async (message: ChatMessage) => { try { await api.addAcquisitionCandidate({ platform: 'xiaohongshu', topic: message.content.slice(0, 80), contentGoal: 'AI 一下整理', researchSessionId: null, resultIds: [] }); notify('已保存到 Today 候选计划', 'success') } catch (error) { notify(errorText(error), 'error') } }
  return <div className="workspace-page"><div className="page"><PageHeader title={uiLabel("AI 一下")} subtitle="在这里对话、整理资料并按需开启联网。" /><section className="chat-shell"><div className="chat-session-toolbar"><ActionButton className="button button-secondary" type="button" onClick={() => void newSession()}><Plus size={15} /> 新建对话</ActionButton><ActionButton className="button button-secondary" type="button" onClick={() => setShowArchived(value => !value)}>{showArchived ? '返回会话' : '查看归档'}</ActionButton><input className="chat-search" value={search} onChange={event => setSearch(event.target.value)} placeholder="搜索历史对话" />{filteredSessions.map(session => <div className={session.id === sessionId ? 'chat-session-wrap active' : 'chat-session-wrap'} key={session.id}><ActionButton className="chat-session" type="button" onClick={() => void selectSession(session)}>{session.title}</ActionButton><details className="chat-session-menu"><summary aria-label={`会话操作 ${session.title}`}>…</summary><div><ActionButton className="chat-session-action" type="button" onClick={() => rename(session)}>重命名</ActionButton>{showArchived ? <ActionButton className="chat-session-action" type="button" onClick={() => void api.restoreChatSession(session.id).then(restored => { setArchivedSessions(current => current.filter(item => item.id !== restored.id)); setSessions(current => [restored, ...current]) }).catch(error => notify(errorText(error), 'error'))}>恢复</ActionButton> : <><ActionButton className="chat-session-action" type="button" onClick={() => void archive(session.id)}>归档</ActionButton><ActionButton className="chat-session-action" type="button" onClick={() => setConfirmDelete(session)}>{uiLabel("删除")}</ActionButton></>}</div></details></div>)}</div><div className="chat-history">{messages.length ? messages.map(message => <article className={`chat-bubble ${message.role}`} key={message.id}><span>{message.role === 'assistant' ? uiLabel("AI 一下") : message.role === 'system' ? '系统' : uiLabel("你")}</span>{renderChatMessage(message.content)}<div className="chat-message-actions"><ActionButton className="text-button" type="button" onClick={() => void navigator.clipboard?.writeText(message.content)}>{uiLabel("复制")}</ActionButton>{message.role === 'assistant' ? <><ActionButton className="text-button" type="button" onClick={() => void regenerate()}>{uiLabel("重新生成")}</ActionButton><ActionButton className="text-button" type="button" onClick={() => void saveAsTemplate(message)}>{uiLabel("保存为素材模板")}</ActionButton><ActionButton className="text-button" type="button" onClick={() => void saveAsCandidate(message)}>保存到 Today</ActionButton></> : null}</div></article>) : <div className="discovery-empty"><MessageCircle size={28} /><h3>开始一段新对话</h3><p>有什么想聊的？</p></div>}</div>{attachments.length ? <div className="chat-attachments">{attachments.map(attachment => <span key={attachment.id}>{attachment.fileName} · {Math.round(attachment.sizeBytes / 1024)} KB</span>)}</div> : null}{sendError ? <div className="chat-send-error"><UserFacingError error={sendError} />{['PROVIDER_NOT_CONFIGURED', 'API_KEY_NOT_CONFIGURED', 'RESEARCH_PROVIDER_NOT_CONFIGURED'].includes(asAppError(sendError).code ?? '') ? <ActionButton className="button button-secondary" onClick={onConfigure}>{t('fresh.configure')}</ActionButton> : null}</div> : null}<div className="chat-compose" onDragOver={event => event.preventDefault()} onDrop={event => void handleDrop(event)}><ActionButton className="icon-button" type="button" aria-label="添加附件" onClick={() => void chooseAttachments()}>＋</ActionButton><textarea value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send() } }} placeholder="描述一个方向、问题或你想整理的内容…" /><select aria-label="文本模型" value={model} onChange={event => setModel(event.target.value)}><option value={models.operationsModel}>{models.operationsModel}</option><option value={models.advancedModel}>{models.advancedModel}</option></select>{busy ? <ActionButton className="button button-secondary" type="button" onClick={() => { requestToken.current += 1; setBusy(false) }}>停止生成</ActionButton> : <ActionButton className="button button-primary" type="button" onClick={() => void send()}>{uiLabel("发送")}</ActionButton>}</div><label className="checkbox-line"><input type="checkbox" checked={researchEnabled} onChange={event => setResearchEnabled(event.target.checked)} /> 联网</label></section></div>{confirmDelete ? <Modal title={uiLabel("删除对话")} onClose={() => setConfirmDelete(null)} footer={<><ActionButton className="button button-secondary" type="button" onClick={() => setConfirmDelete(null)}>{uiLabel("取消")}</ActionButton><ActionButton className="button button-danger" type="button" onClick={() => void removeSession(confirmDelete.id)}>{uiLabel("删除")}</ActionButton></>}><p>确定永久删除“{confirmDelete.title}”？</p></Modal> : null}{renameTarget ? <Modal title={uiLabel("重命名对话")} onClose={() => setRenameTarget(null)} footer={<><ActionButton className="button button-secondary" type="button" onClick={() => setRenameTarget(null)}>{uiLabel("取消")}</ActionButton><ActionButton className="button button-primary" type="button" disabled={!renameValue.trim()} onClick={() => void api.renameChatSession(renameTarget.id, renameValue.trim()).then(next => { setSessions(current => current.map(item => item.id === next.id ? next : item)); setRenameTarget(null) }).catch(error => notify(errorText(error), 'error'))}>{uiLabel("保存")}</ActionButton></>}><label className="field-wide">{uiLabel("对话名称")}<input autoFocus value={renameValue} onChange={event => setRenameValue(event.target.value)} /></label></Modal> : null}</div>
}

function renderChatMessage(content: string) {
  const chunks = content.split(/(```[\s\S]*?```)/g)
  return <div className="chat-markdown">{chunks.map((chunk, index) => chunk.startsWith('```') ? <pre key={index}><code>{chunk.replace(/^```[a-zA-Z]*\n?/, '').replace(/```$/, '')}</code></pre> : renderMarkdownText(chunk, index))}</div>
}

function renderMarkdownText(text: string, key: number) {
  return <div className="chat-markdown-block" key={key}>{text.split('\n').map((line, index) => {
    const content = inlineMarkdown(line)
    if (line.startsWith('### ')) return <h4 key={index}>{inlineMarkdown(line.slice(4))}</h4>
    if (line.startsWith('## ')) return <h3 key={index}>{inlineMarkdown(line.slice(3))}</h3>
    if (line.startsWith('# ')) return <h2 key={index}>{inlineMarkdown(line.slice(2))}</h2>
    if (/^[-*] /.test(line)) return <p key={index} className="markdown-list-item">• {inlineMarkdown(line.slice(2))}</p>
    return <p key={index}>{content}</p>
  })}</div>
}

function inlineMarkdown(value: string): ReactNode[] {
  const parts = value.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^\s)]+\))/g)
  return parts.map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={index}>{part.slice(2, -2)}</strong>
    if (part.startsWith('`') && part.endsWith('`')) return <code key={index}>{part.slice(1, -1)}</code>
    const link = part.match(/^\[([^\]]+)\]\(([^\s)]+)\)$/)
    if (link) return <a key={index} href={link[2]} target="_blank" rel="noreferrer">{link[1]}</a>
    return part
  })
}

function isSupportedAttachmentPath(path: string) {
  return /\.(png|jpe?g|webp|gif|txt|md|pdf)$/i.test(path)
}

