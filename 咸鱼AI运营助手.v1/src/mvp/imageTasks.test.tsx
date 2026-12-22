import {act,render,screen,within} from '@testing-library/react'
import {beforeEach,expect,it,vi} from 'vitest'
import {libraryApi} from './libraryApi'
import {imageTaskRunning,runImageTask,useImageTasks} from './imageTasks'
import {ImageTaskStatus} from './ImageTaskStatus'
vi.mock('./libraryApi',()=>({libraryApi:{generateImage:vi.fn()},libraryError:(e:{code:string})=>e.code}))
vi.mock('./toast',()=>({notify:vi.fn()}))
const input=(draftId:string,parentId?:string)=>({draftId,channelId:'same-channel',model:'gpt-image-2',prompt:'主题配图',confirmed:true,options:{count:1,aspect:'1:1',parentId}})
function pending(){let resolve!:(v:[])=>void;let reject!:(e:unknown)=>void;const promise=new Promise<[]>((ok,no)=>{resolve=ok;reject=no});return {promise,resolve,reject}}
function View(){const tasks=useImageTasks();return <><output data-testid="tasks">{JSON.stringify(tasks)}</output><section aria-label="draft A"><ImageTaskStatus summary draftId="A"/></section><section aria-label="image A"><ImageTaskStatus imageId="a"/></section><section aria-label="image B"><ImageTaskStatus imageId="b"/></section></>}
beforeEach(()=>vi.clearAllMocks())
it('new images are draft tasks and never mark any existing image as generating',async()=>{
 const p=pending();vi.mocked(libraryApi.generateImage).mockReturnValue(p.promise)
 const view=render(<View/>);let job!:Promise<unknown>
 act(()=>{job=runImageTask(input('A'))})
 expect(within(screen.getByRole('region',{name:'draft A'})).getByText('正在生成新图')).toBeInTheDocument()
 expect(screen.getByRole('region',{name:'image A'})).toBeEmptyDOMElement()
 expect(screen.getByRole('region',{name:'image B'})).toBeEmptyDOMElement()
 expect(imageTaskRunning('B')).toBe(false);expect(imageTaskRunning('A','a')).toBe(false)
 const task=JSON.parse(screen.getByTestId('tasks').textContent!)[0]
 expect(task).toMatchObject({draftId:'A',kind:'create',status:'running'});expect(task.taskId).toBeTruthy();expect(task.startedAt).toBeGreaterThan(0)
 view.unmount();await act(async()=>{p.resolve([]);await job});expect(imageTaskRunning('A')).toBe(false)
})
it('two different targets run concurrently; a failed task releases only its target; duplicates are rejected',async()=>{
 const a=pending(),b=pending();vi.mocked(libraryApi.generateImage).mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise)
 render(<View/>);let ja!:Promise<unknown>,jb!:Promise<unknown>
 act(()=>{ja=runImageTask(input('A','a'),'edit').catch(e=>e);jb=runImageTask(input('B','b'),'regenerate')})
 expect(imageTaskRunning('other-draft','a')).toBe(true)
 await expect(runImageTask(input('B','a'))).rejects.toMatchObject({code:'MVP_GENERATION_BUSY'})
 expect(libraryApi.generateImage).toHaveBeenCalledTimes(2)
 await act(async()=>{a.reject({code:'API_ERROR',httpStatus:400});await ja})
 expect(imageTaskRunning('A','a')).toBe(false);expect(imageTaskRunning('B','b')).toBe(true)
 expect(screen.getByRole('region',{name:'image A'})).toHaveTextContent('API_ERROR')
 expect(screen.getByRole('region',{name:'image B'})).toHaveTextContent('正在重新生成图片')
 await act(async()=>{b.resolve([]);await jb});expect(imageTaskRunning('B','b')).toBe(false)
})
it('view unmount and reopening cannot cancel or overwrite target jobs',async()=>{
 const p=pending();vi.mocked(libraryApi.generateImage).mockReturnValue(p.promise)
 const view=render(<View/>);let job!:Promise<unknown>;act(()=>{job=runImageTask(input('A','a'),'edit')});view.unmount()
 render(<View/>);expect(screen.getByRole('region',{name:'image A'})).toHaveTextContent('正在修改图片')
 expect(screen.getByRole('region',{name:'image B'})).not.toHaveTextContent('正在修改图片')
 await act(async()=>{p.resolve([]);await job});expect(imageTaskRunning('A','a')).toBe(false)
})
it('a new application module does not restore stale running flags from localStorage',async()=>{
 localStorage.setItem('imageTasks',JSON.stringify([{status:'running',draftId:'A',targetImageId:'a'}]))
 vi.resetModules();const fresh=await import('./imageTasks')
 expect(fresh.imageTaskRunning('A','a')).toBe(false)
 localStorage.removeItem('imageTasks')
})
