import { selectOption } from '../test/selectOption'
import { act, fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DiscoveryPage from './DiscoveryPage'
import Toast from './ToastViewport'
import { dismissToast } from './toast'
const render = (ui: React.ReactNode) => rtlRender(<>{ui}<Toast /></>)
import { mvpApi } from './api'
import type { DiscoveryPost } from './discovery'
import { discoveryError } from './discoveryError'
import { invoke } from '@tauri-apps/api/core'

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => {}) }))
vi.mock('./api', () => ({ mvpApi: { searchDiscovery: vi.fn(), saveDiscoverySelection: vi.fn(), listDiscoverySelections: vi.fn(), deleteDiscoverySelection: vi.fn(), readDiscoveryBody: vi.fn() } }))
const post: DiscoveryPost = { title: '真实采集标题', summary: '真实页面摘要', rawBody: '页面读取到的完整内容', url: 'https://www.xiaohongshu.com/explore/real1', source: 'www.xiaohongshu.com', platform: 'xiaohongshu', publishedAt: '2026-10-08T00:00:00+08:00', retrievedAt: '2026-10-12T10:00:00Z', metrics: { views: null, likes: 12, comments: null, saves: null } }
const savedPost = { id: 'saved-1', runId: 'run-1', post, createdAt: '2026-10-12T10:01:00Z' }
const writeText = vi.fn(async () => {})
afterEach(() => vi.useRealTimers())
beforeEach(() => { dismissToast(); vi.clearAllMocks(); vi.mocked(invoke).mockResolvedValue(undefined); writeText.mockResolvedValue(undefined); Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } }); vi.mocked(mvpApi.listDiscoverySelections).mockResolvedValue([]); vi.mocked(mvpApi.searchDiscovery).mockResolvedValue({ runId: 'run-1', output: { posts: [post], notices: [], selectedSource: 'xiaohongshu-public', researchFallback: false, excludedUnknownTime: 0 } }); vi.mocked(mvpApi.saveDiscoverySelection).mockResolvedValue([savedPost]) })
describe('v1.1 discovery', () => {
  it('passes two unsaved search snapshots with stable IDs to creation without saving or inventing a body', async () => {
    const onCreate = vi.fn(); const second = {...post, title:'另一真实参考',summary:'另一真实参考',rawBody:null,url:'https://www.xiaohongshu.com/explore/real2'}
    vi.mocked(mvpApi.searchDiscovery).mockResolvedValue({runId:'run-2',output:{posts:[post,second],notices:[],selectedSource:'xiaohongshu-public',researchFallback:false,excludedUnknownTime:0}})
    render(<DiscoveryPage onCreate={onCreate} />); fireEvent.change(screen.getByLabelText('采集主题'),{target:{value:'APP定制'}}); fireEvent.click(screen.getByRole('button',{name:'搜索真实帖子'})); await screen.findByText(second.title)
    fireEvent.click(screen.getByRole('checkbox',{name:`选择 ${post.title}`})); fireEvent.click(screen.getByRole('checkbox',{name:`选择 ${second.title}`})); fireEvent.click(screen.getByRole('button',{name:'根据选题 AI 创作（2）'}))
    expect(mvpApi.saveDiscoverySelection).not.toHaveBeenCalled(); expect(onCreate).toHaveBeenCalledOnce()
    const request=onCreate.mock.calls[0]![0]; expect(request.topic).toBe('APP定制')
    const refs=JSON.parse(request.referenceContext); expect(refs).toEqual([{runId:'run-2',postIndex:0,selectionId:null,post},{runId:'run-2',postIndex:1,selectionId:null,post:second}]); expect(refs[1].post.rawBody).toBeNull()
  })
  it('waits for clipboard success, restarts a single toast timer, and clears success on failure', async()=>{
    vi.mocked(mvpApi.listDiscoverySelections).mockResolvedValue([savedPost]); render(<DiscoveryPage />); fireEvent.click(await screen.findByRole('tab',{name:/已保存选题/}))
    vi.useFakeTimers(); let complete!:()=>void; writeText.mockImplementationOnce(()=>new Promise<void>(resolve=>{complete=resolve}))
    fireEvent.click(screen.getByRole('button',{name:'复制链接'})); expect(screen.queryByText('✓ 链接已复制')).not.toBeInTheDocument()
    await act(async()=>complete()); expect(screen.getAllByText('✓ 链接已复制')).toHaveLength(1)
    await act(async()=>{vi.advanceTimersByTime(1500)}); await act(async()=>fireEvent.click(screen.getByRole('button',{name:'复制链接'})))
    expect(screen.getAllByText('✓ 链接已复制')).toHaveLength(1); await act(async()=>{vi.advanceTimersByTime(1500)}); expect(screen.getByText('✓ 链接已复制')).toBeInTheDocument()
    await act(async()=>{vi.advanceTimersByTime(1500)}); expect(screen.queryByText('✓ 链接已复制')).not.toBeInTheDocument()
    writeText.mockRejectedValueOnce(new Error('denied')); await act(async()=>fireEvent.click(screen.getByRole('button',{name:'复制链接'})))
    expect(screen.getByRole('alert')).toHaveTextContent('复制链接失败'); expect(screen.queryByText('✓ 链接已复制')).not.toBeInTheDocument()
  })
  it('submits topic, platform and seven-day window, then saves only the returned result', async () => {
    render(<DiscoveryPage />)
    fireEvent.change(screen.getByLabelText('采集主题'), { target: { value: 'APP定制' } })
    fireEvent.click(screen.getByRole('button', { name: '搜索真实帖子' }))
    await screen.findByText('真实采集标题')
    expect(mvpApi.searchDiscovery).toHaveBeenCalledWith({ source: 'auto', topic: 'APP定制', platform: 'xiaohongshu', timeWindow: 'last_7_days', category: 'all' }, expect.any(String))
    expect(screen.getByText(/发布时间：/)).toBeInTheDocument()
    expect(screen.getByText('真实页面摘要')).toHaveClass('workflow-post-excerpt')
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 真实采集标题' }))
    fireEvent.click(screen.getByRole('button', { name: '保存已选结果（1）' }))
    await waitFor(() => expect(mvpApi.saveDiscoverySelection).toHaveBeenCalledWith('run-1', [0]))
    expect(await screen.findByText(/已保存 1 条选题/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '查看已保存' }))
    expect(screen.getByRole('tab', { name: /已保存选题/ })).toHaveAttribute('aria-selected', 'true')
  })
  it('supports Xianyu and a 30-day window without a paid provider', async () => {
    render(<DiscoveryPage />)
    await selectOption(screen.getByLabelText('发布平台'), '闲鱼')
    await selectOption(screen.getByLabelText('时间范围'), '最近30天')
    fireEvent.change(screen.getByLabelText('采集主题'), { target: { value: 'APP定制' } })
    fireEvent.click(screen.getByRole('button', { name: '搜索真实帖子' }))
    await waitFor(() => expect(mvpApi.searchDiscovery).toHaveBeenCalledWith(expect.objectContaining({ platform: 'xianyu', timeWindow: 'last_30_days' }), expect.any(String)))
  })
  it('shows a genuine empty result without fabricated posts', async () => {
    vi.mocked(mvpApi.searchDiscovery).mockResolvedValue({ runId: 'run-empty', output: { posts: [], notices: [], selectedSource: 'xiaohongshu-public', researchFallback: false, excludedUnknownTime: 0 } })
    render(<DiscoveryPage />); fireEvent.change(screen.getByLabelText('采集主题'), { target: { value: 'APP定制' } }); fireEvent.click(screen.getByRole('button', { name: '搜索真实帖子' }))
    expect(await screen.findByText(/已执行查询，没有找到/)).toBeInTheDocument()
    expect(mvpApi.saveDiscoverySelection).not.toHaveBeenCalled()
  })
  it.each(['DISCOVERY_AUTH_REQUIRED','DISCOVERY_VERIFICATION_REQUIRED','DISCOVERY_SEARCH_TIMEOUT','DISCOVERY_PAGE_CHANGED'])('explains %s without raw codes', async code => {
    vi.mocked(mvpApi.searchDiscovery).mockRejectedValue({ code })
    render(<DiscoveryPage />); fireEvent.change(screen.getByLabelText('采集主题'), { target: { value: 'APP定制' } }); fireEvent.click(screen.getByRole('button', { name: '搜索真实帖子' }))
    const alert = await screen.findByRole('alert'); expect(alert).not.toHaveTextContent(code); expect(alert.textContent?.length).toBeGreaterThan(10)
  })
  it('maps login and verification to distinct instructions', () => { expect(discoveryError({ code: 'DISCOVERY_AUTH_REQUIRED' })).toMatch(/登录/); expect(discoveryError({ code: 'DISCOVERY_VERIFICATION_REQUIRED' })).toMatch(/安全验证/) })
  it('keeps unknown and September results out of the default list and saves stable original indices', async () => {
    vi.mocked(mvpApi.searchDiscovery).mockResolvedValue({ runId: 'run-1', output: { posts: [{...post, title:'九月旧帖', publishedAt:'2026-09-17T00:00:00+08:00', timeStatus:'outside'}, {...post, title:'待确认', publishedAt:null, timeStatus:'unknown'}, {...post,timeStatus:'within'}], notices:[],selectedSource:'xiaohongshu-public',researchFallback:false,excludedUnknownTime:0 } })
    render(<DiscoveryPage />); fireEvent.change(screen.getByLabelText('采集主题'), { target:{value:'APP定制'} }); fireEvent.click(screen.getByRole('button',{name:'搜索真实帖子'}))
    await screen.findByText('另有 1 条发布时间待确认')
    expect(screen.getByText('九月旧帖').closest('details')).not.toHaveAttribute('open')
    expect(screen.getByText('待确认').closest('details')).not.toHaveAttribute('open')
    expect(screen.getByText('待确认').closest('details')).not.toHaveAttribute('open')
    fireEvent.click(screen.getByRole('checkbox',{name:'选择 真实采集标题'})); fireEvent.click(screen.getByRole('button',{name:'保存已选结果（1）'}))
    await waitFor(()=>expect(mvpApi.saveDiscoverySelection).toHaveBeenCalledWith('run-1',[2]))
  })
  it('opens saved details with original body, URL, and timestamps, and calls browser/clipboard with the exact URL', async () => {
    vi.mocked(mvpApi.listDiscoverySelections).mockResolvedValue([savedPost])
    render(<DiscoveryPage />); fireEvent.click(await screen.findByRole('tab',{name:/已保存选题/})); fireEvent.click(screen.getByRole('button',{name:post.title}))
    const dialog = screen.getByRole('dialog'); expect(dialog).toHaveTextContent(post.rawBody!); expect(dialog).toHaveTextContent('采集时间'); expect(dialog).toHaveTextContent('已保存时间')
    const buttons = dialog.querySelectorAll('button'); fireEvent.click([...buttons].find(b=>b.textContent==='打开原帖')!)
    await waitFor(()=>expect(invoke).toHaveBeenCalledWith('mvp_open_discovery_url',{url:post.url}))
    fireEvent.click([...buttons].find(b=>b.textContent==='复制链接')!); await waitFor(()=>expect(writeText).toHaveBeenCalledWith(post.url))
    expect(await screen.findByText('✓ 链接已复制')).toBeInTheDocument()
  })
  it('reopens persisted selections without searching and displays an honest fallback for title-only records', async () => {
    vi.mocked(mvpApi.listDiscoverySelections).mockResolvedValue([{...savedPost,post:{...post,summary:post.title,rawBody:null,url:null}}])
    const first=render(<DiscoveryPage />); await screen.findByRole('tab',{name:/已保存选题/}); first.unmount()
    render(<DiscoveryPage />); fireEvent.click(await screen.findByRole('tab',{name:/已保存选题/})); fireEvent.click(screen.getByRole('button',{name:post.title}))
    expect(screen.getByRole('dialog')).toHaveTextContent('当前来源暂未提供可读取的正文，请查看原帖。')
    expect(screen.getByRole('dialog')).toHaveTextContent('暂无原文链接'); expect(mvpApi.searchDiscovery).not.toHaveBeenCalled()
  })
  it('searches and removes saved records by ID', async()=>{
    vi.mocked(mvpApi.listDiscoverySelections).mockResolvedValue([savedPost,{...savedPost,id:'second',post:{...post,title:'别的标题'}}]); vi.mocked(mvpApi.deleteDiscoverySelection).mockResolvedValue(undefined)
    render(<DiscoveryPage />); fireEvent.click(await screen.findByRole('tab',{name:/已保存选题/})); fireEvent.change(screen.getByLabelText('搜索已保存'),{target:{value:'真实'}})
    expect(screen.queryByRole('button',{name:'别的标题'})).not.toBeInTheDocument(); fireEvent.click(screen.getByRole('button',{name:'移除'})); fireEvent.click(screen.getByRole('button',{name:'确认移除'}))
    await waitFor(()=>expect(mvpApi.deleteDiscoverySelection).toHaveBeenCalledWith('saved-1')); await waitFor(()=>expect(screen.queryByRole('button',{name:post.title})).not.toBeInTheDocument())
  })
  it.each(['open','copy'])('reports real %s failures instead of silently swallowing them',async action=>{
    vi.mocked(mvpApi.listDiscoverySelections).mockResolvedValue([savedPost]); vi.mocked(invoke).mockRejectedValue(new Error('denied')); writeText.mockRejectedValue(new Error('denied'))
    render(<DiscoveryPage />); fireEvent.click(await screen.findByRole('tab',{name:/已保存选题/})); fireEvent.click(screen.getByRole('button',{name:action==='open'?'打开原帖':'复制链接'}))
    expect(await screen.findByRole('alert')).toHaveTextContent(action==='open'?'无法打开原帖':'复制链接失败')
  })
})

it('v1.3 supplements saved references after explicit action, persists actual body and does not search again', async()=>{
 vi.mocked(mvpApi.listDiscoverySelections).mockResolvedValue([{...savedPost,post:{...post,rawBody:null}}])
 vi.mocked(mvpApi.readDiscoveryBody).mockResolvedValue({selection:{...savedPost,post:{...post,rawBody:'实际可见正文 #开发'}},bodyRead:true})
 render(<DiscoveryPage />); fireEvent.click(await screen.findByRole('tab',{name:/已保存选题/})); fireEvent.click(screen.getByRole('button',{name:post.title}))
 expect(mvpApi.readDiscoveryBody).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'补充读取正文'}))
 await waitFor(()=>expect(screen.getByRole('dialog')).toHaveTextContent('实际可见正文 #开发'))
 expect(mvpApi.readDiscoveryBody).toHaveBeenCalledOnce(); expect(mvpApi.readDiscoveryBody).toHaveBeenCalledWith(savedPost.id)
 expect(screen.getByRole('dialog')).toHaveTextContent('VISIBLE_BODY'); expect(mvpApi.searchDiscovery).not.toHaveBeenCalled()
})

it('v1.3 unreadable detail keeps existing content and never reports a successful new body read', async()=>{
 const existing={...savedPost,post:{...post,rawBody:'此前保存的真实正文'}}
 vi.mocked(mvpApi.listDiscoverySelections).mockResolvedValue([existing])
 vi.mocked(mvpApi.readDiscoveryBody).mockResolvedValue({selection:existing,bodyRead:false})
 render(<DiscoveryPage onCreate={vi.fn()}/>); fireEvent.click(await screen.findByRole('tab',{name:/已保存选题/})); fireEvent.click(screen.getByRole('button',{name:post.title}))
 fireEvent.click(screen.getByRole('button',{name:'补充读取正文'}))
 expect(await screen.findByRole('alert')).toHaveTextContent('可继续根据主题创作')
 expect(screen.getByRole('dialog')).toHaveTextContent('此前保存的真实正文')
 expect(screen.queryByText('已保存实际可见正文')).not.toBeInTheDocument()
 expect(mvpApi.searchDiscovery).not.toHaveBeenCalled()
})

it('v1.4 opens an unsaved result in the drawer and copies its exact URL without saving or re-searching', async () => {
  render(<DiscoveryPage />)
  fireEvent.change(screen.getByLabelText('采集主题'), {target:{value:'APP定制'}})
  fireEvent.click(screen.getByRole('button',{name:'搜索真实帖子'}))
  fireEvent.click(await screen.findByRole('button',{name:'查看详情'}))
  const dialog = screen.getByRole('dialog')
  expect(dialog).toHaveTextContent(post.rawBody!)
  expect(dialog).toHaveTextContent('暂无保存时间')
  const copy = Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === '复制链接')!
  fireEvent.click(copy)
  await waitFor(()=>expect(writeText).toHaveBeenCalledWith(post.url))
  expect(mvpApi.searchDiscovery).toHaveBeenCalledOnce()
  expect(mvpApi.saveDiscoverySelection).not.toHaveBeenCalled()
})

it('gives expired and unknown cards full detail, clipboard, opener and original reference indices',async()=>{
 const old={...post,title:'过期原帖',timeStatus:'outside' as const,publishedAt:'2026-09-01T00:00:00+08:00'}
 const onCreate=vi.fn()
 vi.mocked(mvpApi.searchDiscovery).mockResolvedValue({runId:'run-expired',output:{posts:[old],notices:[],selectedSource:'xiaohongshu-public',researchFallback:false,excludedUnknownTime:0}})
 render(<DiscoveryPage onCreate={onCreate}/>);fireEvent.change(screen.getByLabelText('采集主题'),{target:{value:'APP定制'}});fireEvent.click(screen.getByRole('button',{name:'搜索真实帖子'}));const title=await screen.findByText('过期原帖');const details=title.closest('details')!;fireEvent.click(details.querySelector('summary')!);details.setAttribute('open','')
 const card=title.closest('article')!;expect(card.querySelector('.workflow-post-excerpt')).toHaveTextContent(post.summary);const actions=within(card as HTMLElement)
 fireEvent.click(actions.getByRole('button',{name:'复制链接'}));await waitFor(()=>expect(writeText).toHaveBeenCalledWith(post.url));fireEvent.click(actions.getByRole('button',{name:'打开原帖'}));await waitFor(()=>expect(invoke).toHaveBeenCalledWith('mvp_open_discovery_url',{url:post.url}))
 fireEvent.click(actions.getByRole('button',{name:'查看详情'}));expect(screen.getByRole('dialog')).toHaveTextContent(post.rawBody!);fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Close'}));fireEvent.click(actions.getByRole('checkbox',{name:'选择 过期原帖'}));fireEvent.click(screen.getByRole('button',{name:'根据选题 AI 创作（1）'}));expect(JSON.parse(onCreate.mock.calls[0]![0].referenceContext)[0]).toMatchObject({runId:'run-expired',postIndex:0,post:old})
})

it.each([['最近2个月','last_2_months'],['最近3个月','last_3_months'],['最近4个月','last_4_months'],['最近半年','last_6_months']])('sends calendar window %s unchanged',async(label,timeWindow)=>{
 render(<DiscoveryPage/>);fireEvent.change(screen.getByLabelText('采集主题'),{target:{value:'高跟'}})
 await selectOption(screen.getByLabelText('时间范围'),label)
 fireEvent.click(screen.getByRole('button',{name:'搜索真实帖子'}))
 await waitFor(()=>expect(mvpApi.searchDiscovery).toHaveBeenCalledWith(expect.objectContaining({topic:'高跟',timeWindow}),expect.any(String)))
})
