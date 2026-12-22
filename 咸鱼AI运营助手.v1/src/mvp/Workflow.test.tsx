import {act,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import {beforeEach,describe,expect,it,vi} from 'vitest'
import {open} from '@tauri-apps/plugin-dialog'
import {invoke} from '@tauri-apps/api/core'
import MvpApp from './MvpApp'
import ImageLibrary from './ImageLibrary'
import ImageGeneration from './ImageGeneration'
import Toast from './ToastViewport'
import {dismissToast} from './toast'
import {selectOption} from '../test/selectOption'
import type {Draft} from './api'
import {runImageTask} from './imageTasks'
import type {LibraryImage} from './libraryApi'
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}))
vi.mock('@tauri-apps/api/event',()=>({listen:vi.fn(async()=>()=>{})}))
vi.mock('@tauri-apps/plugin-dialog',()=>({open:vi.fn()}))
let drafts:Draft[],images:LibraryImage[]
const cap={available:true,channelId:'channel',channelName:'统一通道',model:'gpt-image-2',configToken:'token',config:{endpoint:'https://image.invalid/images/generations',model:'gpt-image-2',protocol:'images',hostModel:'',preferences:{count:2,aspect:'3:4'}}}
const post:Draft={id:'draft',topic:'真实产品',platform:'xiaohongshu',title:'真实产品介绍',body:'核对已提供的产品信息后再购买。',tags:'#产品',sellingPoints:'',imageSuggestion:'桌面产品展示',createdAt:'2026-10-23T00:00:00Z',updatedAt:'2026-10-23T00:00:00Z'}
const original:LibraryImage={id:'product',name:'用户产品.png',createdAt:'2026-10-23T00:00:00Z',sizeBytes:100,missing:false,draftIds:[],metadata:{source:'imported',purpose:'product',prompt:''}}
beforeEach(()=>{
 vi.clearAllMocks();dismissToast();drafts=[];images=[]
 vi.mocked(open).mockResolvedValue(['D:\\用户产品.png','D:\\服务截图.png'])
 Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:vi.fn(async()=>{})}})
 vi.mocked(invoke).mockImplementation(async(command,args)=>{
  const a=args as Record<string,unknown>
  switch(command){
   case 'mvp_status':return {name:'统一通道',baseUrl:'https://text.invalid',model:'text-model',family:'compatible',protocol:'responses',configured:true}
   case 'mvp_list_discovery_selections':return []
   case 'list_templates':return []
   case 'draft_publication_records':return a.record?[{id:'record',...(a.record as object),recordedAt:'2026-10-30T00:00:00Z'}]:[]
   case 'mvp_image_capability':return cap
   case 'list_images':return structuredClone(images)
   case 'import_workflow_images':images=[original,{...original,id:'service',name:'服务截图.png'}];return structuredClone(images)
   case 'rename_workflow_image':images=images.map(i=>i.id===a.id?{...i,name:a.name as string}:i);return
   case 'image_preview':return 'data:image/png;base64,AA=='
   case 'mvp_generate':return [structuredClone(post)]
   case 'mvp_save_draft':{const draft=a.input as Draft;drafts=[...drafts.filter(d=>d.id!==draft.id),structuredClone(draft)];for(const id of (a.imageIds??[]) as string[]){images=images.map(i=>i.id===id?{...i,draftIds:[draft.id]}:i)}return draft}
   case 'mvp_list_drafts':return structuredClone(drafts)
   case 'link_image':images=images.map(i=>i.id===a.assetId?{...i,draftIds:a.linked?[a.draftId as string]:[]}:i);return
   case 'delete_image':images=images.filter(i=>i.id!==a.id);return
   case 'export_draft_package':return {directory:'D:\\isolated\\exports\\package',text:`${drafts[0]?.title}\n${drafts[0]?.body}`,imageCount:images.filter(i=>i.draftIds.includes('draft')).length}
   case 'open_local_folder':case 'open_publish_platform':return
   case 'mvp_generate_image':{const input=a.input as {draftId:string;prompt:string};images=[...images,{...original,id:'new-ai',name:'生成图片.png',draftIds:input.draftId?[input.draftId]:[],metadata:{source:'ai',purpose:'reference',prompt:input.prompt,parentId:'product'}}];return structuredClone(images)}
   default:throw new Error(`Unexpected mock command: ${command}`)
  }
 })
})
function calls(command:string){return vi.mocked(invoke).mock.calls.filter(c=>c[0]===command)}
describe('v1.5 content workflow, mocked IPC only',()=>{
 it('imports two real picker paths, sends references after consent, saves through existing draft API and reopens both libraries',async()=>{
  const view=render(<MvpApp/>);await screen.findByText('统一通道 · text-model')
  fireEvent.click(screen.getByRole('button',{name:'导入图片'}));await screen.findByText('用户产品.png')
  expect(screen.queryByLabelText('图片用途')).not.toBeInTheDocument()
  expect(calls('import_workflow_images')[0]?.[1]).toEqual({sources:['D:\\用户产品.png','D:\\服务截图.png'],purpose:'reference',referenceOnly:true})
  expect(calls('mvp_generate')).toHaveLength(0)
  fireEvent.change(screen.getByLabelText('创作主题'),{target:{value:'真实产品'}});fireEvent.click(screen.getByRole('button',{name:'生成帖子'}))
  expect(screen.getByText(/当前文本通道仅发送图片名称和用途/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button',{name:'确认创作'}));await screen.findByDisplayValue('真实产品介绍')
  expect(calls('mvp_generate')[0]?.[1]).toMatchObject({imageReferences:[{id:'product',purpose:'product'},{id:'service',purpose:'product'}],input:{confirmed:true,topic:'真实产品'}})
  fireEvent.click(screen.getByRole('button',{name:'保存草稿'}));await waitFor(()=>expect(drafts).toHaveLength(1));expect(calls('mvp_save_draft')[0]?.[1]).toMatchObject({imageIds:['product','service']})
  view.unmount();render(<MvpApp/>);fireEvent.click(screen.getByRole('button',{name:'内容库'}));fireEvent.click(await screen.findByRole('button',{name:'真实产品介绍'}));expect(screen.getByLabelText('正文')).toHaveValue(post.body)
  expect(screen.queryByLabelText('图片协议')).not.toBeInTheDocument();expect(screen.queryByLabelText('图片接口完整地址')).not.toBeInTheDocument()
  await screen.findByRole('button',{name:'查看大图 用户产品.png'})
  fireEvent.click(screen.getByRole('button',{name:'返回草稿库'}));fireEvent.click(screen.getByRole('tab',{name:'图片草稿库'}));await screen.findByText('用户产品.png');expect(screen.getAllByText(/^导入 ·/)).toHaveLength(2)
  await selectOption(screen.getByLabelText('筛选图片'),'未关联');expect(screen.queryByText('用户产品.png')).not.toBeInTheDocument()
  await selectOption(screen.getByLabelText('筛选图片'),'已关联');fireEvent.click(screen.getAllByRole('button',{name:'放回草稿库'})[0]!);await waitFor(()=>expect(images[0]?.draftIds).toEqual([]));expect(calls('delete_image')).toHaveLength(0)
  await selectOption(screen.getByLabelText('筛选图片'),'全部');fireEvent.click(screen.getAllByRole('button',{name:'删除图片'})[0]!);expect(calls('delete_image')).toHaveLength(0);fireEvent.click(screen.getByRole('button',{name:'确认删除'}));await waitFor(()=>expect(images).toHaveLength(1));expect(drafts).toHaveLength(1)
 },20000)
 it('uses latest prompt and configured defaults, with unsupported image editing disabled',async()=>{
  images=[original];const generated=vi.fn();const view=render(<><ImageGeneration draftId="draft" parentId="product" prompt="旧提示词" onGenerated={generated}/><Toast/></>);await act(async()=>{})
  view.rerender(<><ImageGeneration draftId="draft" parentId="product" prompt="最新编辑的构图提示词" onGenerated={generated}/><Toast/></>)
  expect(screen.getByRole('button',{name:'参考当前图风格再生成'})).toBeDisabled();expect(screen.getByText(/当前配置仅支持文生图/)).toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:'重新生成（仅按提示词）'}));expect(await screen.findByRole('dialog')).toHaveTextContent('本次不会发送任何图片');expect(calls('mvp_generate_image')).toHaveLength(0)
  const confirm=screen.getByRole('button',{name:'确认费用并生成 1 张'});fireEvent.click(confirm);fireEvent.click(confirm);await waitFor(()=>expect(generated).toHaveBeenCalledOnce())
  expect(calls('mvp_generate_image')).toHaveLength(1);expect(calls('mvp_generate_image')[0]?.[1]).toMatchObject({input:{prompt:'最新编辑的构图提示词',confirmed:true,options:{count:1,aspect:'3:4',parentId:'product'}}})
 })
 it('empty prompts show an error toast and never submit or open a fee dialog',async()=>{
  render(<><ImageGeneration draftId="draft" prompt=" " onGenerated={vi.fn()}/><Toast/></>);await act(async()=>{});fireEvent.click(screen.getByRole('button',{name:'AI 生成配图'}));expect(screen.getByRole('alert')).toHaveTextContent('请先填写配图建议 / AI 生图提示词');expect(screen.queryByRole('dialog')).not.toBeInTheDocument();expect(calls('mvp_generate_image')).toHaveLength(0)
 })
 it('prepares a local manual publishing package, copies exact text and opens only the requested folder/platform',async()=>{
  drafts=[post];images=[{...original,draftIds:['draft']}];render(<MvpApp/>);fireEvent.click(screen.getByRole('button',{name:'内容库'}));fireEvent.click(await screen.findByRole('button',{name:'真实产品介绍'}));fireEvent.change(screen.getByLabelText('标题'),{target:{value:'修改后发布标题'}})
  fireEvent.click(screen.getByRole('button',{name:'发布'}));const dialog=within(await screen.findByRole('dialog'));expect(dialog.getByText(/自动发布暂未启用/)).toBeInTheDocument();fireEvent.click(dialog.getByRole('button',{name:'保存并生成待发布包'}));await dialog.findByRole('button',{name:'一键复制文案'})
  expect(drafts[0]?.title).toBe('修改后发布标题');fireEvent.click(dialog.getByRole('button',{name:'一键复制文案'}));await waitFor(()=>expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`修改后发布标题\n${post.body}`));await waitFor(()=>expect(dialog.getByRole('button',{name:'打开图片目录'})).toBeEnabled())
  fireEvent.click(dialog.getByRole('button',{name:'打开图片目录'}));await waitFor(()=>expect(calls('open_local_folder')[0]?.[1]).toEqual({path:'D:\\isolated\\exports\\package',create:false}));await waitFor(()=>expect(dialog.getByRole('button',{name:'打开目标平台页面'})).toBeEnabled());fireEvent.click(dialog.getByRole('button',{name:'打开目标平台页面'}));await waitFor(()=>expect(calls('open_publish_platform')[0]?.[1]).toEqual({platform:'xiaohongshu'}))
  expect(calls('mvp_generate_image')).toHaveLength(0);expect(screen.queryByText('发布成功')).not.toBeInTheDocument()
 },15000)
})

describe('v1.6 refinements (mocked IPC, no paid requests)',()=>{
 it('renames from either gallery, persists, synchronizes and supports Escape',async()=>{
  images=[{...original,draftIds:['draft']}]
  const view=render(<><ImageLibrary draftId="draft" compact/><ImageLibrary/><Toast/></>)
  await waitFor(()=>expect(screen.getAllByRole('heading',{name:'用户产品.png'})).toHaveLength(2))
  fireEvent.doubleClick(screen.getAllByRole('heading',{name:'用户产品.png'})[0]!);fireEvent.change(screen.getByLabelText('重命名图片'),{target:{value:'新的商品名'}});fireEvent.keyDown(screen.getByLabelText('重命名图片'),{key:'Enter'})
  await waitFor(()=>expect(screen.getAllByRole('heading',{name:'新的商品名'})).toHaveLength(2));expect(calls('rename_workflow_image')).toHaveLength(1)
  fireEvent.doubleClick(screen.getAllByRole('heading',{name:'新的商品名'})[1]!);fireEvent.change(screen.getByLabelText('重命名图片'),{target:{value:'不保存'}});fireEvent.keyDown(screen.getByLabelText('重命名图片'),{key:'Escape'})
  expect(calls('rename_workflow_image')).toHaveLength(1)
  fireEvent.doubleClick(screen.getAllByRole('heading',{name:'新的商品名'})[1]!);fireEvent.change(screen.getByLabelText('重命名图片'),{target:{value:'图库改名'}});fireEvent.keyDown(screen.getByLabelText('重命名图片'),{key:'Enter'})
  await waitFor(()=>expect(screen.getAllByRole('heading',{name:'图库改名'})).toHaveLength(2));view.unmount();render(<ImageLibrary/>);await screen.findByRole('heading',{name:'图库改名'});expect(images[0]?.draftIds).toEqual(['draft'])
 })
 it('preview only manages images and cannot invoke generation',async()=>{
  drafts=[post];images=[{...original,draftIds:['draft']}]
  render(<ImageLibrary draftId="draft" compact/>);
  await waitFor(()=>expect(screen.getByRole('button',{name:'查看大图 用户产品.png'})).toBeEnabled());fireEvent.click(screen.getByRole('button',{name:'查看大图 用户产品.png'}));const preview=await screen.findByRole('dialog')
  expect(preview.querySelector('.workflow-preview-picture img')).toBeInTheDocument()
  expect(within(preview).queryByRole('textbox',{name:'图片修改提示词'})).not.toBeInTheDocument()
  for(const name of ['重新生成（仅按提示词）','参考当前图风格再生成','编辑当前图片'])expect(within(preview).queryByRole('button',{name})).not.toBeInTheDocument()
  expect(calls('mvp_generate_image')).toHaveLength(0)
 })
 it('adds reference uploads and sends draft, parent and extra IDs only after explicit supported-protocol approval',async()=>{
  images=[{...original,draftIds:['draft']},{...original,id:'parent',name:'正在修改.png',metadata:{source:'ai',purpose:'reference',prompt:'旧提示词'}}]
  const originalInvoke=vi.mocked(invoke).getMockImplementation()!
  vi.mocked(invoke).mockImplementation((command,args)=>{
   if(command==='mvp_image_capability')return Promise.resolve({...cap,supportsReferenceInput:true,config:{...cap.config,protocol:'responses_image_tool',hostModel:'host',preferences:{count:1,aspect:'1:1'}}})
   if(command==='import_workflow_images'){const added={...original,id:'extra',name:'补充参考.png'};images=[...images,added];return Promise.resolve([added])}
   return originalInvoke(command,args)
  })
  render(<><ImageGeneration draftId="draft" parentId="parent" prompt="保留产品外观，调整构图" onGenerated={vi.fn()}/><Toast/></>)
  await waitFor(()=>expect(screen.getByRole('button',{name:'参考当前图风格再生成'})).toBeEnabled())
  fireEvent.click(screen.getByRole('checkbox',{name:'将追加参考图加入当前草稿图片集'}));fireEvent.click(screen.getByRole('button',{name:'上传参考图'}));await screen.findByRole('button',{name:'移除本次参考'})
  expect(calls('link_image')[0]?.[1]).toEqual({assetId:'extra',draftId:'draft',linked:true})
  expect(screen.queryByLabelText('图片用途')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button',{name:'参考当前图风格再生成'}));const fee=await screen.findByRole('dialog')
  for(const name of ['用户产品.png','正在修改.png','补充参考.png'])expect(fee).toHaveTextContent(name)
  expect(calls('mvp_generate_image')).toHaveLength(0);fireEvent.click(within(fee).getByRole('button',{name:'确认费用并生成 1 张'}))
  await waitFor(()=>expect(calls('mvp_generate_image')).toHaveLength(1));expect(calls('mvp_generate_image')[0]?.[1]).toMatchObject({input:{options:{referenceIds:['product','parent','extra'],allowWithoutReferences:false,edit:false,action:'generate_with_reference'}}})
 })
})


describe('v1.6.1 task isolation across real gallery components',()=>{
 it('draft A new generation does not lock imports, previews, renames or image B generation',async()=>{
  drafts=[post,{...post,id:'draft-B',title:'草稿B'}];images=[{...original,draftIds:['draft']},{...original,id:'other',name:'其他图片.png',draftIds:['draft-B']}]
  let complete!:(v:LibraryImage[])=>void
  const originalInvoke=vi.mocked(invoke).getMockImplementation()!
  vi.mocked(invoke).mockImplementation((command,args)=>command==='mvp_generate_image'?new Promise(resolve=>{complete=resolve}):originalInvoke(command,args))
  render(<><ImageLibrary/><Toast/></>);await screen.findByRole('button',{name:'查看大图 用户产品.png'})
  let job!:Promise<unknown>;act(()=>{job=runImageTask({draftId:'draft',channelId:'channel',model:'gpt-image-2',prompt:'新建配图',confirmed:true,options:{count:1,aspect:'1:1'}})})
  expect(screen.getByRole('button',{name:'导入图片'})).toBeEnabled()
  for(const name of ['用户产品.png','其他图片.png']){
   const card=screen.getByRole('heading',{name}).closest('article')!
   expect(card.querySelector('.workflow-image-task.running')).not.toBeInTheDocument()
   expect(within(card).getByRole('button',{name:`查看大图 ${name}`})).toBeEnabled()
   expect(within(card).getByRole('button',{name:'放回草稿库'})).toBeEnabled()
   expect(within(card).getByRole('button',{name:'删除图片'})).toBeEnabled()
  }
  fireEvent.doubleClick(screen.getByRole('heading',{name:'其他图片.png'}));fireEvent.change(screen.getByLabelText('重命名图片'),{target:{value:'独立重命名'}});fireEvent.keyDown(screen.getByLabelText('重命名图片'),{key:'Enter'});await screen.findByRole('heading',{name:'独立重命名'})
  fireEvent.click(screen.getByRole('button',{name:'查看大图 独立重命名'}));const preview=await screen.findByRole('dialog');expect(within(preview).queryByRole('button',{name:'重新生成（仅按提示词）'})).not.toBeInTheDocument()
  expect(within(preview).queryByText('配图生成中，关闭预览后仍会继续…')).not.toBeInTheDocument()
  fireEvent.click(within(preview).getByRole('button',{name:'关闭预览'}))
  await act(async()=>{complete(structuredClone(images));await job});expect(images[0]?.name).toBe('用户产品.png');expect(images[1]?.draftIds).toEqual(['draft-B'])
 })
})
