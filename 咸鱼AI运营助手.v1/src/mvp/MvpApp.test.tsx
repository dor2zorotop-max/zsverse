import { quoteFields } from '../test/quote'
import { selectOption } from '../test/selectOption'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import MvpApp from './MvpApp'
import { invoke } from '@tauri-apps/api/core'
import { dismissToast } from './toast'
import { mvpApi, type Draft } from './api'
import type { DiscoveryPost, TopicReference } from './discovery'

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }))
vi.mock('@tauri-apps/api/core', async()=>{const actual=await vi.importActual('@tauri-apps/api/core');return {...actual,invoke:vi.fn(async(command:string)=>{if(command==='billing_status')return {status:'not_configured',balance:null,paymentsEnabled:false};throw new Error(`Unexpected IPC: ${command}`)})}})

vi.mock('./libraryApi', () => ({libraryApi:{imageCapability:vi.fn(async()=>({available:false,message:"图片能力未配置"})),images:vi.fn(async()=>[])},libraryError:()=> '素材读取失败'}))
vi.mock('./api', () => ({ mvpApi: { status: vi.fn(), saveConfig: vi.fn(), testText: vi.fn(), generate: vi.fn(), list: vi.fn(), save: vi.fn(), delete: vi.fn(), openFolder: vi.fn(), searchDiscovery: vi.fn(), saveDiscoverySelection: vi.fn(), listDiscoverySelections: vi.fn(), deleteDiscoverySelection: vi.fn() } }))
const config = { name: '我的通道', baseUrl: 'https://example.org/v1', model: 'chosen-model', family: 'compatible', protocol: 'chat_completions', configured: true, lastTest: null }
const posts: Draft[] = [1, 2].map(n => ({ id: `draft-${n}`, topic: 'APP定制', platform: 'xiaohongshu', title: `开发角度${n}`, body: `围绕需求与交付的正文${n}`, tags: '#开发', sellingPoints: '', imageSuggestion: '功能界面示意', createdAt: '2026-10-12', updatedAt: '2026-10-12' }))
let saved: Draft[]
const referencePost: DiscoveryPost = {title:'APP功能准备',summary:'确认使用角色和交付清单',rawBody:null,url:'https://www.xiaohongshu.com/explore/first',source:'www.xiaohongshu.com',platform:'xiaohongshu',publishedAt:'2026-10-08T00:00:00+08:00',retrievedAt:'2026-10-12T10:00:00Z',metrics:{views:null,likes:null,comments:null,saves:null}}
async function enterSearchCreation() {
  vi.mocked(mvpApi.searchDiscovery).mockResolvedValue({runId:'live-run',output:{posts:[referencePost,{...referencePost,title:'定制与模板',rawBody:'可读取的原始正文',url:'https://www.xiaohongshu.com/explore/second'}],notices:[],selectedSource:'xiaohongshu-public',researchFallback:false,excludedUnknownTime:0}})
  await screen.findByText('我的通道 · chosen-model'); fireEvent.click(screen.getByRole('button',{name:'市场研究'})); fireEvent.click(screen.getByRole('radio',{name:'选题采集'})); fireEvent.change(screen.getByLabelText('采集主题'),{target:{value:'APP定制'}}); fireEvent.click(screen.getByRole('button',{name:'搜索真实帖子'})); await screen.findByText('定制与模板')
  fireEvent.click(screen.getByRole('checkbox',{name:'选择 APP功能准备'})); fireEvent.click(screen.getByRole('checkbox',{name:'选择 定制与模板'})); fireEvent.click(screen.getByRole('button',{name:'根据选题 AI 创作（2）'}))
}
beforeEach(() => {
  dismissToast(); vi.clearAllMocks(); saved = []
  vi.mocked(mvpApi.listDiscoverySelections).mockResolvedValue([])
  vi.mocked(mvpApi.status).mockResolvedValue(config)
  vi.mocked(mvpApi.generate).mockResolvedValue(structuredClone(posts))
  vi.mocked(mvpApi.list).mockImplementation(async () => structuredClone(saved))
  vi.mocked(mvpApi.save).mockImplementation(async draft => { saved = [...saved.filter(p => p.id !== draft.id), draft]; return draft })
  vi.mocked(mvpApi.delete).mockImplementation(async id => { saved = saved.filter(p => p.id !== id) })
  vi.mocked(mvpApi.openFolder).mockResolvedValue(undefined)
})
async function generate() {
  await screen.findByText('我的通道 · chosen-model')
  fireEvent.change(screen.getByLabelText('创作主题'), { target: { value: 'APP定制' } })
  fireEvent.click(screen.getByRole('button', { name: '生成帖子' }))
  await screen.findByDisplayValue('开发角度1')
}
describe('MVP acceptance workflow', () => {
  it('v1.2 search → confirmed creation → two independent edits → existing library → restart → delete retains the other post and both sources',async()=>{
    vi.mocked(mvpApi.generate).mockImplementation(async input=>posts.map((p,i)=>({...p,titleOptions:[p.title,`备选${i}`],referenceContext:input.referenceContext})))
    const view=render(<MvpApp />); await enterSearchCreation(); fireEvent.click(screen.getByRole('button',{name:'开始 AI 创作'})); expect(mvpApi.generate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button',{name:'确认创作'})); await screen.findAllByLabelText('备选标题')
    expect(mvpApi.generate).toHaveBeenCalledOnce(); const request=vi.mocked(mvpApi.generate).mock.calls[0]![0]; expect(request.confirmed).toBe(true)
    const references=JSON.parse(request.referenceContext!) as TopicReference[]; expect(references).toHaveLength(2); expect(references[0]!.post).toEqual(referencePost); expect(references[1]!.post.rawBody).toBe('可读取的原始正文')
    for (let i=0;i<2;i++) {
      if (i) fireEvent.click(screen.getByRole('button',{name:'下一篇'}))
      const editor=within(screen.getByRole('button',{name:'保存草稿'}).closest('article')!)
      fireEvent.change(editor.getByLabelText('标题'),{target:{value:`编辑后标题${i}`}}); fireEvent.change(editor.getByLabelText('正文'),{target:{value:`编辑后正文${i}`}}); fireEvent.change(editor.getByLabelText('标签'),{target:{value:`#编辑${i}`}}); fireEvent.click(editor.getByRole('button',{name:'保存草稿'})); await waitFor(()=>expect(saved).toHaveLength(i+1)); await waitFor(()=>expect(editor.getByRole('button',{name:'保存草稿'})).toBeEnabled())
    }
    fireEvent.click(screen.getByRole('button',{name:'内容库'})); fireEvent.click(await screen.findByRole('button',{name:'编辑后标题0'})); expect(screen.getByLabelText('正文')).toHaveValue('编辑后正文0'); expect(screen.getByLabelText('标签')).toHaveValue('#编辑0')
    expect(screen.getByText('参考选题来源（2）')).toBeInTheDocument(); expect(saved[0]!.referenceContext).toBe(request.referenceContext)
    view.unmount(); render(<MvpApp />); fireEvent.click(screen.getByRole('button',{name:'内容库'})); fireEvent.click(await screen.findByRole('button',{name:'编辑后标题1'})); expect(screen.getByLabelText('正文')).toHaveValue('编辑后正文1'); expect(screen.getByText('参考选题来源（2）')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button',{name:'删除草稿'})); fireEvent.click(screen.getByRole('button',{name:'确认删除'})); await waitFor(()=>expect(saved).toHaveLength(1)); expect(saved[0]!.title).toBe('编辑后标题0'); expect(saved[0]!.referenceContext).toBe(request.referenceContext)
  }, 15000)
  it('v1.2 confirmation cancellation, repeated clicks, timeout and single-post regeneration preserve edited content',async()=>{
    const view=render(<MvpApp />); await enterSearchCreation(); fireEvent.click(screen.getByRole('button',{name:'开始 AI 创作'})); fireEvent.click(screen.getByRole('button',{name:'取消'})); expect(mvpApi.generate).not.toHaveBeenCalled()
    let finish!:(posts:Draft[])=>void; vi.mocked(mvpApi.generate).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
    fireEvent.click(screen.getByRole('button',{name:'开始 AI 创作'})); const confirm=screen.getByRole('button',{name:'确认创作'}); fireEvent.click(confirm); fireEvent.click(confirm); expect(mvpApi.generate).toHaveBeenCalledOnce()
    const context=vi.mocked(mvpApi.generate).mock.calls[0]![0].referenceContext; await act(async()=>finish(posts.map(p=>({...p,referenceContext:context,titleOptions:[p.title,p.title+'备选']}))))
    fireEvent.change(screen.getAllByLabelText('正文')[0]!,{target:{value:'未保存的精修正文'}}); vi.mocked(mvpApi.generate).mockRejectedValueOnce({code:'TIMEOUT'})
    fireEvent.click(screen.getAllByRole('button',{name:'重新生成这篇'})[0]!); fireEvent.click(screen.getByRole('button',{name:'确认生成'})); expect(await screen.findByRole('alert')).toHaveTextContent('超时'); expect(screen.getAllByLabelText('正文')[0]).toHaveValue('未保存的精修正文'); expect(screen.getAllByLabelText('正文')[1]).toHaveValue(posts[1]!.body)
    vi.mocked(mvpApi.generate).mockResolvedValueOnce([{...posts[0]!,title:'重新创作',referenceContext:context}]); fireEvent.click(screen.getAllByRole('button',{name:'重新生成这篇'})[0]!); fireEvent.click(screen.getByRole('button',{name:'确认生成'})); await screen.findByDisplayValue('重新创作'); expect(mvpApi.generate).toHaveBeenLastCalledWith(expect.objectContaining({count:1,referenceContext:context,confirmed:true})); expect(screen.getAllByLabelText('正文')[1]).toHaveValue(posts[1]!.body); view.unmount()
  },15000)
  it('v1.2 carries two saved real references into the existing text generation flow', async () => {
    const reference = { title: '真实参考选题', summary: '可读取摘要', rawBody: null, url: 'https://www.xiaohongshu.com/explore/ref-1', source: 'www.xiaohongshu.com', platform: 'xiaohongshu', publishedAt: null, publishedLabel: '3天前', retrievedAt: '2026-10-12T10:00:00Z', metrics: { views: null, likes: null, comments: null, saves: null }, timeStatus: 'within' }
    vi.mocked(mvpApi.listDiscoverySelections).mockResolvedValue([{ id: 'saved-1', runId: 'run', postIndex:0, post: reference, createdAt: '2026-10-12T10:01:00Z' }, { id: 'saved-2', runId: 'run', postIndex:1, post: { ...reference, title: '第二个参考选题', url: 'https://www.xiaohongshu.com/explore/ref-2' }, createdAt: '2026-10-12T10:02:00Z' }] as never)
    render(<MvpApp />); fireEvent.click(screen.getByRole('button', { name: '市场研究' })); fireEvent.click(screen.getByRole('radio', { name: '选题采集' })); fireEvent.click(await screen.findByRole('tab', { name: /已保存选题/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: '选择已保存 真实参考选题' })); fireEvent.click(screen.getByRole('checkbox', { name: '选择已保存 第二个参考选题' }))
    fireEvent.click(screen.getByRole('button', { name: '根据选题 AI 创作（2）' }))
    expect(await screen.findByDisplayValue('真实参考选题')).toBeInTheDocument()
    expect(screen.getAllByText('该参考选题暂无可读取正文，将基于标题与主题创作。').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: '开始 AI 创作' }))
    expect(mvpApi.generate).not.toHaveBeenCalled(); fireEvent.click(screen.getByRole('button', {name:'确认创作'}))
    await waitFor(() => expect(mvpApi.generate).toHaveBeenCalledWith(expect.objectContaining({ topic: '真实参考选题', platform: 'xiaohongshu', count: 2, referenceContext: expect.stringContaining('第二个参考选题') })))
  })

  it('v1.2 shows model title alternatives and keeps reference provenance on saved drafts', async () => {
    const generated = [{ ...posts[0]!, title: '标题 A', titleOptions: ['标题 A', '标题 B'], referenceContext: '标题：真实选题\n正文：未读取到' }, { ...posts[1]!, titleOptions: ['标题 C', '标题 D'], referenceContext: '标题：真实选题' }]
    vi.mocked(mvpApi.generate).mockResolvedValue(generated)
    render(<MvpApp />); await screen.findByText('我的通道 · chosen-model'); fireEvent.change(screen.getByLabelText('创作主题'), { target: { value: 'APP定制' } }); fireEvent.click(screen.getByRole('button', { name: '生成帖子' })); await waitFor(() => expect(screen.getAllByDisplayValue('标题 A').length).toBeGreaterThan(0))
    await selectOption(screen.getAllByRole('combobox', { name: '备选标题' })[0]!, '标题 B'); expect(screen.getAllByLabelText('标题')[0]).toHaveValue('标题 B')
    fireEvent.click(screen.getAllByRole('button', { name: '保存草稿' })[0]!); await waitFor(() => expect(mvpApi.save).toHaveBeenCalledWith(expect.objectContaining({ title: '标题 B', referenceContext: expect.stringContaining('真实选题'), titleOptions: ['标题 A', '标题 B'] })))
  })

  it('A: zero configuration offers Settings and never generates', async () => {
    vi.mocked(mvpApi.status).mockResolvedValue(null)
    render(<MvpApp />)
    expect(await screen.findByText('先添加一个 AI 通道，再开始创作。')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '生成帖子' })).toBeDisabled()
    expect(mvpApi.generate).not.toHaveBeenCalled()
    const nav = within(screen.getByRole('navigation', {name:'主导航'}))
    expect(nav.getAllByRole('button').map(button => button.getAttribute('aria-label'))).toEqual([
      '自媒体平台运营', '市场研究', '内容创作', '智枢 AI 助手',
      'Image Studio', '内容库', 'Credits 钱包', '账户设置'
    ])
    fireEvent.click(nav.getByRole('button', { name: '自媒体平台运营' }))
    const header = within(screen.getByRole('heading', { level: 1 }))
    fireEvent.click(header.getByRole('button', { name: '闲鱼运营' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '小红书运营' }))
    expect(header.getByRole('button', { name: '小红书运营' })).toBeInTheDocument()
  })
  it.each(['闲鱼', '抖音'])('keeps %s selected from topics through publishing and back', async name => {
    render(<MvpApp />)
    fireEvent.click(screen.getByRole('button', { name: '自媒体平台运营' }))
    if (name === '抖音') {
      fireEvent.click(screen.getByRole('button', { name: '闲鱼运营' }))
      fireEvent.click(await screen.findByRole('menuitem', { name: '抖音运营' }))
    }
    fireEvent.click(screen.getByText('智能发布'))
    expect(await screen.findByText(`请先登录「${name}」并确认`)).toBeInTheDocument()
    for (const platform of ['小红书', '闲鱼', '抖音']) {
      expect(screen.getByRole('button', { name: `登录${platform}官网` })).toBeInTheDocument()
    }
    fireEvent.click(screen.getByText('热门选题'))
    expect(screen.getByRole('button', { name: `${name}运营` })).toBeInTheDocument()
  })
  it('F–L: edits and saves two independent posts, reopens, updates, confirms deletion and reopens again', async () => {
    const first = render(<MvpApp />); await generate()
    expect(mvpApi.generate).toHaveBeenCalledWith({ topic: 'APP定制', platform: 'xiaohongshu', count: 2, style: '专业' })
    fireEvent.change(screen.getByDisplayValue('开发角度1'), { target: { value: '我编辑的标题' } })
    for (let index=0; index<2; index++) {
      if (index) fireEvent.click(screen.getByRole('button', { name: '下一篇' }))
      const button = screen.getByRole('button', { name: '保存草稿' })
      await waitFor(() => expect(button).toBeEnabled())
      fireEvent.click(button)
      await waitFor(() => expect(button).toBeEnabled())
    }
    await waitFor(() => expect(saved).toHaveLength(2)); first.unmount()
    const reopened = render(<MvpApp />)
    fireEvent.click(screen.getByRole('button', { name: '内容库' }))
    fireEvent.click(await screen.findByRole('button', { name: '我编辑的标题' }))
    fireEvent.change(screen.getByDisplayValue('我编辑的标题'), { target: { value: '再次修改' } })
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
    await waitFor(() => expect(saved.find(p => p.id === 'draft-1')?.title).toBe('再次修改'))
    fireEvent.click(screen.getByRole('button', { name: '删除草稿' }))
    expect(mvpApi.delete).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认删除' }))
    await waitFor(() => expect(saved.map(p => p.id)).toEqual(['draft-2'])); reopened.unmount()
    render(<MvpApp />); fireEvent.click(screen.getByRole('button', { name: '内容库' }))
    expect(await screen.findByRole('button', { name: '开发角度2' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '再次修改' })).not.toBeInTheDocument()
  }, 15000) // Includes three app mounts and the full create/edit/delete persistence workflow.
  it.each(['TIMEOUT', 'UNAUTHORIZED', 'SERVER_ERROR'])('D/E: %s yields an understandable error without fake output', async code => {
    vi.mocked(mvpApi.generate).mockRejectedValue({ code })
    render(<MvpApp />); await screen.findByText('我的通道 · chosen-model')
    fireEvent.change(screen.getByLabelText('创作主题'), { target: { value: '任意中文主题' } })
    fireEvent.click(screen.getByRole('button', { name: '生成帖子' }))
    expect(await screen.findByRole('alert')).not.toHaveTextContent(code)
    expect(screen.queryByRole('button', { name: '保存草稿' })).not.toBeInTheDocument()
  })
  it('M: Xianyu uses service description, selling points and keywords', async () => {
    vi.mocked(mvpApi.generate).mockResolvedValue(posts.map(p => ({ ...p, platform: 'xianyu', sellingPoints: '按阶段确认需求' })))
    render(<MvpApp />); await screen.findByText('我的通道 · chosen-model')
    await selectOption(screen.getByLabelText('平台'), '闲鱼')
    fireEvent.change(screen.getByLabelText('创作主题'), { target: { value: '软件定制' } })
    fireEvent.click(screen.getByRole('button', { name: '生成帖子' }))
    expect(await screen.findAllByLabelText('商品 / 服务描述')).toHaveLength(2)
    expect(screen.getAllByLabelText('卖点')).toHaveLength(2)
    expect(screen.getAllByLabelText('关键词')).toHaveLength(2)
  })
  it('regenerates only the selected post after confirmation', async () => {
    render(<MvpApp />); await generate()
    fireEvent.click(screen.getByRole('button', { name: '下一篇' }))
    fireEvent.click(screen.getByRole('button', { name: '重新生成这篇' }))
    expect(mvpApi.generate).toHaveBeenCalledTimes(1)
    vi.mocked(mvpApi.generate).mockResolvedValue([{ ...posts[1]!, title: '重新生成的角度' }])
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认生成' }))
    expect(await screen.findByDisplayValue('重新生成的角度')).toBeInTheDocument()
    expect(screen.getByDisplayValue('开发角度1')).toBeInTheDocument()
    expect(mvpApi.generate).toHaveBeenLastCalledWith(expect.objectContaining({ count: 1 }))
  })
  it('B/N/O: saves configuration without claiming verification, confirms fee before API test, opens local folder', async () => {
    vi.mocked(mvpApi.status).mockResolvedValue(null)
    vi.mocked(mvpApi.saveConfig).mockResolvedValue(config)
    vi.mocked(mvpApi.testText).mockResolvedValue('连接测试成功')
    render(<MvpApp />); fireEvent.click(screen.getByRole('button', { name: '账户设置' }))
    await screen.findByText('保存配置不会发起 API 请求。')
    fireEvent.change(screen.getByLabelText('通道名称'), { target: { value: '我的通道' } })
    fireEvent.change(screen.getByLabelText('接口地址'), { target: { value: 'https://example.org/v1' } })
    fireEvent.change(screen.getByLabelText('API 密钥'), { target: { value: 'test-only-secret' } })
    fireEvent.change(screen.getByLabelText('模型名称'), { target: { value: 'chosen-model' } })
    fireEvent.click(screen.getByRole('button', { name: '保存配置' }))
    expect(await screen.findByText('配置已保存，尚未验证文本 API。')).toBeInTheDocument()
    expect(mvpApi.testText).not.toHaveBeenCalled()
    expect(screen.getByLabelText('API 密钥')).toHaveValue('')
    fireEvent.click(screen.getByRole('button', { name: '测试文本 API' }))
    expect(mvpApi.testText).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认测试' }))
    await waitFor(() => expect(mvpApi.testText).toHaveBeenCalledOnce())
    fireEvent.click(screen.getByRole('button', { name: '打开数据文件夹' }))
    await waitFor(() => expect(mvpApi.openFolder).toHaveBeenCalledOnce())
  })
})


it('activates the bounded conversation viewport only on the image chat page', async () => {
  render(<MvpApp />)
  await screen.findByText('我的通道 · chosen-model')
  fireEvent.click(screen.getByRole('button', { name: '智枢 AI 助手' }))
  expect(screen.getByRole('main')).toHaveClass('conversation-content')
  fireEvent.click(screen.getByRole('button', { name: '内容创作' }))
  expect(screen.getByRole('main')).not.toHaveClass('conversation-content')
})

it('exposes the commercial center as a first-level navigation page', async () => {
  render(<MvpApp />)
  await screen.findByText('我的通道 · chosen-model')
  const entry = screen.getByRole('button', { name: 'Credits 钱包' })
  expect(entry).not.toHaveAttribute('aria-current', 'page')
  fireEvent.click(entry)
  expect(entry).toHaveAttribute('aria-current', 'page')
  expect(await screen.findByRole('region', { name: '订阅与 AI 额度' })).toBeInTheDocument()
  expect(screen.getByText('计费服务尚未配置。')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '充值暂未开放' })).toBeDisabled()
})

it('refreshes failed verification state and explains invalid model IDs without another request', async () => {
  vi.mocked(mvpApi.testText).mockRejectedValue({ code: 'INVALID_MODEL_ID' })
  render(<MvpApp />)
  await screen.findByText('我的通道 · chosen-model')
  fireEvent.click(screen.getByRole('button', { name: '账户设置' }))
  fireEvent.click(screen.getByRole('button', { name: '测试文本 API' }))
  vi.mocked(mvpApi.status).mockResolvedValue({ ...config, lastTest: '失败 · 测试时间' })
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认测试' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('模型名称只能填写一个准确的模型 ID')
  expect(screen.getByText(/最近测试：失败/)).toBeInTheDocument()
  expect(mvpApi.testText).toHaveBeenCalledOnce()
})

it('keeps edited results after a platform request times out, then generates again with the correct platform', async () => {
  render(<MvpApp />)
  await generate()
  fireEvent.change(screen.getByDisplayValue('开发角度1'), { target: { value: '未保存的编辑' } })
  await selectOption(screen.getByLabelText('平台'), '闲鱼')
  vi.mocked(mvpApi.generate).mockRejectedValueOnce({ code: 'TIMEOUT' })
  fireEvent.click(screen.getByRole('button', { name: '生成帖子' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('超时')
  expect(screen.getByDisplayValue('未保存的编辑')).toBeInTheDocument()
  expect(screen.getByDisplayValue('开发角度2')).toBeInTheDocument()
  expect(mvpApi.generate).toHaveBeenLastCalledWith(expect.objectContaining({ platform: 'xianyu' }))
  expect(mvpApi.generate).toHaveBeenCalledTimes(2)
  await selectOption(screen.getByLabelText('平台'), '小红书')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '生成帖子' }))
  expect(await screen.findByDisplayValue('开发角度1')).toBeInTheDocument()
  expect(mvpApi.generate).toHaveBeenLastCalledWith(expect.objectContaining({ platform: 'xiaohongshu' }))
  expect(mvpApi.generate).toHaveBeenCalledTimes(3)
  vi.mocked(mvpApi.generate).mockResolvedValueOnce(posts.map(p => ({ ...p, platform: 'xianyu', sellingPoints: '按阶段验收' })))
  await selectOption(screen.getByLabelText('平台'), '闲鱼')
  fireEvent.click(screen.getByRole('button', { name: '生成帖子' }))
  expect(await screen.findAllByLabelText('卖点')).toHaveLength(2)
  expect(screen.queryByLabelText('正文')).not.toBeInTheDocument()
  expect(mvpApi.generate).toHaveBeenCalledTimes(4)
})


it('connecting the test wallet does not replace the saved text API; managed creation is explicit and never falls back',async()=>{
 const snapshot={status:'connected_test',testMode:true,email:'isolated@example.test',requestScope:'a'.repeat(64),credits:{available:100,frozen:0,consumed:0,expiringSoon:0},subscription:{status:'none'},catalog:{products:[],pricing:[{operation:'copywriting',version:'fixture-v1',reserve:10,successCharge:10}]},ledger:{entries:[]},orders:{entries:[]},lottery:{available:false,prizes:[],drawsRemaining:0},lotteryHistory:{entries:[]},tasks:{entries:[]}};
 vi.mocked(invoke).mockImplementation(async(command,args)=>command==='billing_status'?{status:'connected_test',testMode:true}:command==='billing_snapshot'?snapshot:command==='billing_wallet_request'&&(args as {input?:{action?:string}})?.input?.action==='quote'?{operation:'copywriting',...quoteFields(10),enabled:true,source:'ledger',availableCredits:100,reserve:10,blockedReason:null,ruleVersion:'fixture-v1'}:undefined);
 try {
  render(<MvpApp/>);await generate();
  expect(mvpApi.generate).toHaveBeenLastCalledWith(expect.objectContaining({topic:'APP定制'}));
  expect(screen.queryByText('账户 AI 服务 · 测试环境')).not.toBeInTheDocument();
  await selectOption(screen.getByLabelText('创作服务'),'账户 AI 服务');
  expect(screen.getByText('账户 AI 服务 · 测试环境')).toBeInTheDocument();
  vi.mocked(mvpApi.generate).mockRejectedValueOnce({code:'BILLING_NETWORK',detail:'测试计费连接失败'});
  await waitFor(()=>expect(screen.getByRole('button',{name:'生成帖子'})).toBeEnabled(),{timeout:5000});
  fireEvent.click(screen.getByRole('button',{name:'生成帖子'}));
  await screen.findByRole('alert');
  expect(mvpApi.generate).toHaveBeenLastCalledWith(expect.objectContaining({topic:'APP定制'}),true,quoteFields(10).quoteId);
  expect(mvpApi.generate).toHaveBeenCalledTimes(2);
  expect(screen.getByDisplayValue('开发角度1')).toBeInTheDocument();
  await selectOption(screen.getByLabelText('创作服务'),'已配置的文本 API');
  fireEvent.click(screen.getByRole('button',{name:'生成帖子'}));
  await waitFor(()=>expect(mvpApi.generate).toHaveBeenCalledTimes(3));
  expect(mvpApi.generate).toHaveBeenLastCalledWith(expect.objectContaining({topic:'APP定制'}));
 } finally {
  vi.mocked(invoke).mockImplementation(async(command)=>command==='billing_status'?{status:'not_configured',balance:null,paymentsEnabled:false}:undefined);
 }
});
it('blocks managed desktop copywriting with zero mvp_generate IPC when quote fails or returns insufficient credits',async()=>{
 const snapshot={status:'connected_cloud',testMode:false,email:'cloud@example.test',requestScope:'b'.repeat(64),credits:{available:5,frozen:0,consumed:0,expiringSoon:0},subscription:{status:'none'},catalog:{products:[],pricing:[{operation:'copywriting',version:'v1',reserve:13}]},taskAccess:{copywriting:{operation:'copywriting',enabled:true,source:'hosted',availableCredits:5,reserve:null,blockedReason:null,ruleVersion:'v1'}},ledger:{entries:[]},orders:{entries:[]},lottery:{available:false,prizes:[],drawsRemaining:0},lotteryHistory:{entries:[]},tasks:{entries:[]}};
 vi.mocked(invoke).mockImplementation(async(command,args)=>{
  if(command==='billing_status')return {status:'connected_cloud',testMode:false};
  if(command==='billing_snapshot')return snapshot;
  if(command==='billing_wallet_request'&&(args as {input?:{action?:string}})?.input?.action==='quote')throw {httpStatus:503,detail:'unavailable'};
  return undefined;
 });
 try {
  render(<MvpApp/>);
  await selectOption(screen.getByLabelText('创作服务'),'账户 AI 服务');
  fireEvent.change(screen.getByLabelText('创作主题'),{target:{value:'轻奢女包测评'}});
  await screen.findByText(/额度核验服务暂不可用/);
  expect(screen.getByRole('button',{name:'生成帖子'})).toBeDisabled();
  expect(mvpApi.generate).not.toHaveBeenCalled();
 } finally {
  vi.mocked(invoke).mockImplementation(async(command)=>command==='billing_status'?{status:'not_configured',balance:null,paymentsEnabled:false}:undefined);
 }
});

it('V2 adds three working navigation destinations and returns to existing creation',async()=>{
 vi.mocked(invoke).mockImplementation(async(command)=>{if(command==='billing_status')return {status:'not_configured',balance:null};throw new Error('Not connected')});
 render(<MvpApp/>);await screen.findByText('我的通道 · chosen-model');
 fireEvent.click(screen.getByRole('button',{name:'自媒体平台运营'}));
 fireEvent.click(screen.getByRole('radio',{name:'智能发布'}));
 const research = screen.getByRole('button',{name:'市场研究'});
 fireEvent.click(research);
 expect(await screen.findByRole('heading',{name:'深度检索',level:1})).toBeInTheDocument();
 fireEvent.click(screen.getByRole('radio',{name:'选题采集'}));
 expect(await screen.findByRole('heading',{name:'选题采集',level:1})).toBeInTheDocument();
 expect(research).toHaveAttribute('aria-current','page');
 fireEvent.click(screen.getByRole('button',{name:'内容创作'}));expect(screen.getByLabelText('创作主题')).toBeInTheDocument()
})
