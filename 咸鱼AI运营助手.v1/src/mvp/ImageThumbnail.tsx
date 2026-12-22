import { ActionButton } from '../components/GlassControls'
import { LibraryImageMove } from '../components/LibraryFolders'
import { DownloadImage } from './ImageDownload'
import { Maximize2 } from 'lucide-react'
import {useContext,useState} from 'react'
import {tx} from './locale'
import type {LibraryImage} from './libraryApi'
import ImagePreview,{ImageTile} from './ImagePreview'
export default function ImageThumbnail({image,group,draftId,onOpen,original}:{image:LibraryImage;original?:boolean;group?:LibraryImage[];draftId?:string;onChanged?:(images:LibraryImage[])=>void;onOpen?:()=>void}){
 const [opened,setOpened]=useState(false)
 const move = useContext(LibraryImageMove)
 const preview = () => {onOpen?.();setOpened(true)}
 const button = <ActionButton className="mvp-image-preview" disabled={image.missing} aria-label={tx('查看大图 {{v0}}',{v0:image.name})} onClick={preview}><ImageTile image={image} original={original}/></ActionButton>
 return <>{move ? <div className="zs-library-picture" data-library-image={image.id}>
   {button}
   <div className="zs-library-bubbles">
     <button type="button" title={tx('图片预览')} aria-label={tx('图片预览')} disabled={image.missing} onClick={preview}><Maximize2 size={16}/></button>
     <DownloadImage image={image} iconOnly/>
     {move(image.id,image.name)}
   </div>
 </div> : button}{opened&&<ImagePreview initial={image} group={group} draftId={draftId} onClose={()=>setOpened(false)}/>}</>
}
