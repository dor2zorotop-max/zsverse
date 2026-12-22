import { useRef, useState } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { libraryApi, libraryError, type LibraryImage } from './libraryApi'
import { UIButton } from './ui'
import { tx } from './locale'
import { notify } from './toast'
export default function ImageImport({onImported,disabled=false,label,compact=false,referenceOnly=false}: {onImported:(images:LibraryImage[])=>Promise<void>|void;disabled?:boolean;label?:string;compact?:boolean;referenceOnly?:boolean}) {
  const [busy,setBusy]=useState(false)
  const running=useRef(false)
  async function pick(){
    if(running.current || disabled)return
    running.current=true;setBusy(true)
    try {
      const paths=await open({multiple:true,filters:[{name:tx('图片'),extensions:['png','jpg','jpeg','webp']}]})
      if(!paths)return
      const selected=Array.isArray(paths)?paths:[paths]
      if(selected.length>9){notify(tx('每次最多导入9张图片'),'error');return}
      const images=await libraryApi.importImages(selected,'reference',referenceOnly)
      await onImported(images)
      notify(tx('图片已导入'))
    }catch(e){notify(libraryError(e),'error')}finally{running.current=false;setBusy(false)}
  }
  return <div className="workflow-import"><div className="mvp-actions"><UIButton className={compact ? 'zs-native-upload-tile' : undefined} disabled={busy || disabled} onClick={()=>void pick()}>{busy?tx('正在处理图片…'):(label??tx('导入图片'))}</UIButton></div>{!compact && <small>{tx('PNG / JPEG / WebP，每张不超过10 MB；保留原始文件，相同内容不重复导入。')}</small>}</div>
}
