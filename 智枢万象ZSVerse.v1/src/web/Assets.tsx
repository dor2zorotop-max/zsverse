import {label as uiLabel} from './siteLocale'
import { useEffect, useRef, useState } from 'react'
import { Button, Image, Modal } from 'antd'
import { Download, Trash2, Upload } from 'lucide-react'
import { assetsApi, downloadFile, type Asset } from './api'
import { EmptyData, LoadState, Panel, RefreshButton, useData, useOperation } from './shared'

export function AssetImage({ asset, compact }: {asset: Asset; compact?: boolean}) {
  const container = useRef<HTMLDivElement>(null)
  const [url, setUrl] = useState('')
  const [error, setError] = useState(false)
  useEffect(() => {
    let active = true
    let objectUrl: string | undefined
    setUrl('')
    setError(false)
    const controller = new AbortController()
    const load = () => void assetsApi.read(asset.id, controller.signal).then(blob=>{
      if (active) {
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      }
    }).catch(()=>{if(active)setError(true)})
    const observer = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(entries=>{
      if (entries.some(entry=>entry.isIntersecting)) {
        observer?.disconnect()
        load()
      }
    }, {rootMargin: '200px'})
    if (observer && container.current) observer.observe(container.current)
    else load()
    return ()=>{
      active=false
      observer?.disconnect()
      controller.abort()
      if(objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [asset.id])
  return <div ref={container}>{url ?
    <Image className={compact ? 'zv-asset-compact' : undefined} src={url} alt={asset.name} loading="lazy"/> :
    <div className="zv-asset-placeholder" role="status">{error ? uiLabel("预览无法读取") : uiLabel("正在加载图片")}</div>}
  </div>
}

export function AssetUpload({onUploaded}: {onUploaded: (asset: Asset) => void}) {
  const operation = useOperation()
  const [file, setFile] = useState<File | null>(null)
  const [field, setField] = useState(0)
  return <form className="zv-stack zv-upload" onSubmit={event=>{
    event.preventDefault()
    if (!file) return
    void operation.run(async()=>{
      if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024) {
        throw new Error(uiLabel("请选择不超过 8 MiB 的 PNG、JPEG 或 WebP 图片。"))
      }
      onUploaded(await assetsApi.upload(file,file.name))
      setFile(null)
      setField(current=>current+1)
      operation.setNotice(uiLabel("图片已保存到素材库。"))
    })
  }}>
    {operation.feedback}
    <div className="zv-toolbar">
      <label>{uiLabel("选择本地图片")}<input key={field} type="file" accept="image/png,image/jpeg,image/webp" onChange={event=>setFile(event.target.files?.[0] ?? null)}/></label>
      <Button icon={<Upload size={16}/>} htmlType="submit" disabled={!file} loading={operation.busy}>{uiLabel("导入素材库")}</Button>
    </div>
  </form>
}

export default function Assets() {
  const data = useData(assetsApi.list)
  const operation = useOperation()
  const [remove, setRemove] = useState<Asset | null>(null)
  return <div className="zv-stack">
    {operation.feedback}
    <Panel title={uiLabel("图片素材")} actions={<RefreshButton busy={data.busy} onClick={()=>void data.reload()}/>}>
      <AssetUpload onUploaded={()=>void data.reload()}/>
      <LoadState error={data.error} busy={data.busy}>
        {data.value && (data.value.entries.length ?
          <div className="zv-asset-grid">{data.value.entries.map(item=><article key={item.id} className="zv-asset-tile">
            <AssetImage asset={item}/>
            <h3>{item.name}</h3><p className="zv-muted">{(item.sizeBytes / 1024).toFixed(0)} KB</p>
            <div className="zv-toolbar">
              <Button icon={<Download size={15}/>} disabled={operation.busy} onClick={()=>void operation.run(async()=>downloadFile(await assetsApi.read(item.id),item.name))}>{uiLabel("下载原图")}</Button>
              <Button danger icon={<Trash2 size={15}/>} disabled={operation.busy} onClick={()=>setRemove(item)}>{uiLabel("删除")}</Button>
            </div>
          </article>)}</div> : <EmptyData text={uiLabel("暂无图片素材")}/>)}
      </LoadState>
    </Panel>
    <Modal centered open={!!remove} title={uiLabel("确认删除图片？")} okText="删除" cancelText="取消" okButtonProps={{danger:true}} confirmLoading={operation.busy} onCancel={()=>setRemove(null)} onOk={()=>void operation.run(async()=>{
      if(!remove)return
      await assetsApi.remove(remove.id)
      setRemove(null)
      await data.reload()
    })}><p>{remove?.name}</p></Modal>
  </div>
}
