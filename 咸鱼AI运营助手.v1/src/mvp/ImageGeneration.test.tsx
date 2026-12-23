import ChannelImageSettings from './ChannelImageSettings'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ImageGeneration from './ImageGeneration'
import Editor from './DraftEditor'
import Toast from './ToastViewport'
import { dismissToast, notify } from './toast'
import { libraryApi, libraryError, type LibraryImage } from './libraryApi'
import type { Draft } from './api'
vi.mock('./libraryApi', async () => { const actual = await vi.importActual<typeof import('./libraryApi')>('./libraryApi'); return { ...actual, libraryApi: { images: vi.fn(async()=>[]), imageCapability: vi.fn(), generateImage: vi.fn(), saveImageConfig: vi.fn() } } })
const capability = { available: true, channelId: 'unified', channelName: '我的通道', model: 'explicit-image', message: '本轮尚未验证真实生图', configToken: 'confirmed-config' }
beforeEach(() => { vi.clearAllMocks(); dismissToast(); vi.mocked(libraryApi.imageCapability).mockResolvedValue(capability) })
afterEach(() => { cleanup(); dismissToast(); vi.useRealTimers() })
describe('draft image flow', () => {
  it('regenerates from the edited prompt using the original aspect, with unsupported reference/edit actions disabled', async () => {
    vi.mocked(libraryApi.imageCapability).mockResolvedValue({...capability,supportsReferenceInput:false,supportsImageEdit:false,config:{endpoint:'https://api.daseinai.xyz/images/generations',protocol:'images',model:'gpt-image-2',hostModel:'',preferences:{count:2,aspect:'4:3'}}})
    vi.mocked(libraryApi.generateImage).mockResolvedValue([])
    const view=render(<ImageGeneration draftId="draft-new" parentId="original-image" initialAspect="9:16" prompt="原提示词" onGenerated={vi.fn()}/>)
    await act(async()=>{})
    expect(screen.getByRole('button',{name:'参考当前图风格再生成'})).toBeDisabled()
    expect(screen.getByRole('button',{name:'编辑当前图片'})).toBeDisabled()
    view.rerender(<ImageGeneration draftId="draft-new" parentId="original-image" initialAspect="9:16" prompt="把这张照片的红色衣服改为白色蕾丝吊带裙" onGenerated={vi.fn()}/>)
    fireEvent.click(screen.getByRole('button',{name:'重新生成（仅按提示词）'}))
    expect(await screen.findByRole('dialog')).toHaveTextContent('比例 9:16')
    fireEvent.click(screen.getByRole('button',{name:'确认费用并生成 1 张'}))
    await waitFor(()=>expect(libraryApi.generateImage).toHaveBeenCalledOnce())
    expect(libraryApi.generateImage).toHaveBeenCalledWith(expect.objectContaining({prompt:'把这张照片的红色衣服改为白色蕾丝吊带裙',options:{action:'regenerate_from_prompt',parentId:'original-image',count:1,aspect:'9:16',referenceIds:[],edit:false,allowWithoutReferences:true}}))
  })
  it('requires explicit consent, sends exactly one request, keeps loading and does not retry errors', async () => {
    let fail!: (error: unknown) => void
    vi.mocked(libraryApi.generateImage).mockImplementation(() => new Promise((_resolve, reject) => { fail = reject }))
    const onGenerated = vi.fn()
    render(<><ImageGeneration draftId="draft1" prompt="用户精修的配图提示词" onGenerated={onGenerated}/><Toast/></>)
    await waitFor(()=>expect(libraryApi.imageCapability).toHaveBeenCalled()); await act(async()=>{}); fireEvent.click(screen.getByRole('button', { name: 'AI 生成配图' }))
    expect(libraryApi.generateImage).not.toHaveBeenCalled()
    expect(await screen.findByRole('dialog')).toHaveTextContent('可能产生费用')
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(libraryApi.generateImage).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'AI 生成配图' }))
    const confirm = await screen.findByRole('button', { name: '确认费用并生成 1 张' })
    fireEvent.click(confirm); fireEvent.click(confirm)
    expect(libraryApi.generateImage).toHaveBeenCalledTimes(1)
    expect(libraryApi.generateImage).toHaveBeenCalledWith({ draftId: 'draft1', channelId: 'unified', model: 'explicit-image', prompt: '用户精修的配图提示词', confirmed: true, configToken: 'confirmed-config', options:{action:'generate_from_prompt',count:1,aspect:'1:1',referenceIds:[],allowWithoutReferences:true,edit:false} })
    expect(screen.getByRole('status')).toHaveTextContent('配图生成中')
    await act(async () => fail({ code: 'UPSTREAM_ACCESS_FORBIDDEN' }))
    expect(screen.getByRole('alert')).toHaveTextContent('上游服务暂不可用')
    expect(screen.getByRole('alert')).not.toHaveTextContent('UPSTREAM_ACCESS_FORBIDDEN')
    expect(onGenerated).not.toHaveBeenCalled(); expect(libraryApi.generateImage).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'AI 生成配图' })).toBeEnabled()
  })
  it('shows the sanitized HTTP 400 reason and releases only the failed regeneration target without saving or retrying', async () => {
    const reason='这是模拟服务商错误：该请求不符合上游参数约束，请检查请求参数后再手动尝试。'
    vi.mocked(libraryApi.generateImage).mockRejectedValue({code:'API_ERROR',httpStatus:400,providerError:{message:reason,code:'invalid_request',errorType:'parameter_error',param:'size',detailsAvailable:true},diagnostic:'private-backend-only'})
    const onGenerated=vi.fn()
    render(<><ImageGeneration draftId="http400-draft" parentId="http400-image" initialAspect="9:16" prompt="把这张照片的红色衣服改为白色蕾丝吊带裙" onGenerated={onGenerated}/><Toast/></>)
    await act(async()=>{})
    fireEvent.click(screen.getByRole('button',{name:'重新生成（仅按提示词）'}))
    fireEvent.click(await screen.findByRole('button',{name:'确认费用并生成 1 张'}))
    const alert=await screen.findByRole('alert')
    expect(alert).toHaveTextContent(reason)
    expect(alert).toHaveTextContent('HTTP 400')
    expect(alert).toHaveTextContent('invalid_request / parameter_error / size')
    expect(alert).not.toHaveTextContent('private-backend-only')
    expect(libraryApi.generateImage).toHaveBeenCalledOnce()
    expect(onGenerated).not.toHaveBeenCalled()
    expect(screen.getByRole('button',{name:'重新生成（仅按提示词）'})).toBeEnabled()
    expect(screen.queryByText('配图生成中，关闭预览后仍会继续…')).not.toBeInTheDocument()
  })
  it('explains an observed upstream text reply without changing the prompt or claiming image editing',()=>{
    const message='请上传需要修改的原始照片，我就可以将红色衣服改为白色蕾丝吊带裙，并保持人物面容、姿势、背景和光线不变，输出尺寸为 864×1536 像素。'
    const displayed=libraryError({code:'IMAGE_TEXT_REPLY',httpStatus:400,providerError:{message,code:'upstream_text_reply',errorType:'invalid_request_error',detailsAvailable:true}})
    expect(displayed).toContain('服务商返回了文字回复，没有生成图片')
    expect(displayed).toContain('不会发送原图')
    expect(displayed).toContain('请描述完整画面')
    expect(displayed).toContain(message)
    expect(displayed).toContain('未自动重试')
    expect(libraryApi.generateImage).not.toHaveBeenCalled()
  })
  it('reports insufficient evidence when the provider supplies no usable error detail',()=>{
    expect(libraryError({code:'API_ERROR',httpStatus:400,providerError:{message:'',detailsAvailable:false},detail:'DO-NOT-DISPLAY'})).toContain('诊断信息不足以确定根因')
    expect(libraryError({code:'API_ERROR',httpStatus:400,providerError:{message:'',detailsAvailable:false},detail:'DO-NOT-DISPLAY'})).not.toContain('DO-NOT-DISPLAY')
  })
  it('uses returned managed assets only after a successful request', async () => {
    const images: LibraryImage[] = [{id:'image1',name:'配图.png',createdAt:'2026-10-12',sizeBytes:100,missing:false,draftIds:['draft1']}]
    vi.mocked(libraryApi.generateImage).mockResolvedValue(images)
    const onGenerated = vi.fn()
    render(<><ImageGeneration draftId="draft1" prompt="青绿色的科技背景" onGenerated={onGenerated}/><Toast/></>)
    await waitFor(()=>expect(libraryApi.imageCapability).toHaveBeenCalled()); await act(async()=>{}); fireEvent.click(screen.getByRole('button', { name: 'AI 生成配图' })); fireEvent.click(await screen.findByRole('button', { name: '确认费用并生成 1 张' }))
    await waitFor(() => expect(onGenerated).toHaveBeenCalledWith(images))
    expect(screen.getByRole('status')).toHaveTextContent('已生成 1 张配图')
  })
  it('leaves local images available when capability is unavailable', async () => {
    vi.mocked(libraryApi.imageCapability).mockResolvedValue({...capability,available:false,message:'当前统一通道尚未配置可用的图片能力，可继续管理本地图片。'})
    render(<ImageGeneration draftId="draft1" prompt="原有提示词" onGenerated={vi.fn()}/>)
    await screen.findByText(/当前未配置可用图片模型/)
    fireEvent.click(screen.getByRole('button', {name:'AI 生成配图'}))
    expect(libraryApi.generateImage).not.toHaveBeenCalled()
  })
  it('builds editable prompts from actual text without calling an API', () => {
    const draft: Draft = {id:'d',platform:'xiaohongshu',topic:'APP定制',title:'验收需求清单',body:'约定功能清单、交付物及每一阶段的验收方式。',tags:'#APP定制',imageSuggestion:'',sellingPoints:'',createdAt:'',updatedAt:''}
    const change = vi.fn()
    const view = render(<Editor draft={draft} onChange={change} onSave={vi.fn()} busy={false}/>)
    fireEvent.click(screen.getByRole('button',{name:'从正文整理配图提示词'}))
    const edited = change.mock.calls[0]![0] as Draft
    expect(edited.imageSuggestion).toContain(draft.body)
    view.rerender(<Editor draft={edited} onChange={change} onSave={vi.fn()} busy={false}/>)
    fireEvent.change(screen.getByLabelText('配图建议 / AI 生图提示词'), { target: {value:'用户选择的画面与构图'} })
    expect(change).toHaveBeenLastCalledWith({...edited,imageSuggestion:'用户选择的画面与构图'})
    expect(libraryApi.generateImage).not.toHaveBeenCalled()
  })
  it('supplements the existing channel without re-entering credentials or making a paid call', async () => {
    vi.mocked(libraryApi.imageCapability).mockResolvedValue({...capability,available:false})
    vi.mocked(libraryApi.saveImageConfig).mockResolvedValue({...capability,configToken:'saved-settings'})
    render(<><ChannelImageSettings/><Toast/></>)
    fireEvent.change(await screen.findByLabelText('图片接口完整地址'),{target:{value:'https://provider.example/api/images'}})
    fireEvent.change(screen.getByLabelText('图片模型'),{target:{value:'supported-image-model'}})
    expect(screen.queryByLabelText(/密钥/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button',{name:'保存图片配置'}))
    await screen.findByText('图片配置已保存，未调用付费接口')
    expect(libraryApi.saveImageConfig).toHaveBeenCalledWith('unified',{endpoint:'https://provider.example/api/images',model:'supported-image-model',protocol:'images',hostModel:''})
    expect(libraryApi.generateImage).not.toHaveBeenCalled()
    expect(screen.queryByRole('button',{name:'AI 生成配图'})).not.toBeInTheDocument()
  })
  it.each([
    ['INVALID_API_KEY','凭据'],['BILLING_OR_QUOTA','额度不足'],['NETWORK_ERROR','无法连接'],['TIMEOUT','超时'],['INVALID_RESPONSE_FORMAT','响应格式'],['IMAGE_SAVE_FAILED','本地保存'],['IMAGE_CONFIGURATION_INVALID','图片接口地址'],['UPSTREAM_ACCESS_FORBIDDEN','上游服务'],
  ])('explains %s distinctly without exposing raw errors', (code, expected) => {
    expect(libraryError({code})).toContain(expected)
    expect(libraryError({code})).not.toContain(code)
  })
  it.each([
    ['BILLING_PENDING', undefined, '额度仍冻结'],
    ['BILLING_CONTENT_POLICY', undefined, '内容审核未通过'],
    ['BILLING_TASK_FAILED', undefined, '任务已失败'],
    ['BILLING_NETWORK', undefined, '结果未确认'],
    ['BILLING_IDENTITY_CHANGED', undefined, '原账户'],
    ['BILLING_REJECTED', 402, '本次未创建任务'],
    ['BILLING_REJECTED', 401, '登录已失效'],
    ['BILLING_REJECTED', 403, '权限'],
  ])('keeps account task %s/%s distinct from supplier quota errors', (code, httpStatus, expected) => {
    const text = libraryError({ code, httpStatus, detail: 'private-server-detail' })
    expect(text).toContain(expected)
    expect(text).not.toContain('图片通道余额')
    expect(text).not.toContain('private-server-detail')
  })
  it('deduplicates success for three seconds and auto-dismisses errors after 5.5s while keeping manual close', () => {
    vi.useFakeTimers(); render(<Toast/>)
    act(() => { notify('已保存'); notify('已保存') })
    expect(screen.getAllByRole('status')).toHaveLength(1)
    act(() => vi.advanceTimersByTime(2999))
    expect(screen.getByRole('status')).toHaveTextContent('已保存')
    act(() => vi.advanceTimersByTime(1))
    expect(screen.queryByRole('status')).toBeNull()
    act(() => notify('保存失败', 'error'))
    act(() => vi.advanceTimersByTime(5499))
    expect(screen.getByRole('alert')).toHaveTextContent('保存失败')
    fireEvent.click(screen.getByRole('button', {name: '关闭通知'}))
    expect(screen.queryByRole('alert')).toBeNull()
    act(() => notify('网络超时', 'error'))
    act(() => vi.advanceTimersByTime(5500))
    expect(screen.queryByRole('alert')).toBeNull()
  })
  it('releases queued outcomes after transient messages expire and auto-clears errors',()=>{
    vi.useFakeTimers()
    render(<Toast/>)
    act(()=>{
      notify('失败一','error')
      notify('失败二','error')
      notify('保存完成')
      notify('失败三','error')
      notify('导出完成')
    })
    expect(screen.getAllByRole('status')).toHaveLength(2)
    act(()=>vi.advanceTimersByTime(3000))
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getAllByRole('alert')).toHaveLength(3)
    act(()=>vi.advanceTimersByTime(5500))
    expect(screen.queryByRole('alert')).toBeNull()
  })
  it('keeps latest three visible and reveals prior failures after success expires', () => {
    vi.useFakeTimers()
    render(<Toast/>)
    act(() => {
      for (const message of ['失败一', '失败二', '失败三']) notify(message, 'error')
      notify('保存完成')
    })
    expect(screen.getByRole('status')).toHaveTextContent('保存完成')
    expect(screen.getAllByRole('alert')).toHaveLength(2)
    act(() => vi.advanceTimersByTime(3000))
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getAllByRole('alert')).toHaveLength(3)
  })
})
