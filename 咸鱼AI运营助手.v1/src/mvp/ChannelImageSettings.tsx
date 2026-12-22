import {useEffect,useState} from 'react'
import {libraryApi,libraryError,type ImageCapability} from './libraryApi'
import ImageSettings from './ImageSettings'
import {tx} from './locale'
import {notify} from './toast'
export default function ChannelImageSettings(){
 const [capability,setCapability]=useState<ImageCapability|null>(null)
 useEffect(()=>{let active=true;void libraryApi.imageCapability().then(v=>{if(active)setCapability(v)}).catch(e=>notify(libraryError(e),'error'));return()=>{active=false}},[])
 return <section><h2>{tx('AI 通道 / API 配置')}</h2><p>{tx('聊天、图片问答、生图和改图可能产生第三方费用；金额以服务商账单为准。点击发送即发起请求，不再逐次弹窗。停止只取消本地请求，上游仍可能处理或计费。')}</p>{capability?.channelId?<ImageSettings key={capability.configToken??capability.channelId} capability={capability} disabled={false} onSaved={setCapability}/>:<p>{tx('请先保存统一 AI 通道，然后补充图片参数。')}</p>}</section>
}
