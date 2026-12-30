import { ActionButton } from '../components/GlassControls'
import {useState,useRef} from 'react'
import {UIInput} from './ui'
import {EditOutlined} from '@ant-design/icons'
import {libraryApi,libraryError,type LibraryImage} from './libraryApi'
import {imagesChanged} from './imageWorkflow'
import {notify} from './toast'
import {tx} from './locale'
export default function ImageName({image}:{image:LibraryImage}){
 const [editing,setEditing]=useState(false),[name,setName]=useState(image.name),[busy,setBusy]=useState(false)
 const running=useRef(false)
 async function save(){if(running.current)return;if(!name.trim()){notify(tx('请填写图片名称'),'error');return}running.current=true;setBusy(true);try{await libraryApi.renameImage(image.id,name.trim());imagesChanged();setEditing(false);notify(tx('图片名称已保存'))}catch(e){notify(libraryError(e),'error')}finally{running.current=false;setBusy(false)}}
 const begin=()=>{setName(image.name);setEditing(true)}
 return editing?<UIInput autoFocus aria-label={tx('重命名图片')} maxLength={180} value={name} disabled={busy} onChange={e=>setName(e.target.value)} onKeyDown={e=>{if(e.nativeEvent.isComposing)return;if(e.key==='Enter'){e.preventDefault();void save()}if(e.key==='Escape'){e.preventDefault();e.stopPropagation();setEditing(false)}}} onBlur={()=>{if(!running.current)setEditing(false)}}/>:<div className="media-name-row"><h4 className="workflow-image-name" tabIndex={0} title={tx('双击重命名；Enter 保存，Esc 取消')} onDoubleClick={begin} onKeyDown={e=>{if(e.key==='Enter')begin()}}>{image.name}</h4><ActionButton type="button" className="media-name-edit" aria-label={tx('重命名 {{name}}',{name:image.name})} title={tx('重命名图片')} onClick={begin}><EditOutlined aria-hidden="true"/></ActionButton></div>
}
