import {fireEvent,render,screen,waitFor} from '@testing-library/react'
import {expect,it,vi} from 'vitest'
import {invoke} from '@tauri-apps/api/core'
import PublishDraft from './PublishDraft'
import type {Draft} from './api'
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}))
vi.mock('./ImageThumbnail',()=>({default:()=>null}))
it('exports chosen image order and records only explicit manual confirmation, never platform opening',async()=>{
 const draft={id:'d',title:'title',body:'body',tags:'#tag',platform:'xianyu'} as Draft
 vi.mocked(invoke).mockImplementation(async(command,args)=>{
  if(command==='list_images')return ['one','two'].map(id=>({id,name:id,draftIds:['d'],missing:false}))
  if(command==='draft_publication_records')return (args as {record:unknown}).record?[{id:'r',status:'published',platform:'xianyu',recordedAt:'now',url:''}]:[]
  if(command==='export_draft_package')return {directory:'D:\\fixture',text:'title\nbody',imageCount:2}
  if(command==='open_publish_platform')return
  throw Error(command)
 })
 render(<PublishDraft draft={draft} onSave={vi.fn(async()=>{})}/> )
 fireEvent.click(screen.getByRole('button',{name:'发布'}))
 await screen.findByRole('dialog')
 expect(screen.getByRole('button',{name:'打开目标平台页面'})).toBeDisabled()
 fireEvent.click(screen.getAllByRole('button',{name:'上移'})[1]!)
 fireEvent.click(screen.getByRole('button',{name:'保存并生成待发布包'}))
 await waitFor(()=>expect(invoke).toHaveBeenCalledWith('export_draft_package',{draftId:'d',platform:'xianyu',imageIds:['two','one']}))
 await waitFor(()=>expect(screen.getByRole('button',{name:'打开目标平台页面'})).toBeEnabled())
 fireEvent.click(screen.getByRole('button',{name:'打开目标平台页面'}))
 await waitFor(()=>expect(invoke).toHaveBeenCalledWith('open_publish_platform',{platform:'xianyu'}))
 expect(vi.mocked(invoke).mock.calls.filter(([c,a])=>c==='draft_publication_records'&&(a as {record:unknown}).record)).toHaveLength(0)
 await waitFor(()=>expect(screen.getByRole('button',{name:'我已在平台完成发布'})).toBeEnabled())
 fireEvent.click(screen.getByRole('button',{name:'我已在平台完成发布'}))
 await screen.findByText(/人工确认已发布/)
 expect(invoke).toHaveBeenCalledWith('draft_publication_records',{draftId:'d',record:{platform:'xianyu',status:'published',url:''}})
})
