/// <reference types="node" />
import { afterAll, expect, it, vi } from 'vitest'
import { webcrypto } from 'node:crypto'
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer'
import { strFromU8, unzipSync, zipSync } from 'fflate'
import { exportLibrary, importLibrary, readDirectory, readLibraryZip } from './libraryArchive'
import type { ContentLibraryBackend } from './UnifiedContentLibrary'

vi.stubGlobal('crypto', webcrypto)
vi.stubGlobal('File', NodeFile)
vi.stubGlobal('Blob', NodeBlob)
afterAll(() => vi.unstubAllGlobals())

const picture = new File([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4//8/AwAI/AL+KDv8XAAAAABJRU5ErkJggg==', 'base64')], '封面.png', { type: 'image/png' })
const asset = { id: 'original', name: picture.name, contentType: picture.type, sizeBytes: picture.size, createdAt: '2026-12-23' }
const archive = () => exportLibrary('旅行', [asset.id], [
  { title: '=1+1', text: '中文 & <正文>', tags: '#游记', platform: 'douyin', assetIds: [asset.id] },
], new Map([[asset.id, asset]]), async () => picture)

function destination(): ContentLibraryBackend {
  return {
    listWorkspace: async () => ({ entries: [{ kind: 'folder', id: 'other', updatedAt: '', revision: 1, value: { name: '旅行' } }] }),
    listAssets: async () => ({ entries: [] }),
    saveWorkspace: vi.fn(async () => ({ revision: 1 })),
    uploadAsset: vi.fn(async () => ({ id: 'new-image' })),
    removeAsset: vi.fn(),
  }
}

it('restores shared pictures, post data and an Excel workbook without copying source IDs', async () => {
  const zip = await archive()
  const files = unzipSync(new Uint8Array(await zip.arrayBuffer()))
  const sheet = unzipSync(files['内容库.xlsx']!)
  const xml = strFromU8(sheet['xl/worksheets/sheet1.xml']!)
  expect(xml).toContain('中文 &amp; &lt;正文&gt;')
  expect(xml).toContain('>=1+1</t>')
  expect(strFromU8(files['manifest.json']!)).not.toContain(asset.id)
  const backend = destination()
  const folder = await importLibrary(backend, await readLibraryZip(zip))
  expect(backend.uploadAsset).toHaveBeenCalledTimes(1)
  expect(backend.saveWorkspace).toHaveBeenCalledWith('folder', folder, 0, { name: '旅行 (2)', assetIds: ['new-image'] })
  expect(backend.saveWorkspace).toHaveBeenCalledWith('post', expect.any(String), 0, {
    folderId: folder, title: '=1+1', text: '中文 & <正文>', tags: '#游记', platform: 'douyin', assetIds: ['new-image'],
  })
})

it('rejects damaged images before import', async () => {
  const files = unzipSync(new Uint8Array(await (await archive()).arrayBuffer()))
  files['images/1.png'] = new Uint8Array([0])
  await expect(readLibraryZip(new Blob([new Uint8Array(zipSync(files))]))).rejects.toThrow()
})

it('undoes partial imports', async () => {
  const backend = destination()
  vi.mocked(backend.saveWorkspace).mockResolvedValueOnce({ revision: 1 }).mockRejectedValueOnce(new Error('offline'))
  await expect(importLibrary(backend, await readLibraryZip(await archive()))).rejects.toThrow('offline')
  expect(backend.saveWorkspace).toHaveBeenLastCalledWith('folder', expect.any(String), 1, null)
  expect(backend.removeAsset).toHaveBeenCalledWith('new-image')
})

it('retains duplicate filenames in nested directories and skips unrelated files', () => {
  const files = ['本地/a/图.png', '本地/b/图.png', '本地/notes.txt'].map(path => {
    const file = new File([picture], path.split('/').pop()!, { type: path.endsWith('.png') ? picture.type : 'text/plain' })
    return Object.defineProperty(file, 'webkitRelativePath', { value: path })
  })
  const folder = readDirectory(files)
  expect(folder.name).toBe('本地')
  expect(folder.standalone).toEqual(['本地/a/图.png', '本地/b/图.png'])
})
