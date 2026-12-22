import { strFromU8, unzipSync, zipSync } from 'fflate'
import type { ContentLibraryBackend, CloudPostValue } from './UnifiedContentLibrary'
import type { Asset } from './api'

type Post = Omit<CloudPostValue, 'folderId' | 'deleted'>
type Picture = { path: string; name: string; type: string; sha256: string }
type Manifest = {
  format: 'zsverse-library-v1'
  name: string
  pictures: Picture[]
  standalone: string[]
  posts: Post[]
}

const invalid = '内容库压缩包损坏或格式不受支持。'
const maxBytes = 256 * 1024 * 1024
const extensions = new Map([['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp']])

function strToU8(text: string) {
  return new Uint8Array(new TextEncoder().encode(text))
}

function xmlText(value: string) {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function spreadsheet(manifest: Manifest) {
  const rows = [
    ['类型', '标题或文件名', '正文', '标签', '平台', '图片路径'],
    ...manifest.posts.map(p => ['帖子', p.title, p.text, p.tags ?? '', p.platform ?? '', p.assetIds.join('\n')]),
    ...manifest.pictures.map(p => ['图片', p.name, '', '', '', p.path]),
  ]
  const sheet = rows.map(row => '<row>' + row.map(value =>
    '<c t="inlineStr"><is><t xml:space="preserve">' + xmlText(value.slice(0, 32767)) + '</t></is></c>'
  ).join('') + '</row>').join('')
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const relation = (kind: string, target: string) => strToU8(
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/${kind}" Target="${target}"/></Relationships>`)
  return zipSync({
    '[Content_Types].xml': strToU8(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
    </Types>`),
    '_rels/.rels': relation('officeDocument', 'xl/workbook.xml'),
    'xl/_rels/workbook.xml.rels': relation('worksheet', 'worksheets/sheet1.xml'),
    'xl/workbook.xml': strToU8(`<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="内容库" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/worksheets/sheet1.xml': strToU8(`<worksheet xmlns="${main}"><cols><col min="1" max="6" width="28" customWidth="1"/></cols><sheetData>${sheet}</sheetData></worksheet>`),
  })
}

async function digest(bytes: Uint8Array) {
  const hash = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function exportLibrary(name: string, standalone: string[], posts: Post[],
  assets: Map<string, Asset>, read: NonNullable<ContentLibraryBackend['readAsset']>) {
  const files: Record<string, Uint8Array> = {}
  const paths = new Map<string, string>()
  const pictures: Picture[] = []
  let size = 0
  for (const id of new Set([...standalone, ...posts.flatMap(post => post.assetIds)])) {
    const asset = assets.get(id)
    if (!asset) throw new Error('存在缺失的配图，请刷新后核对。')
    const blob = await read(id)
    const type = asset.contentType || blob.type
    const ext = extensions.get(type)
    if (!ext || !blob.size || blob.size > 8 * 1024 * 1024) throw new Error('图片格式或大小不受支持。')
    size += blob.size
    if (size > maxBytes) throw new Error('文件夹超过 256 MiB，请分开导出。')
    const path = `images/${pictures.length + 1}.${ext}`
    const bytes = new Uint8Array(await blob.arrayBuffer())
    paths.set(id, path)
    pictures.push({ path, type, name: asset.name, sha256: await digest(bytes) })
    files[path] = bytes
  }
  const links = (ids: string[]) => ids.map(id => paths.get(id)!)
  const manifest: Manifest = {
    format: 'zsverse-library-v1', name, pictures, standalone: links(standalone),
    posts: posts.map(({ title, text, tags, platform, assetIds }) =>
      ({ title, text, tags, platform, assetIds: links(assetIds) })),
  }
  files['manifest.json'] = strToU8(JSON.stringify(manifest))
  files['内容库.xlsx'] = spreadsheet(manifest)
  const zip = zipSync(files, { level: 0 })
  if (zip.length > maxBytes) throw new Error('压缩包超过 256 MiB，请分开导出。')
  return new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' })
}

export async function readLibraryZip(file: Blob) {
  if (!file.size || file.size > maxBytes) throw new Error('请选择 256 MiB 以内的内容库 ZIP。')
  const names = new Set<string>()
  let total = 0
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter(entry) {
      total += entry.originalSize
      if (total > maxBytes || names.has(entry.name) || !/^(manifest\.json|内容库\.xlsx|images\/[1-9]\d*\.(png|webp|jpg))$/.test(entry.name)) {
        throw new Error(invalid)
      }
      names.add(entry.name)
      return entry.name !== '内容库.xlsx'
    },
  })
  const data = files['manifest.json']
  if (!data) throw new Error(invalid)
  const manifest: Manifest = JSON.parse(strFromU8(data))
  if (manifest?.format !== 'zsverse-library-v1' || typeof manifest.name !== 'string' || !manifest.name.trim()
    || manifest.name.length > 100 || !Array.isArray(manifest.posts) || !Array.isArray(manifest.pictures)) throw new Error(invalid)
  const images = new Map<string, File>()
  for (const p of manifest.pictures) {
    const bytes = files[p.path]
    if (!bytes || !bytes.length || bytes.length > 8 * 1024 * 1024 || images.has(p.path)
      || !extensions.has(p.type) || !p.path.endsWith('.' + extensions.get(p.type))
      || typeof p.name !== 'string' || /[\\/\0]/.test(p.name) || await digest(bytes) !== p.sha256) throw new Error(invalid)
    images.set(p.path, new File([bytes as Uint8Array<ArrayBuffer>], p.name, { type: p.type }))
  }
  const valid = (ids: string[]) => Array.isArray(ids) && ids.every(path => images.has(path))
  if (!valid(manifest.standalone)) throw new Error(invalid)
  for (const post of manifest.posts) {
    if (typeof post.title !== 'string' || typeof post.text !== 'string'
      || (post.tags !== undefined && typeof post.tags !== 'string')
      || (post.platform && !['xiaohongshu', 'douyin', 'xianyu'].includes(post.platform))
      || !valid(post.assetIds) || post.assetIds.length > 40) throw new Error(invalid)
  }
  return { name: manifest.name, images, standalone: manifest.standalone, posts: manifest.posts }
}

export function readDirectory(files: File[]) {
  const name = files[0]?.webkitRelativePath.split('/')[0]
  if (!name) throw new Error('请选择本地文件夹。')
  const images = new Map<string, File>()
  for (const file of files) {
    if (!extensions.has(file.type)) continue
    if (!file.size || file.size > 8 * 1024 * 1024) throw new Error(`图片大小不受支持：${file.name}`)
    images.set(file.webkitRelativePath, file)
  }
  if (!images.size) throw new Error('文件夹内没有 PNG、JPEG 或 WebP 图片。')
  return { name, images, standalone: [...images.keys()], posts: [] }
}

export async function importLibrary(backend: ContentLibraryBackend, source: Awaited<ReturnType<typeof readLibraryZip>>) {
  const { entries } = await backend.listWorkspace()
  const names = new Set(entries.filter(row => row.kind === 'folder').map(row => (row.value as {name?: string} | null)?.name))
  let name = source.name.trim().slice(0, 100)
  for (let index = 2; names.has(name); index++) {
    const suffix = ` (${index})`
    name = source.name.slice(0, 100 - suffix.length) + suffix
  }
  const folderId = crypto.randomUUID()
  const uploaded = new Map<string, string>()
  const posts: { id: string; revision: number }[] = []
  const links = (paths: string[]) => paths.map(path => uploaded.get(path)!)
  let folderRevision = 0
  try {
    for (const [path, file] of source.images) {
      const image = await backend.uploadAsset?.(file, file.name)
      if (!image?.id) throw new Error('图片导入失败。')
      uploaded.set(path, image.id)
    }
    const folder = await backend.saveWorkspace('folder', folderId, 0, { name, assetIds: links(source.standalone) })
    folderRevision = folder.revision
    for (const { title, text, tags, platform, assetIds } of source.posts) {
      const id = crypto.randomUUID()
      const saved = await backend.saveWorkspace('post', id, 0, {
        folderId, title, text, tags, platform, assetIds: links(assetIds),
      })
      posts.push({ id, revision: saved.revision })
    }
    return folderId
  } catch (error) {
    for (const post of posts) await backend.saveWorkspace('post', post.id, post.revision, null)
    if (folderRevision) await backend.saveWorkspace('folder', folderId, folderRevision, null)
    for (const id of uploaded.values()) await backend.removeAsset?.(id)
    throw error
  }
}
