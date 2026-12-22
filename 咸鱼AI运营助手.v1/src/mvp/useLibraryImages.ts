import {useEffect,useState} from 'react'
import {libraryApi,libraryError,type LibraryImage} from './libraryApi'
import {notify} from './toast'
export function useLibraryImages(){
 const [images,setImages]=useState<LibraryImage[]>([])
 useEffect(()=>{let active=true;let revision=0;const load=()=>{const current=++revision;void libraryApi.images().then(v=>{if(active&&current===revision)setImages(v)}).catch(e=>notify(libraryError(e),'error'))};load();window.addEventListener('workflow-images-changed',load);return()=>{active=false;window.removeEventListener('workflow-images-changed',load)}},[])
 return {images,setImages}
}
