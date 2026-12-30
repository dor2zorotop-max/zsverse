import { isDocumentFile, type AttachedDocument } from '../components/DocumentAttachment'
import { readDocument } from '../components/readDocument'
import { sendRaw } from './api'

export const MAX_ATTACHMENTS = 15
export const MAX_FILE_BYTES = 8 * 1024 * 1024
export const MAX_TOTAL_BYTES = 32 * 1024 * 1024
/** Strictly shorter than the server's 24h chunk retention window so stale IDs are never reused. */
export const ATTACHMENT_CACHE_TTL_MS = 12 * 60 * 60 * 1000
const CHUNK_BYTES = 1024 * 1024

export type UploadedAttachment = {
  id: string
  file: File
  document?: AttachedDocument
  path?: string
  name: string
  kind: 'image' | 'document' | 'file'
  contentType: 'image/png' | 'image/jpeg' | 'image/webp' | 'text/plain'
  sizeBytes: number
  previewUrl?: string
  attachmentId?: string
  uploadedAt?: number
  bytes?: Uint8Array
}

function allowedImageType(type: string): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (type === 'image/png' || type === 'image/jpeg' || type === 'image/webp') return type
  return null
}

export async function prepareAttachment(file: File, previewUrl?: string): Promise<UploadedAttachment> {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(`文件「${file.name}」超过 8 MiB 单文件上限。`)
  }
  const imageType = allowedImageType(file.type)
  if (imageType) {
    const buffer = new Uint8Array(await file.arrayBuffer())
    return {
      id: `${file.name}:${file.size}:${file.lastModified}:${crypto.randomUUID().slice(0, 6)}`,
      file,
      name: file.name,
      kind: 'image',
      contentType: imageType,
      sizeBytes: buffer.byteLength,
      previewUrl: previewUrl ?? URL.createObjectURL(file),
      bytes: buffer,
    }
  }
  if (isDocumentFile(file) || file.type.startsWith('text/')) {
    const doc = await readDocument(file)
    const encoded = new TextEncoder().encode(doc.text)
    if (encoded.byteLength > MAX_FILE_BYTES) {
      throw new Error(`文档「${file.name}」提取后的文本超过 8 MiB 上限。`)
    }
    return {
      id: `${file.name}:${file.size}:${file.lastModified}:${crypto.randomUUID().slice(0, 6)}`,
      file,
      name: file.name,
      kind: 'document',
      document: doc,
      contentType: 'text/plain',
      sizeBytes: encoded.byteLength,
      bytes: encoded,
    }
  }
  throw new Error(`文件「${file.name}」格式暂不支持，请上传 PNG/JPG/WebP 图片或常见文档。`)
}

export function releaseAttachments(items: UploadedAttachment[]) {
  for (const item of items) {
    if (item.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(item.previewUrl)
  }
}

export async function prepareChatBatch(
  current: UploadedAttachment[],
  selected: {file: File; path?: string; previewUrl?: string}[],
) {
  const added: UploadedAttachment[] = []
  try {
    for (const {file, path, previewUrl} of selected.slice(0, MAX_ATTACHMENTS - current.length)) {
      const item = await prepareAttachment(file, previewUrl)
      added.push({...item, path})
      validateTotalAttachmentSize([...current, ...added])
    }
    return added
  } catch (error) {
    releaseAttachments(added)
    throw error
  }
}

export function validateTotalAttachmentSize(items: Pick<UploadedAttachment, 'sizeBytes'>[]) {
  const total = items.reduce((sum, item) => sum + item.sizeBytes, 0)
  if (total > MAX_TOTAL_BYTES) {
    throw new Error('所有附件合计不能超过 32 MiB，请移除部分文件后重试。')
  }
}

export function invalidateAttachmentUploads(items: UploadedAttachment[]) {
  for (const item of items) {
    item.attachmentId = undefined
    item.uploadedAt = undefined
  }
}

export async function uploadAttachmentChunks(item: UploadedAttachment, now = Date.now()): Promise<string> {
  if (
    item.attachmentId &&
    typeof item.uploadedAt === 'number' &&
    now - item.uploadedAt >= 0 &&
    now - item.uploadedAt < ATTACHMENT_CACHE_TTL_MS
  ) {
    return item.attachmentId
  }
  item.attachmentId = undefined
  item.uploadedAt = undefined
  const bytes = item.bytes ?? new Uint8Array(await item.file.arrayBuffer())
  if (bytes.byteLength > MAX_FILE_BYTES) {
    throw new Error(`文件「${item.name}」超过 8 MiB 上限。`)
  }
  const id = crypto.randomUUID()
  const total = Math.max(1, Math.ceil(bytes.byteLength / CHUNK_BYTES))
  for (let index = 0; index < total; index++) {
    const chunk = bytes.slice(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES)
    const response = await sendRaw(`/v1/attachments/${encodeURIComponent(id)}/${index}?total=${total}`, {
      method: 'POST',
      headers: { 'Content-Type': item.contentType },
      body: chunk,
    })
    const result = await response.json().catch(() => null) as { id?: string; complete?: boolean } | null
    if (!result || (result.id && result.id !== id)) {
      throw new Error('附件分片上传响应无效，请重试。')
    }
    if (index === total - 1 && result.complete !== true) {
      throw new Error('附件最后一片未完成服务端组装校验（complete != true），请重新上传。')
    }
  }
  item.attachmentId = id
  item.uploadedAt = now
  return id
}

export async function ensureUploadedAttachmentIds(items: UploadedAttachment[], now = Date.now()): Promise<string[]> {
  validateTotalAttachmentSize(items)
  const ids: string[] = []
  for (const item of items.slice(0, MAX_ATTACHMENTS)) {
    ids.push(await uploadAttachmentChunks(item, now))
  }
  return ids
}
