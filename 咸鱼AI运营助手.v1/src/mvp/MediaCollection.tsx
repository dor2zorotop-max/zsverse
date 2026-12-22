import { dissolveLibraryImage } from '../components/LibraryParticles'
import {useRef,useState,type ReactNode} from 'react'
import {open} from '@tauri-apps/plugin-dialog'
import {libraryApi,libraryError,type LibraryImage} from './libraryApi'
import {UIButton,UIInput,UIDialog} from './ui'
import {tx,displayDate} from './locale'
import {notify} from './toast'
import {imageSource,imagesChanged} from './imageWorkflow'
import ImageThumbnail from './ImageThumbnail'
import ImageName from './ImageName'

export default function MediaCollection({images,draftId,compact=false,extra}:{images:LibraryImage[];draftId?:string;compact?:boolean;extra?:(image:LibraryImage)=>ReactNode}){
 const [selecting,setSelecting]=useState(false),[selected,setSelected]=useState<string[]>([]),[busy,setBusy]=useState(false),[deleting,setDeleting]=useState<LibraryImage|null>(null)
 const [report,setReport]=useState<Awaited<ReturnType<typeof libraryApi.downloadImages>>|null>(null)
 const guard=useRef(false),ids=selected.filter(id=>images.some(i=>i.id===id))
 async function run(fn:()=>Promise<void>){if(guard.current)return;guard.current=true;setBusy(true);try{await fn()}catch(e){notify(libraryError(e),'error')}finally{guard.current=false;setBusy(false)}}
 async function download(){const chosen=[...ids];await run(async()=>{const dir=await open({directory:true,multiple:false});if(typeof dir!=='string')return;const result=await libraryApi.downloadImages(chosen,dir);setReport(result);notify(tx('下载完成：成功 {{success}} 张，失败 {{failed}} 张',{success:result.succeeded,failed:result.failures.length}),result.failures.length?'error':'success')})}
 return <><div className="media-selection"><UIButton disabled={!images.length||busy} onClick={()=>{setSelecting(v=>!v);setSelected([]);setReport(null)}}>{tx(selecting?'退出选择':'批量下载')}</UIButton>{selecting&&<><span role="status">{tx('已选择 {{count}} 张',{count:ids.length})}</span><UIButton disabled={busy} onClick={()=>setSelected(images.map(i=>i.id))}>{tx('全选')}</UIButton><UIButton disabled={busy} onClick={()=>setSelected([])}>{tx('取消全选')}</UIButton><UIButton className="primary" disabled={busy||!ids.length} onClick={()=>void download()}>{tx('选择目录并下载')}</UIButton></>}</div>
 <div className={compact?'media-rail-list':'media-grid'}>{images.map(image=><article key={image.id} className="media-item">
 {selecting&&<UIInput type="checkbox" className="media-check" aria-label={tx('下载选择 {{name}}',{name:image.name})} checked={ids.includes(image.id)} disabled={busy} onChange={e=>setSelected(old=>e.target.checked?[...old,image.id]:old.filter(id=>id!==image.id))}/>}
 <ImageThumbnail image={image} group={images} draftId={draftId}/><div className="media-caption"><ImageName image={image}/><small>{imageSource(image)} · {displayDate(image.createdAt)}</small>{extra?.(image)}<div className="media-item-actions">{draftId&&<UIButton disabled={busy} onClick={()=>void run(async()=>{await libraryApi.link(image.id,draftId,false);imagesChanged();notify(tx('已放回草稿库，图片仍保留'))})}>{tx('放回草稿库')}</UIButton>}<UIButton className="danger" disabled={busy} onClick={()=>setDeleting(image)}>{tx('删除图片')}</UIButton></div></div></article>)}</div>
 {report&&<div role="status"><span>{tx('下载完成：成功 {{success}} 张，失败 {{failed}} 张',{success:report.succeeded,failed:report.failures.length})}</span>{report.failures.map(f=><p key={f.id}>{images.find(i=>i.id===f.id)?.name}: {libraryError(f)}</p>)}</div>}
 {deleting&&<UIDialog title={tx('确认删除')} onClose={()=>setDeleting(null)}><p>{tx('删除“{{v0}}”？将解除 {{v1}} 篇草稿的关联并删除托管副本；原始文件和草稿正文保留。',{v0:deleting.name,v1:deleting.draftIds.length})}</p><UIButton disabled={busy} className="danger" onClick={()=>void run(async()=>{
   await libraryApi.deleteImage(deleting.id)
   dissolveLibraryImage(deleting.id)
   setDeleting(null)
   imagesChanged()
   notify(tx('图片已删除，原始文件和草稿已保留'))})}>{tx('确认删除')}</UIButton></UIDialog>}</>
}
