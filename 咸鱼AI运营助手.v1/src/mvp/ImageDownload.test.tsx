import {act,fireEvent,render,screen,within,waitFor} from '@testing-library/react'
import {beforeEach,it,expect,vi} from 'vitest'
import {open,save} from '@tauri-apps/plugin-dialog'
import ImageLibrary from './ImageLibrary'
import BatchImageDownload,{DownloadImage} from './ImageDownload'
import {libraryApi,type LibraryImage} from './libraryApi'
import Toast from './ToastViewport'
import {dismissToast} from './toast'
import {selectOption} from '../test/selectOption'
vi.mock('@tauri-apps/plugin-dialog',()=>({open:vi.fn(),save:vi.fn()}))
vi.mock('./libraryApi',async()=>{const actual=await vi.importActual<typeof import('./libraryApi')>('./libraryApi');return {...actual,libraryApi:{images:vi.fn(),preview:vi.fn(async()=>'data:image/png;base64,AA=='),downloadName:vi.fn(async()=>'商品.png'),downloadImage:vi.fn(),downloadImages:vi.fn(),generateImage:vi.fn(),link:vi.fn()}}})
const img=(id:string,draftIds:string[]=[],source='imported'):LibraryImage=>({id,name:`图片${id}.png`,createdAt:'2026-10-23',sizeBytes:10,missing:false,draftIds,metadata:{source,purpose:'reference',prompt:''}})
beforeEach(()=>{vi.clearAllMocks();dismissToast();vi.mocked(libraryApi.images).mockResolvedValue([img('a',['draft']),img('b',['other'],'ai'),img('c')]);vi.mocked(libraryApi.downloadImages).mockResolvedValue({succeeded:1,failures:[]})})
it('uses native save picker and edited destination, never AI or link mutation; cancellation and failure are truthful',async()=>{
 vi.mocked(save).mockResolvedValueOnce(null).mockResolvedValue('D:\\downloads\\改名.png')
 vi.mocked(libraryApi.downloadImage).mockResolvedValueOnce(undefined).mockRejectedValueOnce({code:'IMAGE_EXPORT_EXISTS'})
 render(<><DownloadImage image={img('a')}/><Toast/></>)
 fireEvent.click(screen.getByRole('button',{name:'下载当前图片'}));await waitFor(()=>expect(save).toHaveBeenCalledOnce());await act(async()=>{})
 expect(libraryApi.downloadImage).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'下载当前图片'}));await screen.findByText('图片已下载')
 expect(save).toHaveBeenCalledWith({defaultPath:'商品.png',filters:[{name:'图片',extensions:['png']}]})
 expect(libraryApi.downloadImage).toHaveBeenCalledWith('a','D:\\downloads\\改名.png')
 fireEvent.click(screen.getByRole('button',{name:'下载当前图片'}));await screen.findByText(/目标文件已存在/)
 expect(libraryApi.generateImage).not.toHaveBeenCalled();expect(libraryApi.link).not.toHaveBeenCalled()
})
it('selects and deselects exact IDs, intersects current candidate range, and reports per-image partial failure',async()=>{
 vi.mocked(open).mockResolvedValue('D:\\downloads')
 vi.mocked(libraryApi.downloadImages).mockResolvedValue({succeeded:1,failures:[{id:'b',code:'IMAGE_MISSING'}]})
 const view=render(<><BatchImageDownload images={[img('a'),img('b'),img('c')]}/><Toast/></>)
 fireEvent.click(screen.getByRole('button',{name:'批量下载'}));const dialog=within(screen.getByRole('dialog'))
 expect(dialog.getByRole('button',{name:'选择目录并下载'})).toBeDisabled()
 fireEvent.click(dialog.getByRole('button',{name:'全选'}));expect(dialog.getByText('已选择 3 张')).toBeInTheDocument()
 fireEvent.click(dialog.getByRole('checkbox',{name:'下载选择 图片c.png'}));expect(dialog.getByText('已选择 2 张')).toBeInTheDocument()
 fireEvent.click(dialog.getByRole('button',{name:'取消全选'}));expect(dialog.getByText('已选择 0 张')).toBeInTheDocument()
 fireEvent.click(dialog.getByRole('button',{name:'全选'}))
 view.rerender(<><BatchImageDownload images={[img('a'),img('b')]}/><Toast/></>);expect(dialog.getByText('已选择 2 张')).toBeInTheDocument()
 fireEvent.click(dialog.getByRole('button',{name:'选择目录并下载'}));await waitFor(()=>expect(libraryApi.downloadImages).toHaveBeenCalledWith(['a','b'],'D:\\downloads'))
 await dialog.findByText('下载完成：成功 1 张，失败 1 张');expect(dialog.getByText(/托管图片文件已丢失/)).toHaveTextContent('图片b.png')
 expect(libraryApi.generateImage).not.toHaveBeenCalled();expect(libraryApi.link).not.toHaveBeenCalled()
})
it('rail exposes only current draft images and supports unlink without a library filter',async()=>{
 render(<ImageLibrary draftId="draft" compact/>);await screen.findByRole('heading',{name:'图片a.png'})
 expect(screen.queryByLabelText('筛选图片')).not.toBeInTheDocument();expect(screen.getByRole('button',{name:'放回草稿库'})).toBeEnabled()
 expect(screen.queryByRole('heading',{name:'图片b.png'})).not.toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'批量下载'}));expect(screen.getAllByRole('checkbox')).toHaveLength(1)
})
it('library batch range follows source filter and name search',async()=>{
 render(<ImageLibrary/>);await screen.findByRole('heading',{name:'图片a.png'})
 await selectOption(screen.getByLabelText('筛选图片'),'AI生成')
 fireEvent.change(screen.getByLabelText('搜索图片'),{target:{value:'图片b'}})
 fireEvent.click(screen.getByRole('button',{name:'批量下载'}));const dialog=screen
 expect(dialog.getAllByRole('checkbox')).toHaveLength(1);expect(dialog.getByRole('checkbox',{name:'下载选择 图片b.png'})).toBeInTheDocument()
})
