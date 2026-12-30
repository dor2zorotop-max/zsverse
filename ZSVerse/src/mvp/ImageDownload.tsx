import {useEffect,useRef,useState} from 'react'
import {open,save} from '@tauri-apps/plugin-dialog'
import {libraryApi,libraryError,type LibraryImage} from './libraryApi'
import {UIButton,UIDialog,UIInput} from './ui'
import {notify} from './toast'
import {tx} from './locale'
import { DownloadOutlined } from '@ant-design/icons'

export function DownloadImage({image,iconOnly=false}:{image:LibraryImage;iconOnly?:boolean}){
 const [busy,setBusy]=useState(false),running=useRef(false)
 async function download(){
  if(running.current)return
  running.current=true;setBusy(true)
  try{
   const name=await libraryApi.downloadName(image.id)
   const path=await save({defaultPath:name,filters:[{name:tx('图片'),extensions:[name.split('.').at(-1)!]}]})
   if(!path)return
   await libraryApi.downloadImage(image.id,path);notify(tx('图片已下载'))
  }catch(e){notify(libraryError(e),'error')}finally{running.current=false;setBusy(false)}
 }
 const label=busy?tx('正在下载…'):tx('下载当前图片')
 return <UIButton disabled={busy||image.missing} aria-label={label} title={label} onClick={()=>void download()}>{iconOnly?<DownloadOutlined aria-hidden="true"/>:label}</UIButton>
}
function SelectionImage({image}:{image:LibraryImage}){
 const [src,setSrc]=useState('')
 useEffect(()=>{let active=true;void libraryApi.preview(image.id).then(v=>{if(active)setSrc(v)}).catch(()=>{});return()=>{active=false}},[image.id])
 return src?<img src={src} alt=""/>:<span>{tx('图片无法读取')}</span>
}
export default function BatchImageDownload({images}:{images:LibraryImage[]}){
 const [opened,setOpened]=useState(false),[selected,setSelected]=useState<string[]>([]),[busy,setBusy]=useState(false)
 const [report,setReport]=useState<Awaited<ReturnType<typeof libraryApi.downloadImages>>|null>(null)
 const running=useRef(false)
 // Intersect at every render and immediately before export: filtering/removal cannot export stale selections.
 const ids=selected.filter(id=>images.some(i=>i.id===id))
 async function download(){
  if(running.current||!ids.length)return
  running.current=true;setBusy(true);setReport(null)
  const chosen=[...ids]
  try{
   const directory=await open({directory:true,multiple:false})
   if(typeof directory!=='string')return
   const result=await libraryApi.downloadImages(chosen,directory);setReport(result)
   notify(tx('下载完成：成功 {{success}} 张，失败 {{failed}} 张',{success:result.succeeded,failed:result.failures.length}),result.failures.length?'error':'success')
  }catch(e){notify(libraryError(e),'error')}finally{running.current=false;setBusy(false)}
 }
 return <><UIButton disabled={!images.length} onClick={()=>{setSelected([]);setReport(null);setOpened(true)}}>{tx('批量下载')}</UIButton>
 {opened&&<UIDialog wide title={tx('批量下载图片')} onClose={()=>{if(!busy)setOpened(false)}}>
 <div className="mvp-actions"><UIButton disabled={busy} onClick={()=>setSelected(images.map(i=>i.id))}>{tx('全选')}</UIButton><UIButton disabled={busy} onClick={()=>setSelected([])}>{tx('取消全选')}</UIButton><span role="status">{tx('已选择 {{count}} 张',{count:ids.length})}</span></div>
 <div className="workflow-download-grid">{images.map(image=><label key={image.id} className="workflow-download-item"><UIInput type="checkbox" aria-label={tx('下载选择 {{name}}',{name:image.name})} checked={ids.includes(image.id)} disabled={busy} onChange={e=>setSelected(old=>e.target.checked?[...old,image.id]:old.filter(id=>id!==image.id))}/><SelectionImage image={image}/><span>{image.name}</span></label>)}</div>
 {report&&<div role="status"><p>{tx('下载完成：成功 {{success}} 张，失败 {{failed}} 张',{success:report.succeeded,failed:report.failures.length})}</p>{report.failures.map(f=><p key={f.id}>{images.find(i=>i.id===f.id)?.name??f.id}：{libraryError(f)}</p>)}</div>}
 <div className="mvp-actions"><UIButton disabled={busy} onClick={()=>setOpened(false)}>{tx('关闭')}</UIButton><UIButton className="primary" disabled={busy||!ids.length} onClick={()=>void download()}>{busy?tx('正在下载…'):tx('选择目录并下载')}</UIButton></div></UIDialog>}</>
}
