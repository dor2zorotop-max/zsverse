import { useLibraryFolders } from '../components/LibraryFolders'
import { dissolveLibraryImage } from '../components/LibraryParticles'
import { Button } from '../components/GlassControls'
import {label as uiLabel} from './siteLocale'
import { useEffect, useRef, useState } from 'react'
import { Image, Modal } from 'antd'
import { Download, Maximize2, Trash2, Upload } from 'lucide-react'
import { UploadTile } from '../components/UploadTile'
import { assetsApi, downloadFile, type Asset } from './api'
import { EmptyData, LoadState, Panel, RefreshButton, useData, useOperation } from './shared'

export function AssetImage({ asset, compact, cache, thumbnail, actions, readAsset }: {thumbnail?: boolean; actions?: React.ReactNode; asset: Asset; compact?: boolean; cache?: Map<string,Blob>; readAsset?: (id: string, signal?: AbortSignal) => Promise<Blob>}) {
  const container = useRef<HTMLDivElement>(null)
  const [url, setUrl] = useState('')
  const [error, setError] = useState(false)
  const [nearby, setNearby] = useState(false)
  const [preview, setPreview] = useState(false)
  useEffect(() => {
    if (!container.current || typeof IntersectionObserver === 'undefined') {
      setNearby(true)
      return
    }
    let timer: number | undefined
    const observer = new IntersectionObserver(entries => {
      const entry = entries[entries.length - 1]
      if (!entry) return
      window.clearTimeout(timer)
      if (entry.isIntersecting) setNearby(true)
      else timer = window.setTimeout(() => setNearby(false), 1500)
    }, {rootMargin: '200px'})
    observer.observe(container.current)
    return () => {
      window.clearTimeout(timer)
      observer.disconnect()
    }
  }, [])
  const required = nearby || preview
  useEffect(() => {
    let active = true
    let objectUrl: string | undefined
    setUrl('')
    setError(false)
    if (!required) return
    const controller = new AbortController()
    const cached=cache?.get(asset.id)
    const reader = readAsset ?? assetsApi.read
    void (cached?Promise.resolve(cached):reader(asset.id, controller.signal)).then(blob=>{
      if (active) {
        if(cache && blob.size<=2*1024*1024){
          cache.delete(asset.id)
          cache.set(asset.id,blob)
          let bytes=Array.from(cache.values()).reduce((total,item)=>total+item.size,0)
          for(const [id,item] of cache){
            if(cache.size<=80 && bytes<=8*1024*1024)break
            cache.delete(id)
            bytes-=item.size
          }
        }
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      }
    }).catch(()=>{if(active)setError(true)})
    return ()=>{
      active=false
      controller.abort()
      if(objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [asset.id, required, cache, readAsset])
  return <div ref={container} className={actions ? 'zs-library-picture' : undefined} data-library-image={actions ? asset.id : undefined}>
    {actions && <div className="zs-library-bubbles">
      <button type="button" aria-label={uiLabel('图片预览')} title={uiLabel('图片预览')} disabled={!url} onClick={()=>setPreview(true)}><Maximize2 size={16}/></button>
      {actions}
    </div>}
    {url ? thumbnail ? <img src={url} alt="" loading="lazy"/> :
    <Image className={compact ? 'zv-asset-compact' : undefined} src={url} alt={asset.name} loading="lazy"
      preview={{open:preview,onOpenChange:setPreview}}/> :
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
      <UploadTile
        key={field}
        accept="image/png,image/jpeg,image/webp"
        label={uiLabel('选择本地图片')}
        ariaLabel={uiLabel('选择本地图片')}
        selectedName={file?.name}
        compact
        onFile={picked => setFile(picked)}
        onClear={() => setFile(null)}
      />
      <Button icon={<Upload size={16}/>} htmlType="submit" disabled={!file} loading={operation.busy}>{uiLabel("导入素材库")}</Button>
    </div>
  </form>
}

export default function Assets() {
  const folders = useLibraryFolders('cloud-image')
  const [cache]=useState(()=>new Map<string,Blob>())
  useEffect(()=>()=>cache.clear(),[cache])
  const data = useData(assetsApi.list)
  const operation = useOperation()
  const [remove, setRemove] = useState<Asset | null>(null)
  return <div className="zv-stack">
    {operation.feedback}
    <Panel title={uiLabel("图片素材")} actions={<RefreshButton busy={data.busy} onClick={()=>void data.reload()}/>}>
      <AssetUpload onUploaded={()=>void data.reload()}/>
      {folders.bar(data.value?.entries ?? [], item=>item.name, item=><AssetImage asset={item} cache={cache} thumbnail/>)}
      <LoadState error={data.error} busy={data.busy}>
        {data.value && (folders.filter(data.value.entries).length ?
          <div className="zv-asset-grid">{folders.filter(data.value.entries).map(item=><article key={item.id} className="zv-asset-tile">
            <AssetImage asset={item} cache={cache} actions={<>
              <button type="button" title={uiLabel("下载原图")} aria-label={uiLabel("下载原图")} disabled={operation.busy}
                onClick={()=>void operation.run(async()=>downloadFile(await assetsApi.read(item.id),item.name))}><Download size={16}/></button>
              {folders.move(item.id,item.name)}
            </>}/>
            <h3>{item.name}</h3><p className="zv-muted">{(item.sizeBytes / 1024).toFixed(0)} KB</p>
            <div className="zv-toolbar">
              <Button icon={<Download size={15}/>} disabled={operation.busy} onClick={()=>void operation.run(async()=>downloadFile(await assetsApi.read(item.id),item.name))}>{uiLabel("下载原图")}</Button>
              <Button danger icon={<Trash2 size={15}/>} disabled={operation.busy} onClick={()=>setRemove(item)}>{uiLabel("删除")}</Button>
            </div>
          </article>)}</div> : <EmptyData text={uiLabel("暂无图片素材")}/>)}
      </LoadState>
    </Panel>
    <Modal centered open={!!remove} title={uiLabel("确认删除图片？")} okText={uiLabel("删除")} cancelText={uiLabel("取消")} okButtonProps={{danger:true}} confirmLoading={operation.busy} onCancel={()=>setRemove(null)} onOk={()=>void operation.run(async()=>{
      if(!remove)return
      await assetsApi.remove(remove.id)
      dissolveLibraryImage(remove.id)
      cache.delete(remove.id)
      setRemove(null)
      await data.reload()
    })}><p>{remove?.name}</p></Modal>
  </div>
}
