import { LibraryImageMove, useLibraryFolders } from '../components/LibraryFolders'
import {useRef,useState} from 'react'
import {tx} from './locale'
import {UIButton,UISelect,UIDialog,UIInput,UIEmpty} from './ui'
import {libraryApi,libraryError} from './libraryApi'
import type {Draft} from './api'
import { ImageTile } from './ImagePreview'
import ImageThumbnail from './ImageThumbnail'
import ImageImport from './ImageImport'
import {imagesChanged,libraryImage} from './imageWorkflow'
import {useLibraryImages} from './useLibraryImages'
import {notify} from './toast'
import MediaCollection from './MediaCollection'

export default function ImageLibrary({draftId,onOpenDraft,drafts=[],compact=false}:{draftId?:string;onOpenDraft?:(id:string)=>void;drafts?:Draft[];compact?:boolean}){
 const {images:allImages}=useLibraryImages()
 const images=allImages.filter(libraryImage)
 const [filter,setFilter]=useState('all'),[search,setSearch]=useState(''),[busy,setBusy]=useState(false),[picking,setPicking]=useState(false)
 const running=useRef(false)
 async function run(action:()=>Promise<void>){if(running.current)return;running.current=true;setBusy(true);try{await action();imagesChanged()}catch(e){notify(libraryError(e),'error')}finally{running.current=false;setBusy(false)}}
 const folders = useLibraryFolders('local-image')
 const shown=(draftId || compact ? images : folders.filter(images)).filter(i=>(!draftId||i.draftIds.includes(draftId))&&i.name.toLowerCase().includes(search.toLowerCase())&&(!!draftId||filter==='all'||filter==='linked'&&i.draftIds.length>0||filter==='unlinked'&&!i.draftIds.length||filter==='ai'&&i.metadata?.source==='ai'||filter==='imported'&&i.metadata?.source==='imported')).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||a.id.localeCompare(b.id))
 return <section className={compact?'workflow-image-rail':'workflow-image-library'}><div className="media-library-tools"><ImageImport disabled={busy} onImported={async imported=>{if(draftId)for(const image of imported)await libraryApi.link(image.id,draftId,true);imagesChanged()}}/>{draftId&&<UIButton disabled={busy} onClick={()=>setPicking(true)}>{tx('从图片库选图')}</UIButton>}</div>
 {picking&&draftId&&<UIDialog wide title={tx('从图片库选图')} onClose={()=>setPicking(false)}><div className="media-grid">{images.filter(i=>!i.draftIds.includes(draftId)).map(image=><article key={image.id}><ImageThumbnail image={image}/><span>{image.name}</span><UIButton disabled={busy||image.missing} onClick={()=>void run(async()=>{await libraryApi.link(image.id,draftId,true);notify(tx('图片已关联草稿'))})}>{tx('关联这张图片')}</UIButton></article>)}</div>{!images.some(i=>!i.draftIds.includes(draftId))&&<UIEmpty>{tx('暂无符合条件的图片。')}</UIEmpty>}</UIDialog>}
 <div className="media-library-tools"><UIInput aria-label={tx('搜索图片')} placeholder={tx('搜索图片')} value={search} onChange={e=>setSearch(e.target.value)}/>{!draftId&&<UISelect aria-label={tx('筛选图片')} value={filter} onChange={e=>setFilter(e.target.value)}>{[['all','全部'],['imported','导入图片'],['ai','AI生成'],['linked','已关联'],['unlinked','未关联']].map(([v,label])=><option key={v} value={v}>{tx(label!)}</option>)}</UISelect>}</div>
 {!draftId && !compact && folders.bar(images, i => i.name, i => <ImageTile image={i}/>)}
 <LibraryImageMove.Provider value={draftId || compact ? undefined : folders.move}><MediaCollection images={shown} compact={compact} draftId={draftId} extra={draftId?undefined:image=>image.draftIds.map(id=><div className="media-links" key={id}><UIButton disabled={!onOpenDraft} onClick={()=>onOpenDraft?.(id)}>{drafts.find(d=>d.id===id)?.title??tx('关联草稿')}</UIButton><UIButton disabled={busy} onClick={()=>void run(async()=>{await libraryApi.link(image.id,id,false);notify(tx('已放回草稿库，图片仍保留'))})}>{tx('放回草稿库')}</UIButton></div>)}/></LibraryImageMove.Provider>
 {!shown.length&&<UIEmpty>{tx('暂无符合条件的图片。')}</UIEmpty>}
 </section>
}
