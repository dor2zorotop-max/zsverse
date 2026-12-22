import {useSyncExternalStore} from 'react'
import {libraryApi,libraryError} from './libraryApi'
import {imagesChanged} from './imageWorkflow'
import {notify} from './toast'
import {tx} from './locale'

export type ImageTask={taskId:string;draftId:string;targetImageId?:string;kind:'create'|'edit'|'regenerate';startedAt:number;status:'running'|'success'|'error';message:string}
let tasks:ImageTask[]=[]
const listeners=new Set<()=>void>()
const subscribe=(fn:()=>void)=>{listeners.add(fn);return()=>{listeners.delete(fn)}}
const snapshot=()=>tasks
function publish(){for(const fn of listeners)fn()}
export function useImageTasks(){return useSyncExternalStore(subscribe,snapshot,snapshot)}
export function taskMatches(t:ImageTask,draftId:string,targetImageId?:string){return targetImageId?t.targetImageId===targetImageId:!t.targetImageId&&t.draftId===draftId}
export function imageTaskRunning(draftId:string,targetImageId?:string){return tasks.some(t=>taskMatches(t,draftId,targetImageId)&&t.status==='running')}
// In-memory tasks outlive views, but are deliberately not restored after an app restart.
// The backend owns the request timeout and releases its target lock before returning.
export async function runImageTask(input:Parameters<typeof libraryApi.generateImage>[0],kind:ImageTask['kind']=input.options?.parentId?'regenerate':'create'){
 const targetImageId=input.options?.parentId
 if(imageTaskRunning(input.draftId,targetImageId))throw {code:'MVP_GENERATION_BUSY'}
 const taskId=crypto.randomUUID()
 tasks=[...tasks.filter(t=>t.status!=='running'&&!taskMatches(t,input.draftId,targetImageId)).slice(-99),...tasks.filter(t=>t.status==='running'),{taskId,draftId:input.draftId,targetImageId,kind,startedAt:Date.now(),status:'running',message:''}];publish()
 try{
  const result=await libraryApi.generateImage(input)
  tasks=tasks.map(t=>t.taskId===taskId?{...t,status:'success'}:t);publish();imagesChanged()
  notify(tx('已生成 {{count}} 张配图',{count:input.options?.count??1}))
  return result
 }catch(e){const message=libraryError(e);tasks=tasks.map(t=>t.taskId===taskId?{...t,status:'error',message}:t);publish();notify(message,'error');throw e}
}
