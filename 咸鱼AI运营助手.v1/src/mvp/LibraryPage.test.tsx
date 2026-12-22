import ImageLibrary from './ImageLibrary'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import LibraryPage from './LibraryPage'
import DraftImages from './DraftImages'
import Toast from './ToastViewport'
import { dismissToast } from './toast'
import { libraryApi, type Template, type LibraryImage } from './libraryApi'
import type { Draft } from './api'
import { open } from '@tauri-apps/plugin-dialog'

const drag = vi.hoisted(()=>({callback: (_event: {payload:{type:string;paths:string[]}})=>{}}))
vi.mock('@tauri-apps/plugin-dialog',()=>({open:vi.fn()}))
vi.mock('@tauri-apps/api/window',()=>({getCurrentWindow:()=>({onDragDropEvent:vi.fn(async callback=>{drag.callback=callback;return ()=>{}})})}))
vi.mock('./libraryApi',()=>({libraryApi:{imageCapability:vi.fn(async()=>({available:false,message:"图片能力未配置"})),templates:vi.fn(),saveTemplate:vi.fn(),deleteTemplate:vi.fn(),toDraft:vi.fn(),images:vi.fn(),importImage:vi.fn(),importImages:vi.fn(),preview:vi.fn(),link:vi.fn(),deleteImage:vi.fn()},libraryError:()=> '图片无法读取或保存，请检查文件'}))
const draft:Draft={id:'draft1',topic:'APP定制',platform:'xiaohongshu',title:'用户原标题',body:'用户编辑的正文',tags:'#需求',sellingPoints:'',imageSuggestion:'功能清单插图',createdAt:'2026-10-12',updatedAt:'2026-10-12'}
let templates:Template[]
let images:LibraryImage[]
beforeEach(()=>{dismissToast();vi.clearAllMocks();templates=[];images=[];
 vi.mocked(libraryApi.templates).mockImplementation(async()=>structuredClone(templates))
 vi.mocked(libraryApi.images).mockImplementation(async()=>structuredClone(images))
 vi.mocked(libraryApi.saveTemplate).mockImplementation(async t=>{const value={...t,id:t.id||'template1'};templates=[value];return value})
 vi.mocked(libraryApi.deleteTemplate).mockImplementation(async id=>{templates=templates.filter(t=>t.id!==id)})
 vi.mocked(libraryApi.toDraft).mockResolvedValue({...draft,id:'new-draft'})
 vi.mocked(libraryApi.preview).mockResolvedValue('data:image/png;base64,preview')
 vi.mocked(libraryApi.importImage).mockImplementation(async()=>{images=[{id:'image1',name:'原图.png',createdAt:'2026-10-12',sizeBytes:80,missing:false,draftIds:[]}];return images})
 vi.mocked(libraryApi.deleteImage).mockImplementation(async()=>{images=[]})
 vi.mocked(libraryApi.link).mockImplementation(async(id,draftId,linked)=>{images=images.map(i=>i.id===id?{...i,draftIds:linked?[draftId]:[]}:i)})
})
function page(seed:Draft|null=null,onCreated=vi.fn()){return render(<><LibraryPage seed={seed} onConsumeSeed={()=>{}} onCreated={onCreated}/><Toast/></>)}
describe('v1.3 library',()=>{
 it('saves an edited draft as a named template, reopens, edits and independently copies and deletes',async()=>{
  const first=page(draft);expect(screen.getByLabelText('正文')).toHaveValue(draft.body)
  fireEvent.change(screen.getByLabelText('模板名称'),{target:{value:'需求说明模板'}});fireEvent.click(screen.getByRole('button',{name:'保存模板'}))
  await screen.findByText('模板已保存');expect(templates[0]).toMatchObject({name:'需求说明模板',body:draft.body,tags:draft.tags,imageSuggestion:draft.imageSuggestion})
  first.unmount();const onCreated=vi.fn();page(null,onCreated);fireEvent.click(await screen.findByRole('button',{name:'需求说明模板'}))
  fireEvent.change(screen.getByLabelText('正文'),{target:{value:'模板修改正文'}});fireEvent.click(screen.getByRole('button',{name:'保存模板'}));await waitFor(()=>expect(templates[0]?.body).toBe('模板修改正文'))
  fireEvent.click(screen.getByRole('button',{name:'复制为新草稿'}));await waitFor(()=>expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({id:'new-draft'})))
  fireEvent.click(screen.getByRole('button',{name:'删除模板'}));expect(libraryApi.deleteTemplate).not.toHaveBeenCalled();expect(screen.getByRole('dialog')).toHaveTextContent('已经创建的草稿不会删除')
  fireEvent.click(screen.getByRole('button',{name:'确认删除'}));await screen.findByText('模板已删除');expect(templates).toHaveLength(0)
 })
 it('imports an actual picker path once, opens full preview, confirms referenced removal',async()=>{
  vi.mocked(open).mockResolvedValue('D:\\用户图片\\原图.png');page();fireEvent.click(screen.getByRole('tab',{name:'图片素材'}));fireEvent.click(screen.getByRole('button',{name:'导入本地图片'}))
  await screen.findByText('图片已导入，相同内容不会重复占用空间');expect(libraryApi.importImage).toHaveBeenCalledWith('D:\\用户图片\\原图.png')
  fireEvent.click(await screen.findByRole('button',{name:'查看大图 原图.png'}));await screen.findByRole('dialog',{name:'图片预览'});expect(libraryApi.preview).toHaveBeenCalledWith('image1',false)
  fireEvent.click(screen.getByRole('button',{name:'关闭预览'}));fireEvent.click(screen.getByRole('button',{name:'删除图片'}));expect(libraryApi.deleteImage).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'确认删除'}));await waitFor(()=>expect(libraryApi.deleteImage).toHaveBeenCalledWith('image1'))
 })
 it('routes native dropped paths through managed import, reports corrupt files without success',async()=>{
  page();fireEvent.click(screen.getByRole('tab',{name:'图片素材'}));await waitFor(()=>expect(drag.callback).toBeTypeOf('function'))
  vi.mocked(libraryApi.importImage).mockRejectedValue({code:'IMAGE_CORRUPT'})
  drag.callback({payload:{type:'drop',paths:['D:\\bad.png']}})
  expect(await screen.findByRole('alert')).toHaveTextContent('图片无法读取');expect(screen.queryByText('图片已导入，相同内容不会重复占用空间')).not.toBeInTheDocument()
 })
 it('imports an existing managed image into the current draft and unlinks without deleting the image',async()=>{
  images=[{id:'image1',name:'素材',createdAt:'2026-10-12',sizeBytes:80,missing:false,draftIds:[]}]
  vi.mocked(open).mockResolvedValue(['D:\\original.png'])
  vi.mocked(libraryApi.importImages).mockImplementation(async()=>structuredClone(images))
  const rail=render(<><DraftImages draftId="draft1"/><Toast/></>)
  fireEvent.click(screen.getByRole('button',{name:'导入图片'}));await screen.findByRole('heading',{name:'素材'})
  expect(libraryApi.link).toHaveBeenCalledWith('image1','draft1',true)
  expect(screen.queryByLabelText('筛选图片')).not.toBeInTheDocument();expect(screen.getByRole('button',{name:'放回草稿库'})).toBeEnabled()
  rail.unmount();render(<><ImageLibrary/><Toast/></>)
  fireEvent.click(await screen.findByRole('button',{name:'放回草稿库'}));await waitFor(()=>expect(images[0]?.draftIds).toEqual([]))
  expect(libraryApi.link).toHaveBeenCalledWith('image1','draft1',false);expect(libraryApi.deleteImage).not.toHaveBeenCalled()
 })
})
