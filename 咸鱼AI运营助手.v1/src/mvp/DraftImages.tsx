import {tx} from './locale'
import ImageLibrary from './ImageLibrary'
export default function DraftImages({draftId}:{draftId:string}){
 return <aside className="workflow-draft-images"><h2>{tx('草稿图片')}</h2><ImageLibrary key={draftId} draftId={draftId} compact/></aside>
}
