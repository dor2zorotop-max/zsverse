import {expect,it} from 'vitest'
import {assistantImageOptions,billableOperation,routeMessage,imageCount,imageAspect,generationDefaults} from './imageChat'
const portraitRequest='生成一张写实商业时尚人物写真，画面中只有一位明确成年、约28岁的女性模特，腰部以上构图，竖版3:4构图。'
it.each([
 portraitRequest,'帮我生成一张人物写真','画一张图','生成商品图','请生成一张柔和自然光下具有真实皮肤纹理和精致服装细节的成年人物肖像',
 '生成一张图片，不要添加文字或水印','请根据以下提示词生成一张人物写真','Create a realistic fashion portrait of an adult woman',
])('explicit visual creation routes to Images with or without history: %s',text=>{
 expect(routeMessage(text,false)).toBe('text');expect(routeMessage(text,true)).toBe('text')
})
it.each([
 '帮我优化这段生图提示词','帮我优化这段生图提示词：生成一张人物写真','帮我写一段生成一张人物写真的提示词',
 '生成一张人物写真的提示词','帮我修改提示词，把原图中的人物移除','不要生成图片，只输出提示词','如何生成一张人物写真？',
 '请给我生成商品图的建议参数','请翻译这个 prompt: generate a photo','只要正向提示词和负面提示词，不要画图',
])('prompt authoring stays text even with image history or uploads: %s',text=>{
 expect(routeMessage(text,false)).toBe('chat');expect(routeMessage(text,true,true)).toBe('chat')
})
it('explicit visual analysis without an image still requires image input instead of text-only guessing',()=>{
 expect(routeMessage('这张图片是什么内容',false)).toBe('vision')
 expect(routeMessage('这张图片是什么内容',true)).toBe('vision')
 expect(routeMessage('把原图中的人物移除',true)).toBe('edit')
})
it('routes normal chat, actual visual questions, generation and edits separately',()=>{
 expect(routeMessage('你好',false)).toBe('chat')
 expect(routeMessage('你好',true)).toBe('chat')
 expect(routeMessage('如何写产品介绍？',false)).toBe('chat')
 expect(routeMessage('请详细描述这张图片的内容。',true)).toBe('vision')
 expect(routeMessage('这张图片中的包是什么颜色？',true)).toBe('vision')
 expect(routeMessage('如果将刚才裙子的颜色改成蓝色，应该怎么描述？',true)).toBe('vision')
 expect(routeMessage('帮我生成一张黑色手提包的电商商品图。',true)).toBe('text')
 expect(routeMessage('把图片中的包改成蓝色，背景保持不变',true)).toBe('edit')
})
it.each(['把左边的女人去掉。','只把衣服改成黑色，其他保持不变。','将背景改成白色。','保留人物姿势，只替换手里的包。'])('dispatches explicit editing: %s',text=>{expect(routeMessage(text,true)).toBe('edit')})
it.each(['帮我想一个标题','讲一个笑话','什么是电商？'])('history images cannot hijack ordinary chat: %s',text=>expect(routeMessage(text,true)).toBe('chat'))
it('does not silently generate when editing has no target',()=>expect(routeMessage('把左边的女人去掉',false)).toBe('edit'))
it.each([
 ['帮我生成两张独立的电商产品图',2],['生成一张图片，画面中有两个人',1],['帮我生成图片',1],['生成三张',3],['生成 2 张',2],['生成1张',1],['生成 3 张',3],['六张独立图片',6]
])('parses picture count separately from scene objects: %s',(text,count)=>expect(imageCount(text)).toBe(count))
it.each(['生成零张','生成7张','生成十张','生成-1张','生成1.5张','生成两张，再生成三张'])('rejects unsupported or conflicting count: %s',text=>expect(()=>imageCount(text)).toThrow())
it('uses explicit count before dropdown, rejects invalid dropdown and preserves prompt',()=>{
 expect(imageCount('两张独立图片',6)).toBe(2);expect(imageCount('一张图片两个人',6)).toBe(1);expect(imageCount('产品图',4)).toBe(4);expect(()=>imageCount('产品图',9)).toThrow()
})
it.each(['横竖比3：4','宽高比 3:4','比例为3/4','3:4','aspect ratio 3:4'])('parses explicit ratio before dropdown: %s',text=>expect(imageAspect(text,'1:1')).toBe('3:4'))
it.each(['比例3:5','比例0:4','3:4，16:9'])('rejects unsupported/conflicting ratios: %s',text=>expect(()=>imageAspect(text)).toThrow())
it('uses configured defaults, then restores this conversation generation parameters',()=>{
 expect(imageAspect('白色背景产品照','3:4')).toBe('3:4')
 expect(generationDefaults(undefined,{count:2,aspect:'3:4'})).toEqual({count:2,aspect:'3:4'})
 expect(generationDefaults({id:'a',title:'',updatedAt:'',messages:[{id:'m',role:'user',createdAt:'',text:'产品照',intent:'text',imageIds:[],status:'saved',requestedCount:3,requestedAspect:'16:9'}]},{count:2,aspect:'3:4'})).toEqual({count:3,aspect:'16:9'})
})

it.each([['chat','text_chat'],['text','image_generation'],['vision','vision'],['edit','image_edit'],['local',null],['reference',null]] as const)('billing estimate maps %s to %s without generating local-image charges',(intent,expected)=>{expect(billableOperation(intent)).toBe(expected)})


it('uses the same image count and size for assistant pricing and dispatch',()=>{
 expect(assistantImageOptions('生成两张 3:4 商品图',false)).toEqual({count:2,size:'1152x1536'})
 expect(assistantImageOptions('Create two portraits at 16:9',false)).toEqual({count:2,size:'1536x864'})
 expect(assistantImageOptions('Create two portraits',true)).toBeNull()
 expect(assistantImageOptions('生成 5 张图',false)).toBeNull()
 expect(assistantImageOptions('生成一张 7:1 图片',false)).toBeNull()
 expect(routeMessage('参考所选图片生成一张海报',true,true)).toBe('edit')
 expect(routeMessage('生成一张海报',true,false)).toBe('text')
})
