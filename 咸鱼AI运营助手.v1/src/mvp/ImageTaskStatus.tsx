import {tx} from './locale'
import {useImageTasks} from './imageTasks'
import { AiGenerationState } from '../components/AiGenerationState'
export function ImageTaskStatus({imageId,draftId,summary=false}:{imageId?:string;draftId?:string;summary?:boolean}){
 const items=useImageTasks().filter(t=>summary?(!draftId||t.draftId===draftId)&&t.status!=='success':!!imageId&&t.targetImageId===imageId)
 return <>{items.map(task => (
   <div key={task.taskId} className={`workflow-image-task ${task.status}`}>
     {task.status === 'running'
       ? <AiGenerationState image startedAt={task.startedAt}
           label={tx(task.kind === 'create' ? '正在生成新图' : task.kind === 'edit' ? '正在修改图片' : '正在重新生成图片')} />
       : <span role="status">{task.status === 'error' ? task.message : tx('新图片已保存')}</span>}
   </div>
 ))}</>
}
