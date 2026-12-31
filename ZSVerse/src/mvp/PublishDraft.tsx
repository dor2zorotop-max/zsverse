import {label as uiLabel} from '../web/siteLocale'
import {useRef,useState} from 'react'
import ImageThumbnail from './ImageThumbnail'
import {libraryApi,libraryError,type LibraryImage} from './libraryApi'
import type {Draft,Platform} from './api'
import { PlatformIcon } from '../components/PlatformIcon'
import { platformLabel } from '../features/platform/api'
import {UIButton,UISelect,UIDialog,UITextArea,UIInput} from './ui'
import {tx} from './locale'
import {notify} from './toast'
export default function PublishDraft({draft,onSave}:{draft:Draft;onSave:()=>Promise<void>}){
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false)
 const [platform,setPlatform]=useState<Platform>(draft.platform)
 const [bundle,setBundle]=useState<Awaited<ReturnType<typeof libraryApi.exportPackage>>|null>(null)
 const [images,setImages]=useState<LibraryImage[]>([])
 const [records,setRecords]=useState<Awaited<ReturnType<typeof libraryApi.publicationRecords>>>([])
 const [url,setUrl]=useState('')
 const running=useRef(false)
 async function start(){await run(async()=>{setBundle(null);setUrl('');const [all,history]=await Promise.all([libraryApi.images(),libraryApi.publicationRecords(draft.id)]);setImages(all.filter(i=>i.draftIds.includes(draft.id)));setRecords(history);setOpen(true)})}
 function move(index:number,delta:number){setImages(old=>{const next=[...old];const source=next[index],target=next[index+delta];if(!source||!target)return old;next[index]=target;next[index+delta]=source;return next});setBundle(null)}
 async function run(action:()=>Promise<void>){if(running.current)return;running.current=true;setBusy(true);try{await action()}catch(e){notify(libraryError(e),'error')}finally{running.current=false;setBusy(false)}}
 return <><UIButton disabled={busy} onClick={()=>void start()}>{tx('发布')}</UIButton>{open&&<UIDialog title={tx('准备发布')} onClose={()=>setOpen(false)}><p>{tx('自动发布暂未启用，当前为半自动发布模式')}</p><label>{tx('发布平台')}<UISelect aria-label={tx('发布平台')} value={platform} disabled={busy} onChange={e=>{setPlatform(e.target.value as Platform);setBundle(null)}}><option value="xiaohongshu">{tx('小红书')}</option><option value="xianyu">{tx('闲鱼')}</option></UISelect></label><p>{uiLabel("请先在草稿编辑器修改标题和正文。以下为发布预览；图片顺序将用于导出。")}</p><ol className="workflow-reference-grid">{images.map((image,index)=><li key={image.id}><ImageThumbnail image={image} group={images}/><span>{index+1}. {image.name}</span><UIButton disabled={busy||index===0} onClick={()=>move(index,-1)}>{uiLabel("上移")}</UIButton><UIButton disabled={busy||index===images.length-1} onClick={()=>move(index,1)}>{uiLabel("下移")}</UIButton></li>)}</ol><UITextArea aria-label={tx('待发布文案')} readOnly rows={8} value={bundle?.text??`${draft.title}\n\n${draft.body}\n\n${draft.tags}`}/>
 <UIButton disabled={busy} onClick={()=>void run(async()=>{await onSave();setBundle(await libraryApi.exportPackage(draft.id,platform,images.map(i=>i.id)));notify(tx('待发布包已生成，尚未发布'))})}>{busy?tx('正在准备发布包…'):tx('保存并生成待发布包')}</UIButton>
 {bundle&&<><p>{tx('图片数量：{{count}}',{count:bundle.imageCount})}</p><div className="mvp-actions"><UIButton disabled={busy} onClick={()=>void run(async()=>{await navigator.clipboard.writeText(bundle.text);notify(tx('文案已复制'))})}>{tx('一键复制文案')}</UIButton><UIButton disabled={busy} onClick={()=>void run(async()=>{await libraryApi.openFolder(bundle.directory);notify(tx('图片目录已打开'))})}>{tx('打开图片目录')}</UIButton></div></>}
 <p role="status">{bundle?'已准备发布包，等待你在目标平台确认':'尚未准备发布包'}</p><UIButton disabled={busy||!bundle} onClick={()=>void run(async()=>{await libraryApi.openPlatform(platform);notify(tx('平台页面已打开，请自行确认发布'))})}>{tx('打开目标平台页面')}</UIButton>
 <section aria-label={uiLabel("发布结果记录")}><h3>{uiLabel("发布结果记录")}</h3><p>{uiLabel("仅记录你的人工确认，不代表已通过平台接口验证。")}</p><label>{uiLabel("发布链接（可选）")}<UIInput aria-label="发布链接" value={url} maxLength={2000} disabled={busy} onChange={e=>setUrl(e.target.value)}/></label><div className="mvp-actions"><UIButton disabled={busy||!bundle} onClick={()=>void run(async()=>{setRecords(await libraryApi.publicationRecords(draft.id,{platform,status:'published',url}));notify('已记录人工确认的发布结果')})}>{uiLabel("我已在平台完成发布")}</UIButton><UIButton disabled={busy||!bundle} onClick={()=>void run(async()=>{setRecords(await libraryApi.publicationRecords(draft.id,{platform,status:'failed',url}));notify('已记录发布未完成')})}>{uiLabel("记录发布未完成")}</UIButton></div>{records.map(record=><p key={record.id} className="zv-platform-badge"><span>{record.recordedAt} ·</span><PlatformIcon platform={record.platform} size={16} decorative /><span>{platformLabel(record.platform)} · {record.status==='published'?'人工确认已发布':'发布未完成'} {record.url}</span></p>)}</section>
 </UIDialog>}</>
}
