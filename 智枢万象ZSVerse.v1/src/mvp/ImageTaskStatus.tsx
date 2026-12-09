import {Spin} from 'antd'
import {tx} from './locale'
import {useImageTasks} from './imageTasks'
export function ImageTaskStatus({imageId,draftId,summary=false}:{imageId?:string;draftId?:string;summary?:boolean}){
 const items=useImageTasks().filter(t=>summary?(!draftId||t.draftId===draftId)&&t.status!=='success':!!imageId&&t.targetImageId===imageId)
 return <>{items.map(t=><div key={t.taskId} className={`workflow-image-task ${t.status}`} role="status">{t.status==='running'?<><Spin size="small"/><span>{tx(t.kind==='create'?'正在生成新图':t.kind==='edit'?'正在修改图片':'正在重新生成图片')}</span><span>{tx('配图生成中，关闭预览后仍会继续…')}</span></>:t.status==='error'?t.message:tx('新图片已保存')}</div>)}</>
}
