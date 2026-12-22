import { zip } from 'fflate'
import type { Draft } from '../mvp/api'
import type { LibraryImage } from '../mvp/libraryApi'
import type { PublishStorage } from '../features/platform/PublishCenter'
import { AssetImage, AssetUpload } from './Assets'
import { assetsApi, downloadFile, openPlatformUrl, workspaceApi, type Asset } from './api'

function libraryImage(asset: Asset, draftIds: string[] = []): LibraryImage {
  return {id:asset.id,name:asset.name,createdAt:asset.createdAt,sizeBytes:asset.sizeBytes,missing:false,draftIds}
}

function Thumbnail({image}: {image: LibraryImage}) {
  return <AssetImage compact asset={{...image,contentType:''}}/>
}

function Import({onImported}: {onImported: (images: LibraryImage[]) => void}) {
  return <AssetUpload onUploaded={asset=>onImported([libraryImage(asset)])}/>
}

function preview(id: string) {
  return assetsApi.read(id).then(blob=>new Promise<string>((resolve,reject)=>{
    const reader = new FileReader()
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('图片读取失败。'))
    reader.onerror = () => reject(new Error('图片读取失败。'))
    reader.readAsDataURL(blob)
  }))
}

export function createPublishStorage(): PublishStorage {
  const drafts = new Map<string, {value: Draft; revision: number}>()
  let lastBundle: {name: string; blob: Blob} | undefined
  async function save(input: Draft) {
    const previous = drafts.get(input.id)
    const saved = await workspaceApi.save('draft',input.id,previous?.revision ?? 0,input)
    drafts.set(input.id,saved)
    return saved.value
  }
  return {
    Thumbnail,
    Import,
    drafts: {
      async list() {
        const response = await workspaceApi.list()
        drafts.clear()
        for (const entry of response.entries) if (entry.kind === 'draft' && entry.value) {
          drafts.set(entry.id,{revision:entry.revision,value:entry.value as Draft})
        }
        return Array.from(drafts.values(), row=>row.value)
      },
      save,
    },
    images: {
      async images() {
        return (await assetsApi.list()).entries.map(asset=>libraryImage(asset,
          Array.from(drafts.values()).filter(row=>row.value.cloudAssetIds?.includes(asset.id)
            || row.value.referenceImages?.some(r=>r.id===asset.id)).map(row=>row.value.id)))
      },
      async link(id,draftId,linked) {
        const draft = drafts.get(draftId)?.value
        if (!draft) throw new Error('云草稿不存在。')
        const references = (draft.referenceImages ?? []).filter(reference=>reference.id!==id)
        const cloudAssetIds = (draft.cloudAssetIds ?? []).filter(assetId=>assetId!==id)
        if (linked) {
          references.push({id,purpose:'reference'})
          cloudAssetIds.push(id)
        }
        await save({...draft,referenceImages:references,cloudAssetIds})
      },
      preview,
      async exportPackage(draftId,platform,imageIds = []) {
        const draft = drafts.get(draftId)?.value
        if (!draft) throw new Error('云草稿不存在。')
        const text = draft.body + (draft.tags.trim() ? '\n\n' + draft.tags : '')
        const encoder = new TextEncoder()
        const files: Record<string, Uint8Array> = {
          'title.txt': encoder.encode(draft.title),
          'content.txt': encoder.encode(text),
          'publish-info.json': encoder.encode(JSON.stringify({platform,draftId,imageIds},null,2)),
        }
        const images = await Promise.all(imageIds.map(id=>assetsApi.read(id)))
        const formats: Record<string,string> = {'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}
        for (const [index,image] of images.entries()) {
          const format = formats[image.type]
          if (!format) throw new Error('有一张图片的格式不受支持。')
          files[`images/${String(index+1).padStart(2,'0')}.${format}`] = new Uint8Array(await image.arrayBuffer())
        }
        const zipped = await new Promise<Uint8Array>((resolve,reject)=>zip(files,{level:0},(error,data)=>error ? reject(error) : resolve(data)))
        const bytes = new Uint8Array(zipped.length)
        bytes.set(zipped)
        const name = `ZSVerse-${platform}-${draftId}.zip`
        lastBundle = {name,blob:new Blob([bytes],{type:'application/zip'})}
        downloadFile(lastBundle.blob,name)
        return {directory:name,text,imageCount:imageIds.length}
      },
      async openFolder() {
        if (!lastBundle) throw new Error('请先生成发布包。')
        downloadFile(lastBundle.blob,lastBundle.name)
      },
      openPlatform(platform) {
        return openPlatformUrl({
          xiaohongshu: 'https://creator.xiaohongshu.com/publish/publish?target=image',
          xianyu: 'https://www.goofish.com/publish',
          douyin: 'https://creator.douyin.com/creator-micro/content/upload',
        }[platform])
      },
    },
  }
}
