import { LibraryImageMove, useLibraryFolders } from '../components/LibraryFolders'
import {imagesChanged,libraryImage} from './imageWorkflow'
import { tx, displayDate } from './locale'
import { UIButton, UIInput, UISelect, UIDialog } from './ui'
import { useEffect, useRef, useState } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { libraryApi, libraryError, type Template, type LibraryImage } from './libraryApi'
import { type Draft, type Platform } from './api'
import { PlatformIcon } from '../components/PlatformIcon'
import { platformLabel } from '../features/platform/api'
import Editor from './DraftEditor'
import CloudTemplates from './CloudTemplates'
import { ImageTile } from './ImagePreview'
import MediaCollection from './MediaCollection'
import { notify } from './toast'

const blank = (): Template => ({id:'',name:'',title:'',body:'',platform:'xiaohongshu',category:tx('通用'),tags:'',imageSuggestion:''})
export default function LibraryPage({ seed, onConsumeSeed, onCreated, cloudEnabled = false }: { seed: Draft | null; onConsumeSeed:()=>void; onCreated:(draft:Draft)=>void; cloudEnabled?: boolean }) {
  const templateFolders = useLibraryFolders('local-template')
  const imageFolders = useLibraryFolders('local-image')
  const [tab,setTab]=useState<'templates'|'images'>('templates')
  const [templates,setTemplates]=useState<Template[]>([])
  const [images,setImages]=useState<LibraryImage[]>([])
  const [editing,setEditing]=useState<Template|null>(()=>seed?{...blank(),name:seed.title,title:seed.title,body:seed.body,platform:seed.platform,tags:seed.tags,imageSuggestion:seed.imageSuggestion}:null)
  const [search,setSearch]=useState('')
  const [busy,setBusy]=useState(false)
  const running=useRef(false)
  const [confirm,setConfirm]=useState<{message:string;run:()=>Promise<void>}|null>(null)
  const consumeSeed=useRef(onConsumeSeed)
  useEffect(()=>{consumeSeed.current();let active=true;void Promise.all([libraryApi.templates(),libraryApi.images()]).then(([t,i])=>{if(active){setTemplates(t);setImages(i)}}).catch(e=>notify(libraryError(e),'error'));return()=>{active=false}},[])
  useEffect(()=>{let active=true;const refresh=()=>{void libraryApi.images().then(v=>{if(active)setImages(v)}).catch(e=>notify(libraryError(e),'error'))};window.addEventListener('workflow-images-changed',refresh);return()=>{active=false;window.removeEventListener('workflow-images-changed',refresh)}},[])
  async function run(action:()=>Promise<void>) {if(running.current)return;running.current=true;setBusy(true);try{await action();imagesChanged()}catch(e){notify(libraryError(e),'error')}finally{running.current=false;setBusy(false)}}
  const importFile=useRef((path:string)=>{void run(async()=>{setImages(await libraryApi.importImage(path));notify(tx("图片已导入，相同内容不会重复占用空间"))})})
  useEffect(()=>{
    if(tab!=='images')return
    let active=true;let off:(()=>void)|undefined
    void getCurrentWindow().onDragDropEvent(event=>{if(active&&event.payload.type==='drop'){if(event.payload.paths.length!==1){notify(tx("每次请拖入一张图片"),'error');return}importFile.current(event.payload.paths[0]!)}}).then(value=>{if(active)off=value;else value()}).catch(()=>{})
    return()=>{active=false;off?.()}
  },[tab])
  async function pickImage(){await run(async()=>{const path=await open({multiple:false,filters:[{name:tx("图片"),extensions:['png','jpg','jpeg','webp']}]});if(typeof path==='string'){setImages(await libraryApi.importImage(path));notify(tx("图片已导入，相同内容不会重复占用空间"))}})}
  const editorDraft:Draft|undefined=editing?{...editing,topic:editing.name,createdAt:'',updatedAt:'',sellingPoints:''}:undefined
  return <section className="studio-library"><div className="mvp-actions" role="tablist" aria-label={tx("素材类型")}><UIButton role="tab" aria-selected={tab==='templates'} onClick={()=>{setTab('templates');setSearch('')}}>{tx("文案模板")}</UIButton><UIButton role="tab" aria-selected={tab==='images'} onClick={()=>{setTab('images');setSearch('')}}>{tx("图片素材")}</UIButton></div>
    {cloudEnabled && tab === 'templates' && <CloudTemplates
      template={templates.find(template => template.id === editing?.id)}
      disabled={busy}
      onImported={template => setTemplates(current => [template, ...current.filter(item => item.id !== template.id)])}
    />}
    {tab === 'templates' ? templateFolders.bar(templates,t => t.name) :
      imageFolders.bar(images.filter(libraryImage), i => i.name, i => <ImageTile image={i}/>)}
    <label className="mvp-search">{tx("搜索")}{tab==='templates'?tx("模板"):tx("图片")}<UIInput aria-label={tx("搜索素材")} value={search} onChange={e=>setSearch(e.target.value)} /></label>
    {tab==='templates'?<><UIButton disabled={busy} onClick={()=>setEditing(blank())}>{tx("创建模板")}</UIButton><div className="mvp-drafts"><div className="mvp-draft-list">{templateFolders.filter(templates).filter(t=>[t.name,t.title,t.category,t.body,t.tags].join(' ').toLowerCase().includes(search.toLowerCase())).map(t=><article key={t.id}>{templateFolders.move(t.id,t.name)}<UIButton onClick={()=>setEditing({...t})}>{t.name}</UIButton><p className="zv-platform-badge"><PlatformIcon platform={t.platform} size={16} decorative /><span>{platformLabel(t.platform)} · {t.category}</span></p>{t.updatedAt && <small>{tx("最近修改：")}{displayDate(t.updatedAt)}</small>}<div className="mvp-actions"><UIButton disabled={busy} onClick={()=>void run(async()=>{const draft=await libraryApi.toDraft(t.id);notify(tx("已复制为新草稿"));onCreated(draft)})}>{tx("复制为新草稿")}</UIButton><UIButton disabled={busy} onClick={()=>setConfirm({message:tx("删除模板“{{v0}}”？已经创建的草稿不会删除。", {v0: t.name}),run:async()=>{await libraryApi.deleteTemplate(t.id);setTemplates(old=>old.filter(v=>v.id!==t.id));setEditing(old=>old?.id===t.id?null:old);notify(tx("模板已删除"))}})}>{tx("删除模板")}</UIButton></div></article>)}{!templates.length&&<p className="mvp-empty">{tx("还没有模板。可从草稿保存，也可以直接创建。")}</p>}</div>
    {editing&&editorDraft&&<section><label>{tx("模板名称")}<UIInput aria-label={tx("模板名称")} maxLength={100} value={editing.name} onChange={e=>setEditing({...editing,name:e.target.value})}/></label><label>{tx("平台")}<UISelect aria-label={tx("模板平台")} value={editing.platform} onChange={e=>setEditing({...editing,platform:e.target.value as Platform})}><option value="xiaohongshu">{tx("小红书")}</option><option value="xianyu">{tx("闲鱼")}</option></UISelect></label><label>{tx("分类")}<UIInput aria-label={tx("模板分类")} maxLength={100} value={editing.category} onChange={e=>setEditing({...editing,category:e.target.value})}/></label><Editor draft={editorDraft} busy={busy} saveLabel={tx("保存模板")} onChange={d=>setEditing({...editing,title:d.title,body:d.body,tags:d.tags,imageSuggestion:d.imageSuggestion})} onSave={()=>void run(async()=>{const t=await libraryApi.saveTemplate(editing);setEditing(t);setTemplates(old=>[t,...old.filter(v=>v.id!==t.id)]);notify(tx("模板已保存"))})}/></section>}</div></>:<><div className="mvp-drop-zone"><UIButton disabled={busy} onClick={()=>void pickImage()}>{busy?tx("正在处理图片…"):tx("导入本地图片")}</UIButton><p>{tx("可拖入一张 PNG、JPEG 或 WebP；单张不超过 10 MB / 1600 万像素。复制到本地素材库，不移动原文件。")}</p></div><LibraryImageMove.Provider value={imageFolders.move}><MediaCollection images={imageFolders.filter(images).filter(libraryImage).filter(i=>i.name.toLowerCase().includes(search.toLowerCase()))}/></LibraryImageMove.Provider>{!images.length&&<p>{tx("尚未导入图片。")}</p>}</>}
    {confirm&&<UIDialog title={tx("确认删除")} onClose={() => setConfirm(null)}><p>{confirm.message}</p><div className="mvp-actions"><UIButton onClick={()=>setConfirm(null)}>{tx("取消")}</UIButton><UIButton disabled={busy} onClick={()=>{const action=confirm.run;setConfirm(null);void run(action)}}>{tx("确认删除")}</UIButton></div></UIDialog>}
  </section>
}
