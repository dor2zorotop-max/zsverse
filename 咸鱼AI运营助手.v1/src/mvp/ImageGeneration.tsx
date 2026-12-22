import {imageAspects,imagesChanged} from './imageWorkflow'
import {tx} from './locale'
import {UIButton,UIDialog,UISelect,UIInput} from './ui'
import {useEffect,useState} from 'react'
import {libraryApi,libraryError,type ImageCapability,type LibraryImage,type ImageAction} from './libraryApi'
import {notify} from './toast'
import {useImageTasks,runImageTask,imageTaskRunning,taskMatches} from './imageTasks'
import ImageImport from './ImageImport'
import {useLibraryImages} from './useLibraryImages'
import { AiGenerationState } from '../components/AiGenerationState'

type Approval={draftId:string;parentId?:string;capability:ImageCapability;prompt:string;count:number;aspect:string;action:ImageAction;references:LibraryImage[];supported:boolean}
export default function ImageGeneration({draftId,prompt,onGenerated,parentId,initialAspect}:{draftId:string;prompt:string;onGenerated:(images:LibraryImage[])=>void;parentId?:string;initialAspect?:string}){
 const [capability,setCapability]=useState<ImageCapability|null>(null),[count,setCount]=useState(1),[aspect,setAspect]=useState('1:1')
 const [confirmation,setConfirmation]=useState<Approval|null>(null),[extras,setExtras]=useState<LibraryImage[]>([]),[attach,setAttach]=useState(false),[preparing,setPreparing]=useState(false)
 const {images}=useLibraryImages()
 const tasks = useImageTasks()
 const runningTask = tasks.find(t => taskMatches(t, draftId, parentId) && t.status === 'running')
 const busy = !!runningTask
 const supported=capability?.supportsReferenceInput===true
 const refs=[...images.filter(i=>i.id===parentId||!!draftId&&i.draftIds.includes(draftId)),...extras].filter((i,n,a)=>a.findIndex(v=>v.id===i.id)===n)
 useEffect(()=>{let active=true;void libraryApi.imageCapability().then(value=>{if(active){setCapability(value);setCount(parentId?1:value.config?.preferences?.count??1);setAspect(initialAspect??value.config?.preferences?.aspect??'1:1')}}).catch(e=>notify(libraryError(e),'error'));return()=>{active=false}},[])
 async function begin(action:ImageAction=parentId?'regenerate_from_prompt':supported&&refs.length?'generate_with_reference':'generate_from_prompt'){
  if(busy||preparing||confirmation)return
  if(!prompt.trim()){notify(tx('请先填写配图建议 / AI 生图提示词'),'error');return}
  if(action==='edit_existing_image'||action==='generate_with_reference'&&!supported){notify(tx('当前配置仅支持文生图，不支持将当前图作为参考输入'),'error');return}
  if(!capability?.available){notify(tx('当前未配置可用图片模型'),'error');return}
  setPreparing(true)
  try{
   const sendReferences=action==='generate_with_reference'&&supported
   const current=sendReferences?await libraryApi.images():[]
   const ids=new Set([...current.filter(i=>i.id===parentId||!!draftId&&i.draftIds.includes(draftId)).map(i=>i.id),...extras.map(i=>i.id)])
   const references=current.filter(i=>ids.has(i.id))
   if(sendReferences&&(parentId&&!references.some(i=>i.id===parentId)||extras.some(e=>!references.some(i=>i.id===e.id))||references.some(i=>i.missing)))throw {code:'IMAGE_MISSING'}
   if(references.length>9)throw {code:'IMAGE_REFERENCE_LIMIT'}
   setConfirmation({draftId,parentId,capability,prompt,count,aspect,action,references,supported:sendReferences})
  }catch(e){notify(libraryError(e),'error')}finally{setPreparing(false)}
 }
 async function generate(){
  if(!confirmation||imageTaskRunning(confirmation.draftId,confirmation.parentId))return
  const approved=confirmation;setConfirmation(null)
  try{const result=await runImageTask({draftId:approved.draftId,channelId:approved.capability.channelId,model:approved.capability.model,prompt:approved.prompt,confirmed:true,configToken:approved.capability.configToken,options:{action:approved.action,count:approved.count,aspect:approved.aspect,...(approved.parentId?{parentId:approved.parentId}:{}),referenceIds:approved.references.map(i=>i.id),allowWithoutReferences:!approved.supported,edit:false}},approved.parentId?'regenerate':'create');onGenerated(result)}catch{/* Global task owns errors, including after this component unmounts. */}
 }
 return <section className="mvp-image-generation"><h3>{tx('AI 配图')}</h3>
 {!capability&&<p>{tx('正在检查图片能力…')}</p>}
 {capability&&!capability.available&&<p>{tx('当前未配置可用图片模型')} · {tx('请到设置中的 AI 通道 / API 配置补充图片模型。')}</p>}
 <div className="mvp-options"><label>{tx('本次生成数量')}<UISelect aria-label={tx('本次生成数量')} value={count} disabled={busy} onChange={e=>setCount(Number(e.target.value))}>{(supported?[1]:[1,2,3,4,5,6]).map(n=><option key={n} value={n}>{n}</option>)}</UISelect></label><label>{tx('本次横竖比')}<UISelect aria-label={tx('本次横竖比')} value={aspect} disabled={busy} onChange={e=>setAspect(e.target.value)}>{imageAspects.map(r=><option key={r}>{r}</option>)}</UISelect></label></div>
 {supported&&<p className="mvp-hint">{tx('当前图片工具每次返回1张，不会拆分为多次收费请求。')}</p>}
 {parentId&&supported&&<><ImageImport label={tx('上传参考图')} disabled={busy} onImported={async imported=>{if(attach&&draftId){for(const image of imported)await libraryApi.link(image.id,draftId,true)}setExtras(old=>[...old,...imported.filter(i=>!old.some(o=>o.id===i.id))]);imagesChanged()}}/>{draftId&&<label className="workflow-inline-checkbox"><UIInput type="checkbox" checked={attach} disabled={busy} onChange={e=>setAttach(e.target.checked)}/>{tx('将追加参考图加入当前草稿图片集')}</label>}<small>{tx('未勾选时仅用于本次参考，托管图片仍保留在图片草稿库。')}</small>{extras.map(i=><div className="mvp-actions" key={i.id}>{i.name}<UIButton disabled={busy} onClick={()=>setExtras(old=>old.filter(v=>v.id!==i.id))}>{tx('移除本次参考')}</UIButton></div>)}</>}
 <p className="mvp-hint">{supported?(parentId?tx('参考图修改会发送下列图片内容；按提示词生成新图不发送图片。不保证局部像素编辑。'):tx('会发送当前草稿图片、当前预览图和追加参考图的真实图片内容；不保证局部像素编辑。')):tx('当前 Images API 仅发送提示词，不发送任何参考图片。当前图、草稿图和追加图均不会被模型看到。')}</p>
 {supported&&!!refs.length&&<p className="workflow-reference-names">{tx('参考图片：')}{refs.map(i=>i.name).join('、')}</p>}
 <p className="mvp-hint">{tx('使用当前可编辑的配图建议；新图片自动保存，原图保留。比例是否可用以服务商支持为准。')}</p>
 <div className="mvp-actions"><UIButton disabled={busy||preparing||!capability} onClick={()=>void begin()}>{busy?tx('正在生成配图，请稍候…'):parentId?tx('重新生成（仅按提示词）'):tx('AI 生成配图')}</UIButton>{parentId&&<UIButton disabled={busy||preparing||!capability?.available||!supported} onClick={()=>void begin('generate_with_reference')}>{tx('参考当前图风格再生成')}</UIButton>}{parentId&&<UIButton disabled title={tx('当前通道未配置经过验证的图片编辑接口')}>{tx('编辑当前图片')}</UIButton>}</div>
 {parentId&&<p>{tx('按当前提示词生成新图只使用文字，不会覆盖当前图片。')}</p>}
 {parentId&&!supported&&capability&&<p>{tx('当前配置仅支持文生图，不支持将当前图作为参考输入')}{tx('如需参考图修改，请在设置中选择已确认支持图片输入的服务。')}</p>}
 {runningTask && <AiGenerationState key={runningTask.taskId} startedAt={runningTask.startedAt} image label={tx('配图生成中，关闭预览后仍会继续…')} />}
 {confirmation&&<UIDialog title={tx('确认图片调用费用')} onClose={()=>setConfirmation(null)}><p>{tx('使用 {{channel}} / {{model}}，生成 {{count}} 张图片，比例 {{aspect}}。可能产生费用，价格以服务商账单为准。',{channel:confirmation.capability.channelName,model:confirmation.capability.model,count:confirmation.count,aspect:confirmation.aspect})}</p><p>{confirmation.supported?tx('将发送以下参考图片：'):tx('本次不会发送任何图片，仅发送下面的提示词。')}</p>{confirmation.supported&&<ul>{confirmation.references.map(i=><li key={i.id}>{i.name}</li>)}</ul>}<p className="workflow-prompt-preview">{confirmation.prompt}</p><div className="mvp-actions"><UIButton onClick={()=>setConfirmation(null)}>{tx('取消')}</UIButton><UIButton disabled={busy} onClick={()=>void generate()}>{tx('确认费用并生成 {{count}} 张',{count:confirmation.count})}</UIButton></div></UIDialog>}
 </section>
}
