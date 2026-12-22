import {beforeEach,expect,it,vi} from 'vitest'
import {fireEvent,render,screen,waitFor} from '@testing-library/react'
import {invoke} from '@tauri-apps/api/core'
import ResearchCenter from './ResearchCenter'
import LeadsCenter from './LeadsCenter'
import PublishCenter from './PublishCenter'
import Analysis from './Analysis'
import {defaultCriteria} from './api'
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}))
vi.mock('../../mvp/ImageImport',()=>({default:()=>null}))
vi.mock('../../mvp/ImageThumbnail',()=>({default:()=>null}))
const post={id:'post-1',platform:'xianyu',title:'MOCK 网站建设',summary:'合成验收资料',url:'https://www.goofish.com/item?id=mock',keyword:'网站建设',sourceType:'manual',authorization:'MANUAL_ONLY',acquiredAt:'2026-10-31T00:00:00Z',publishedAt:null,likes:null,favorites:5,comments:10,heat:100,completeness:2}
const comment={id:'comment-1',commentId:'comment-1',postId:post.id,publicNickname:'MOCK 访客',content:'合成评论：网站报价',sourcePostTitle:post.title,sourcePostUrl:post.url,platform:'xianyu',keyword:'网站建设',sourceType:'manual',authorization:'MANUAL_ONLY',retentionUntil:'2026-11-07T00:00:00Z',followupStatus:'pending'}
const draft={id:'draft-1',platform:'xianyu',title:'测试商品',body:'真实描述由人审核',tags:'#测试',sellingPoints:'服务说明',topic:'test',createdAt:'2026-10-31',updatedAt:'2026-10-31',imageSuggestion:''}
let requests:Record<string,unknown>[]
let override:((input:Record<string,unknown>)=>unknown)|undefined
beforeEach(()=>{vi.clearAllMocks();requests=[];override=undefined;vi.mocked(invoke).mockImplementation(async(command,args)=>{
 if(command==='billing_status')return {status:'not_configured',balance:null}
 if(command==='mvp_list_drafts'||command==='list_drafts')return [draft]
 if(command==='list_images')return []
 if(command==='mvp_save_draft'||command==='save_draft')return (args as {input:unknown}).input
 if(command==='export_draft_package')return {directory:'D:/synthetic-test',text:'测试商品\n真实描述由人审核',imageCount:0}
 if(command!=='platform_request')return undefined
 const input=(args as {input:Record<string,unknown>}).input;requests.push(input);const custom=override?.(input);if(custom!==undefined)return custom
 switch(input.action){case 'connections':return {entries:[{platform:'xiaohongshu',loginUrl:'https://www.xiaohongshu.com/explore',connected:true},{platform:'xianyu',loginUrl:'https://www.goofish.com/',connected:true},{platform:'douyin',loginUrl:'https://www.douyin.com/',connected:true}]};case 'posts':return {entries:[post],total:1};case 'jobs':return {entries:[]};case 'comments':return {entries:[comment]};case 'analyses':return {entries:[]};case 'leads':return {entries:[comment],total:1,stats:{selected:1,contacted:0,converted:0,highIntent:0,posts:1,comments:1,keywords:{网站建设:{leads:1,converted:0}}}};case 'history':return {entries:[]};case 'publish_list':return {entries:[]};case 'publish_save':return {id:'pub-1',state:'draft',document:input.document};default:return {saved:true}}
})})
it('keeps UNKNOWN and submits all filters to persistent manual-only research',async()=>{render(<ResearchCenter/>);await screen.findByText(post.title);expect(screen.getAllByText('UNKNOWN').length).toBeGreaterThan(0);fireEvent.change(screen.getByLabelText('检索关键词'),{target:{value:'网站建设，APP开发'}});fireEvent.change(screen.getByLabelText('帖子排序'),{target:{value:'heat'}});fireEvent.click(screen.getByText('检索已录入帖子'));await waitFor(()=>expect(requests).toContainEqual(expect.objectContaining({action:'search',criteria:expect.objectContaining({keywords:['网站建设','APP开发'],sort:'heat',weights:[.5,.3,.2]})})));expect(screen.getByText(/只录入你人工选定的公开内容/)).toBeInTheDocument();expect(requests.some(item=>item.action==='save_lead')).toBe(false)})
it('opens comments, requires a basis and saves one selected lead',async()=>{render(<ResearchCenter/>);fireEvent.click(await screen.findByText('查看评论与需求'));await screen.findByText(comment.content);expect(screen.getByRole('button',{name:'选为潜客线索'})).toBeDisabled();fireEvent.change(screen.getByLabelText('合法处理依据'),{target:{value:'隔离测试合成数据'}});fireEvent.click(screen.getByText('选为潜客线索'));await waitFor(()=>expect(requests).toContainEqual({action:'save_lead',comment_id:'comment-1',basis:'隔离测试合成数据'}));expect(screen.getByRole('button',{name:'开始分析'})).toBeDisabled()})
it('records server-side followup without client balance or identity',async()=>{render(<LeadsCenter/>);fireEvent.click(await screen.findByText('查看与跟进'));await screen.findByLabelText('更新跟进状态');fireEvent.change(screen.getByLabelText('更新跟进状态'),{target:{value:'refused'}});fireEvent.change(screen.getByLabelText('跟进备注'),{target:{value:'对方明确拒绝，不再联系'}});fireEvent.click(screen.getByText('保存跟进'));await waitFor(()=>expect(requests).toContainEqual({action:'followup',id:'comment-1',status:'refused',note:'对方明确拒绝，不再联系'}));await waitFor(()=>expect(screen.getByLabelText('更新跟进状态')).toBeDisabled())})
it('shows pending reconciliation and unknown usage rather than fake refund',async()=>{override=i=>i.action==='analyses'?{entries:[{id:'task-1',status:'pending_reconciliation',reserved:4,settled:0,ruleVersion:'test-rule',result:{simulated:true,text:'MOCK 待核对示例'}}]}:undefined;render(<Analysis target="comment-1"/>);await screen.findByText('待核对（额度仍冻结）');expect(screen.getByText('预览结果')).toBeInTheDocument();expect(screen.getByText(/Token UNKNOWN/)).toBeInTheDocument();expect(screen.getByText('MOCK 待核对示例')).toBeInTheDocument();expect(screen.queryByText('已释放额度')).not.toBeInTheDocument();expect(screen.getByRole('button',{name:'开始分析'})).toBeDisabled()})
it('persists publishing draft and exports only after checklist confirmation',async()=>{render(<PublishCenter/>);await waitFor(()=>expect(screen.getByLabelText('选择发布草稿').querySelectorAll('option')).toHaveLength(2));fireEvent.change(screen.getByLabelText('选择发布草稿'),{target:{value:draft.id}});expect(screen.getByRole('button',{name:'生成最终发布包'})).toBeDisabled();fireEvent.click(screen.getByText('保存发布准备'));await waitFor(()=>expect(requests).toContainEqual(expect.objectContaining({action:'publish_save',document:expect.objectContaining({title:draft.title,platform:'xianyu'})})));fireEvent.click(screen.getByRole('checkbox',{name:'我已检查内容和图片，理解仍需在官方平台确认'}));fireEvent.click(screen.getByText('生成最终发布包'));await screen.findByText(/D:\/synthetic-test/);expect(invoke).toHaveBeenCalledWith('export_draft_package',expect.objectContaining({platform:'xianyu',imageIds:[]}))})
it('reports disconnected research without invented results',async()=>{override=i=>{if(i.action==='posts')throw {code:'BILLING_NOT_CONFIGURED'}};render(<ResearchCenter/>);expect(await screen.findByText(/账户服务未就绪或请求被拒绝/)).toBeInTheDocument();expect(screen.queryByText(post.title)).not.toBeInTheDocument()})
it('imports a single manual post preserving unknown metrics',async()=>{render(<ResearchCenter/>);await screen.findByText(post.title);fireEvent.change(screen.getByLabelText('帖子标题'),{target:{value:'人工选择帖子'}});fireEvent.change(screen.getByLabelText('原帖链接'),{target:{value:post.url}});fireEvent.click(screen.getByText('保存人工帖子'));await waitFor(()=>expect(requests).toContainEqual(expect.objectContaining({action:'import_post',post:expect.objectContaining({sourceType:'manual',likes:null,publishedAt:null})})));expect(defaultCriteria.sort).toBe('comments')})

it('links selected local images to the export snapshot before package export',async()=>{
 const original=vi.mocked(invoke).getMockImplementation()!;
 vi.mocked(invoke).mockImplementation(async(command,args)=>{if(command==='list_images')return [{id:'image-1',name:'fixture.png',draftIds:[],missing:false,sizeBytes:50}];if(command==='image_preview')return 'data:image/png;base64,fixture';return original(command,args)});
 const OriginalImage=globalThis.Image;
 class LoadedImage {naturalWidth=600;naturalHeight=800;onload:(()=>void)|null=null;set src(_value:string){queueMicrotask(()=>this.onload?.())}}
 globalThis.Image=LoadedImage as unknown as typeof Image;
 try {render(<PublishCenter/>);await screen.findByRole('checkbox',{name:'fixture.png'});fireEvent.change(screen.getByLabelText('选择发布草稿'),{target:{value:draft.id}});fireEvent.click(screen.getByRole('checkbox',{name:'fixture.png'}));await screen.findByText('600 × 800');fireEvent.click(screen.getByRole('checkbox',{name:'我已检查内容和图片，理解仍需在官方平台确认'}));fireEvent.click(screen.getByRole('button',{name:'生成最终发布包'}));await screen.findByText(/D:\/synthetic-test/);
 const calls=vi.mocked(invoke).mock.calls;const link=calls.findIndex(c=>c[0]==='link_image'),exp=calls.findIndex(c=>c[0]==='export_draft_package');expect(link).toBeGreaterThan(-1);expect(exp).toBeGreaterThan(link);expect(calls[link]![1]).toEqual(expect.objectContaining({assetId:'image-1',linked:true}));
 }finally{globalThis.Image=OriginalImage}
})


it('resolves draft links before loading images and clears prior product details on draft switch',async()=>{
 let loaded=false
 const second={...draft,id:'draft-b',title:'另一件商品'}
 const original=vi.mocked(invoke).getMockImplementation()!
 vi.mocked(invoke).mockImplementation(async(command,args)=>{
  if(command==='mvp_list_drafts'||command==='list_drafts'){
   await Promise.resolve()
   loaded=true
   return [{...draft,cloudAssetIds:['b','a']},second]
  }
  if(command==='list_images')return ['a','b'].map(id=>({id,name:id+'.png',draftIds:loaded?[draft.id]:[]}))
  return original(command,args)
 })
 render(<PublishCenter/>)
 const select=screen.getByLabelText('选择发布草稿')
 await screen.findByRole('option',{name:second.title})
 fireEvent.change(select,{target:{value:draft.id}})
 expect(screen.getByRole('checkbox',{name:'b.png'})).toBeChecked()
 expect(screen.getByRole('button',{name:'上移 b.png'})).toBeDisabled()
 fireEvent.change(screen.getByLabelText('商品分类'),{target:{value:'旧分类'}})
 const review=screen.getByRole('checkbox',{name:'我已检查内容和图片，理解仍需在官方平台确认'})
 fireEvent.click(review)
 fireEvent.change(select,{target:{value:second.id}})
 expect(screen.getByLabelText('商品分类')).toHaveValue('')
 expect(review).not.toBeChecked()
 expect(screen.getByRole('checkbox',{name:'b.png'})).not.toBeChecked()
 expect(requests.some(r=>r.action==='publish_state')).toBe(false)
})
