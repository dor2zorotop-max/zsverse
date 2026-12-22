import { dissolveLibraryImage } from '../components/LibraryParticles'
import { ActionButton } from '../components/GlassControls'
import {useEffect,useState} from 'react'
import {LeftOutlined,RightOutlined,MinusOutlined,PlusOutlined} from '@ant-design/icons'
import {libraryApi,libraryError,type LibraryImage} from './libraryApi'
import {mvpApi,type Draft} from './api'
import {UIButton,UIDialog,UISelect} from './ui'
import {tx} from './locale'
import {imagesChanged,imageSource} from './imageWorkflow'
import {notify} from './toast'
import {useLibraryImages} from './useLibraryImages'
import ImageName from './ImageName'
import {DownloadImage} from './ImageDownload'

export function ImageTile({image,original=false}:{image:LibraryImage;original?:boolean}){
 const [src,setSrc]=useState('')
 useEffect(()=>{let active=true;setSrc('');void libraryApi.preview(image.id,!original).then(v=>{if(active)setSrc(v)}).catch(()=>{});return()=>{active=false}},[image.id,image.missing,image.sizeBytes,original])
 return src?<img src={src} alt={image.name} loading="lazy"/>:<span className="media-placeholder">{tx(image.missing?'图片无法读取':'正在读取图片…')}</span>
}
export default function ImagePreview({initial,group,draftId,onClose}:{initial:LibraryImage;group?:LibraryImage[];draftId?:string;onClose:()=>void}){
 const {images}=useLibraryImages()
 const [pixels,setPixels]=useState<{width:number;height:number}|null>(null)
 const [id,setId]=useState(initial.id),[large,setLarge]=useState(''),[zoom,setZoom]=useState(1),[error,setError]=useState('')
 const [drafts,setDrafts]=useState<Draft[]>([]),[target,setTarget]=useState(''),[busy,setBusy]=useState(false),[deleting,setDeleting]=useState<LibraryImage|null>(null)
 const candidates=(group??[initial]).map(i=>images.find(a=>a.id===i.id)??i)
 const image=images.find(i=>i.id===id)??candidates.find(i=>i.id===id)??initial
 useEffect(()=>{let active=true;setLarge('');setPixels(null);setError('');setZoom(1);void libraryApi.preview(id,false).then(v=>{if(active)setLarge(v)}).catch(e=>{if(active)setError(libraryError(e))});return()=>{active=false}},[id,image.missing,image.sizeBytes])
 useEffect(()=>{let active=true;void mvpApi.list().then(v=>{if(active)setDrafts(v)}).catch(e=>notify(libraryError(e),'error'));return()=>{active=false}},[])
 const move=(step:number)=>{const index=candidates.findIndex(i=>i.id===id);setId(candidates[(index+step+candidates.length)%candidates.length]!.id)}
 async function action(fn:()=>Promise<void>){if(busy)return;setBusy(true);try{await fn();imagesChanged()}catch(e){notify(libraryError(e),'error')}finally{setBusy(false)}}
 return <UIDialog imagePreview title={tx('图片预览')} onClose={onClose}><div className="media-viewer" onKeyDown={e=>{if(e.target instanceof HTMLElement&&e.target.closest('input,textarea,[role=combobox]'))return;if(e.key==='ArrowLeft'){e.preventDefault();move(-1)}if(e.key==='ArrowRight'){e.preventDefault();move(1)}}}>
 <aside className="media-filmstrip" aria-label={tx('切换图片')}>{candidates.map(i=><ActionButton key={i.id} className={i.id===id?'selected':''} aria-label={tx('切换至 {{name}}',{name:i.name})} aria-pressed={i.id===id} onClick={()=>setId(i.id)}><ImageTile image={i}/></ActionButton>)}</aside>
 <section className="workflow-preview-picture media-stage"><div className="media-toolbar"><UIButton onClick={onClose}>{tx('关闭预览')}</UIButton><UIButton aria-label={tx('上一张')} disabled={candidates.length<2} onClick={()=>move(-1)}><LeftOutlined aria-hidden="true"/></UIButton><UIButton aria-label={tx('下一张')} disabled={candidates.length<2} onClick={()=>move(1)}><RightOutlined aria-hidden="true"/></UIButton><UIButton aria-label={tx('缩小')} disabled={zoom<=.5} onClick={()=>setZoom(v=>v-.25)}><MinusOutlined aria-hidden="true"/></UIButton><UIButton onClick={()=>setZoom(1)}>{tx('适应窗口')}</UIButton><UIButton aria-label={tx('放大')} disabled={zoom>=3} onClick={()=>setZoom(v=>v+.25)}><PlusOutlined aria-hidden="true"/></UIButton><span>{Math.round(zoom*100)}%</span></div>
 <div className="media-canvas" data-library-preview={id}>{large?<img src={large} alt={image.name} onLoad={e=>setPixels({width:e.currentTarget.naturalWidth,height:e.currentTarget.naturalHeight})} style={{width:`${zoom*100}%`,height:`${zoom*100}%`}}/>:<p role="status">{error||tx('正在读取图片…')}</p>}</div></section>
 <aside className="media-properties"><ImageName key={image.id} image={image}/><small>{imageSource(image)}</small>{pixels&&<small>{tx('原图 {{width}}×{{height}} · {{bytes}} 字节',{...pixels,bytes:image.sizeBytes})}</small>}<DownloadImage image={image}/>
 <label>{tx('关联到草稿')}<UISelect aria-label={tx('关联到草稿')} value={target} onChange={e=>setTarget(e.target.value)}><option value="">{tx('请选择草稿')}</option>{drafts.map(d=><option key={d.id} value={d.id}>{d.title}</option>)}</UISelect></label><UIButton disabled={!target||busy||image.draftIds.includes(target)} onClick={()=>void action(async()=>{await libraryApi.link(image.id,target,true);notify(tx('图片已关联草稿'))})}>{tx('关联这张图片')}</UIButton>
 {draftId&&image.draftIds.includes(draftId)&&<UIButton disabled={busy} onClick={()=>void action(async()=>{await libraryApi.link(image.id,draftId,false);notify(tx('已放回草稿库，图片仍保留'));onClose()})}>{tx('放回草稿库')}</UIButton>}
 <UIButton className="danger" disabled={busy} onClick={()=>setDeleting(image)}>{tx('删除图片')}</UIButton></aside>
 {deleting&&<UIDialog title={tx('确认删除')} onClose={()=>setDeleting(null)}><p>{tx('删除“{{name}}”？会移除所有草稿关联，原始文件保留。',{name:deleting.name})}</p><UIButton disabled={busy} className="danger" onClick={()=>void action(async()=>{await libraryApi.deleteImage(deleting.id);dissolveLibraryImage(deleting.id);notify(tx('图片已删除，原始文件和草稿已保留'));setDeleting(null);onClose()})}>{tx('确认删除')}</UIButton></UIDialog>}
 </div></UIDialog>
}
