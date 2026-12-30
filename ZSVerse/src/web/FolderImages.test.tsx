import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { createDesktopCloudBackend } from '../components/SaveToCloudFolderModal'
import { LibraryAccount } from '../components/LibraryFolders'
import { UnifiedContentLibrary, type ContentLibraryBackend } from './UnifiedContentLibrary'
import * as local from './localLibrary'
import { assetsApi, workspaceApi, type Asset, type WorkspaceEntry } from './api'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each(['Web', 'APP'])('%s imports into the current folder and preserves membership after reopening', async client => {
  const folder: WorkspaceEntry<unknown> = {
    kind: 'folder', id: 'a', revision: 1, updatedAt: '2026-12-22', value: { name: '摄影' },
  }
  const assets: Asset[] = []
  const list = () => ({ entries: [structuredClone(folder)], incompatibleCount: 0 })
  const upload = (name: string) => {
    const asset = { id: name, name, contentType: 'image/png', sizeBytes: 1, createdAt: '2026-12-22' }
    assets.push(asset)
    return asset
  }
  const save = (id: string, revision: number, value: unknown) => {
    expect(id).toBe('a')
    expect(revision).toBe(folder.revision)
    folder.value = value
    folder.revision++
    return { ...folder }
  }
  vi.spyOn(workspaceApi, 'list').mockImplementation(async () => ({
    entries: [{ ...folder, value: structuredClone(folder.value as Record<string, unknown>) }],
    incompatibleCount: 0,
  }))
  vi.spyOn(workspaceApi, 'save').mockImplementation(async (_, id, revision, value) =>
    ({ ...save(id, revision, value), value }))
  vi.spyOn(assetsApi, 'list').mockImplementation(async () => ({ entries: [...assets] }))
  vi.spyOn(assetsApi, 'upload').mockImplementation(async (_, name) => upload(name))
  vi.spyOn(assetsApi, 'read').mockResolvedValue(new Blob(['x']))
  vi.mocked(invoke).mockImplementation(async (cmd, payload) => {
    const args = payload as { name: string; id: string; baseRevision: number; value: unknown }
    switch (cmd) {
      case 'workspace_list_all': return list()
      case 'workspace_list_assets': return { entries: [...assets] }
      case 'workspace_upload_asset': return upload(args.name)
      case 'workspace_save_entry': return save(args.id, args.baseRevision, args.value)
      case 'workspace_read_asset': return { base64: 'eA==' }
      default: throw new Error(cmd)
    }
  })
  const library = <UnifiedContentLibrary backend={client === 'APP' ? createDesktopCloudBackend() : undefined} />
  const first = render(library)
  fireEvent.click(await screen.findByRole('button', { name: '摄影 · 0 条' }))
  const files = ['one.png', 'two.png'].map(name => {
    const file = new File(['x'], name, { type: 'image/png' })
    if (!file.arrayBuffer) Object.assign(file, { arrayBuffer: async () => new Uint8Array([120]).buffer })
    return file
  })
  fireEvent.change(first.container.querySelector('input[type=file]')!, { target: { files } })
  await waitFor(() => expect(folder.value).toEqual({ name: '摄影', assetIds: ['one.png', 'two.png'] }))
  expect(await screen.findByTitle('one.png')).toBeInTheDocument()
  first.unmount()
  render(library)
  fireEvent.click(await screen.findByRole('button', { name: '摄影 · 2 条' }))
  expect(await screen.findByTitle('two.png')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '未分类' }))
  expect(screen.queryByTitle('one.png')).not.toBeInTheDocument()
  expect(screen.queryByTitle('two.png')).not.toBeInTheDocument()
})

it('preserves successful imports and merges a concurrent folder edit after a partial failure', async () => {
  const folder = {
    kind: 'folder' as const, id: 'current', updatedAt: '2026-12-22', revision: 1,
    value: { name: '摄影', assetIds: [] as string[] },
  }
  const save = vi.fn()
    .mockImplementationOnce(async () => {
      folder.revision++
      folder.value = { name: '人像', assetIds: ['concurrent'] }
      throw new Error('conflict')
    })
    .mockResolvedValue({ revision: 3 })
  const upload = vi.fn().mockResolvedValueOnce({ id: 'first' }).mockRejectedValueOnce(new Error('offline'))
  const { container } = render(<UnifiedContentLibrary backend={{
    listWorkspace: async () => ({ entries: [structuredClone(folder)] }),
    listAssets: async () => ({ entries: [] }),
    saveWorkspace: save,
    uploadAsset: upload,
  }} />)
  fireEvent.click(await screen.findByRole('button', { name: '摄影 · 0 条' }))
  const files = ['a.png', 'b.png'].map(name => new File(['x'], name, { type: 'image/png' }))
  fireEvent.change(container.querySelector('input[type=file]')!, { target: { files } })
  await waitFor(() => expect(save).toHaveBeenLastCalledWith('folder', 'current', 2, {
    name: '人像', assetIds: ['concurrent', 'first'],
  }))
  expect(upload).toHaveBeenCalledTimes(2)
})

function testLibrary(rows: WorkspaceEntry<unknown>[]): ContentLibraryBackend {
  return {
    listWorkspace: async () => ({ entries: [...rows] }),
    listAssets: async () => ({ entries: [] }),
    saveWorkspace: vi.fn(async (kind, id, _revision, value) => {
      rows.push({ kind, id, value, revision: 1, updatedAt: new Date().toISOString() })
      return { revision: 1 }
    }),
  }
}

const chat = { kind: 'chat' as const, id: 'conversation', revision: 1, updatedAt: '2026-12-23', value: {} }

it.each(['new', 'legacy'])('seeds a %s chat-only account once, independently of other accounts', async version => {
  const account = crypto.randomUUID()
  if (version === 'legacy') localStorage.setItem('zsverse-library-initialized:app:' + account, '1')
  const rows: WorkspaceEntry<unknown>[] = [chat]
  const backend = testLibrary(rows)
  const library = (id: string) => <LibraryAccount.Provider value={id}>
    <UnifiedContentLibrary backend={backend} />
  </LibraryAccount.Provider>
  const first = render(library(account))
  await screen.findByText('自定义新建文件夹')
  first.unmount()
  rows.splice(1)
  const next = render(library(account))
  await screen.findByText('内容库为空。')
  expect(backend.saveWorkspace).toHaveBeenCalledTimes(1)
  next.rerender(library(crypto.randomUUID()))
  await screen.findByText('自定义新建文件夹')
  expect(backend.saveWorkspace).toHaveBeenCalledTimes(2)
})

it('preserves a cleared legacy library when chat is added later', async () => {
  const account = crypto.randomUUID()
  localStorage.setItem('zsverse-library-initialized:app:' + account, '1')
  const entries: WorkspaceEntry<unknown>[] = []
  const backend = testLibrary(entries)
  const library = <LibraryAccount.Provider value={account}>
    <UnifiedContentLibrary backend={backend} />
  </LibraryAccount.Provider>
  const first = render(library)
  await screen.findByText('内容库为空。')
  first.unmount()
  entries.push(chat)
  render(library)
  await screen.findByText('内容库为空。')
  expect(backend.saveWorkspace).not.toHaveBeenCalled()
})

it.each([null, { deleted: true }, { name: '已有' }])('respects folder history even without a local marker: %j', async value => {
  const backend = testLibrary([chat, {
    kind: 'folder', id: '00000000-0000-4000-8000-000000000101', revision: 2, updatedAt: '2026-12-23', value,
  }])
  render(<LibraryAccount.Provider value={crypto.randomUUID()}>
    <UnifiedContentLibrary backend={backend} />
  </LibraryAccount.Provider>)
  await screen.findByText(value && 'name' in value ? '已有' : '内容库为空。')
  expect(backend.saveWorkspace).not.toHaveBeenCalled()
})

it('keeps Web cloud, browser directories and desktop initialization separate for the same account', async () => {
  const account = crypto.randomUUID()
  const disk = testLibrary([])
  const app = testLibrary([])
  vi.spyOn(local, 'localLibrary').mockReturnValue(disk)
  vi.spyOn(assetsApi, 'list').mockResolvedValue({ entries: [] })
  vi.spyOn(workspaceApi, 'list').mockResolvedValue({ entries: [chat], incompatibleCount: 0 })
  const save = vi.spyOn(workspaceApi, 'save').mockImplementation(async (kind, id, _, value) =>
    ({ kind, id, revision: 1, updatedAt: '2026-12-23', value }))
  const web = render(<LibraryAccount.Provider value={account}>
    <UnifiedContentLibrary />
  </LibraryAccount.Provider>)
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
  fireEvent.click(screen.getByText('本地'))
  await screen.findByText('自定义新建文件夹')
  expect(disk.saveWorkspace).toHaveBeenCalledTimes(1)
  web.unmount()
  render(<LibraryAccount.Provider value={account}>
    <UnifiedContentLibrary backend={app} />
  </LibraryAccount.Provider>)
  await screen.findByText('自定义新建文件夹')
  expect(app.saveWorkspace).toHaveBeenCalledTimes(1)
})

it('seeds an empty account only once and saves an unfiled draft directly', async () => {
  const rows: WorkspaceEntry<unknown>[] = []
  const backend = testLibrary(rows)
  const view = <LibraryAccount.Provider value={crypto.randomUUID()}>
    <UnifiedContentLibrary backend={backend} />
  </LibraryAccount.Provider>
  const first = render(view)
  expect(await screen.findByText('自定义新建文件夹')).toBeInTheDocument()
  first.unmount()
  rows.length = 0
  const next = render(view)
  await screen.findByText('内容库为空。')
  expect(backend.saveWorkspace).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: '新建文案' }))
  fireEvent.change(await screen.findByLabelText('标题'), { target: { value: '直接保存测试' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await waitFor(() => expect(rows[0]).toMatchObject({ kind: 'draft', value: { folderId: null, title: '直接保存测试' } }))
  next.unmount()
  render(view)
  fireEvent.click(await screen.findByRole('button', { name: '未分类' }))
  expect(await screen.findByText('直接保存测试')).toBeInTheDocument()
})
