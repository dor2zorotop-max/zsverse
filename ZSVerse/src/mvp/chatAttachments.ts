import { invoke } from '@tauri-apps/api/core'
import { MAX_ATTACHMENTS, prepareChatBatch, type UploadedAttachment } from '../web/attachments'

export type PickedFile = {name: string; path?: string; contentType: string; data: string}
type Selection = {files: PickedFile[]; truncated: boolean}

function decodeFile({name, path, contentType, data}: PickedFile) {
  const raw = atob(data)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  const file = new File([bytes], name, {type: contentType})
  return {file, path, previewUrl: path ? `data:${contentType};base64,${data}` : undefined}
}

export async function selectChatFiles(current: UploadedAttachment[], files?: File[], dropped?: string[]) {
  const remaining = MAX_ATTACHMENTS - current.length
  const selection = files ? null : await invoke<Selection | null>('pick_chat_attachments', {remaining, dropped})
  const selected = files ? files.slice(0, remaining).map(file => ({file})) : selection?.files.map(decodeFile)
  if (!selected) return
  const added = await prepareChatBatch(current, selected)
  return {
    items: [...current, ...added],
    truncated: selection?.truncated || (files && files.length > remaining),
  }
}

export function chatSelection(items: UploadedAttachment[]) {
  const single = items.length === 1 ? items[0] : undefined
  const refs = single?.path && single.previewUrl
    ? [{path: single.path, name: single.name, preview: single.previewUrl}]
    : []
  return {items, refs, document: single?.document, selected: undefined, intent: 'auto' as const}
}

export function hasSingleImage(items: UploadedAttachment[]) {
  return items.length === 1 && items[0]?.kind === 'image'
}

export function pastedImage(items: UploadedAttachment[], intent: string) {
  if (!hasSingleImage(items) || items[0]?.path || (intent !== 'vision' && intent !== 'edit')) return
  const bytes = items[0]?.bytes
  if (!bytes?.length) throw new Error('附件读取失败，请重新选择。')
  return base64(bytes)
}

function base64(bytes: Uint8Array) {
  const blocks: string[] = []
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    blocks.push(String.fromCharCode(...bytes.subarray(offset, offset + 16384)))
  }
  return btoa(blocks.join(''))
}

export async function uploadChatFiles(items: UploadedAttachment[]) {
  const ids: string[] = []
  for (const item of items) {
    if (!item.bytes) throw new Error('附件读取失败，请重新选择。')
    const id = await invoke<string>('upload_chat_attachment', {
      id: item.id, contentType: item.contentType, data: base64(item.bytes),
    })
    ids.push(id)
  }
  return ids
}
