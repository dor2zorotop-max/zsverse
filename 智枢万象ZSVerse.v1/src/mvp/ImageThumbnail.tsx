import {useState} from 'react'
import {tx} from './locale'
import type {LibraryImage} from './libraryApi'
import ImagePreview,{ImageTile} from './ImagePreview'
export default function ImageThumbnail({image,group,draftId,onOpen,original}:{image:LibraryImage;original?:boolean;group?:LibraryImage[];draftId?:string;onChanged?:(images:LibraryImage[])=>void;onOpen?:()=>void}){
 const [opened,setOpened]=useState(false)
 return <><button className="mvp-image-preview" disabled={image.missing} aria-label={tx('查看大图 {{v0}}',{v0:image.name})} onClick={()=>{onOpen?.();setOpened(true)}}><ImageTile image={image} original={original}/></button>{opened&&<ImagePreview initial={image} group={group} draftId={draftId} onClose={()=>setOpened(false)}/>}</>
}
