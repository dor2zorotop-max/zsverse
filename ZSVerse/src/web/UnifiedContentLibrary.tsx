import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Dropdown, Input, Modal, Radio, Select, Tag } from 'antd'
import { LibraryAccount } from '../components/LibraryFolders'
import { cachedReader, localLibrary } from './localLibrary'
import { exportLibrary, importLibrary, readDirectory, readLibraryZip } from './libraryArchive'
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FolderInput,
  FolderPlus,
  Image as ImageIcon,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react'
import { Button } from '../components/GlassControls'
import { PlatformBadge, PlatformIcon } from '../components/PlatformIcon'
import { GlassFolder } from '../byunie/glass-folder/GlassFolder'
import { dissolveLibraryImage } from '../components/LibraryParticles'
import Editor from '../mvp/DraftEditor'
import type { Draft } from '../mvp/api'
import type { Template } from '../mvp/libraryApi'
import { platformLabel } from '../features/platform/api'
import { notify } from '../mvp/toast'
import { AssetImage } from './Assets'
import { newDraft } from './Workspace'
import { assetsApi, downloadFile, workspaceApi, type Asset, type WorkspaceEntry, type WorkspaceKind } from './api'
import { EmptyData, LoadState, RefreshButton, useData, useOperation } from './shared'
import { label as uiLabel, useSiteLanguage } from './siteLocale'
import '../components/LibraryFolders.css'
import './content-library.css'

export type CloudFolderValue = {
  name: string
  assetIds?: string[]
  deleted?: boolean
}

export type CloudPostValue = {
  /** Backend workspace.rs requires a non-empty valid existing cloud folder ID for all non-deleted kind='post' entries. */
  folderId: string
  title: string
  text: string
  assetIds: string[]
  platform?: Draft['platform']
  tags?: string
  deleted?: boolean
}

export type ContentLibraryBackend = {
  listWorkspace: () => Promise<{ entries: WorkspaceEntry<unknown>[] }>
  saveWorkspace: (kind: WorkspaceKind, id: string, baseRevision: number, value: unknown) => Promise<{ revision: number }>
  listAssets: () => Promise<{ entries: Asset[] }>
  readAsset?: (id: string, signal?: AbortSignal) => Promise<Blob>
  uploadAsset?: (file: Blob, name: string) => Promise<Pick<Asset, 'id'>>
  removeAsset?: (id: string) => Promise<unknown>
  saveZip?: (blob: Blob, name: string) => Promise<void>
}

const defaultWebBackend: ContentLibraryBackend = {
  listWorkspace: () => workspaceApi.list(),
  saveWorkspace: (kind, id, baseRevision, value) => workspaceApi.save(kind, id, baseRevision, value),
  listAssets: () => assetsApi.list(),
  readAsset: (id, signal) => assetsApi.read(id, signal),
  uploadAsset: (file, name) => assetsApi.upload(file, name),
  removeAsset: id => assetsApi.remove(id),
}

type CloudFolder = {
  id: string
  value: CloudFolderValue
  assetIds: string[]
  name: string
  revision: number
  updatedAt: string
}

type UnifiedTextItem = {
  id: string
  entryKind: 'post' | 'draft' | 'template'
  revision: number
  updatedAt: string
  title: string
  body: string
  tags: string
  platform: Draft['platform']
  folderId: string | null
  assetIds: string[]
  raw: WorkspaceEntry<unknown>
}

function isDeletedValue(val: unknown): boolean {
  if (val == null) return true
  if (typeof val === 'object' && (val as { deleted?: boolean }).deleted === true) return true
  return false
}

function extractCloudFolders(entries: WorkspaceEntry<unknown>[]): CloudFolder[] {
  return entries
    .filter(entry => entry.kind === 'folder' && !isDeletedValue(entry.value))
    .map(entry => {
      const value = entry.value as CloudFolderValue
      return {
        id: entry.id,
        name: String(value.name ?? '').trim(),
        value,
        assetIds: Array.isArray(value.assetIds)
          ? [...new Set(value.assetIds.filter(id => typeof id === 'string' && id))]
          : [],
        revision: entry.revision,
        updatedAt: entry.updatedAt,
      }
    })
    .filter(folder => folder.name.length > 0)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

function extractTextItems(entries: WorkspaceEntry<unknown>[]): UnifiedTextItem[] {
  const result: UnifiedTextItem[] = []
  for (const entry of entries) {
    if (isDeletedValue(entry.value)) continue
    if (entry.kind === 'post') {
      const v = entry.value as Partial<CloudPostValue>
      const assetIds = Array.isArray(v.assetIds)
        ? v.assetIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
        : []
      result.push({
        id: entry.id,
        entryKind: 'post',
        revision: entry.revision,
        updatedAt: entry.updatedAt,
        title: String(v.title ?? '').trim() || '未命名帖子',
        body: String(v.text ?? ''),
        tags: String(v.tags ?? ''),
        platform: (v.platform as Draft['platform']) || 'xiaohongshu',
        folderId: typeof v.folderId === 'string' && v.folderId.trim() ? v.folderId : null,
        assetIds,
        raw: entry,
      })
    } else if (entry.kind === 'draft' || entry.kind === 'template') {
      const v = entry.value as Partial<Draft & Template & { folderId?: string | null; assetIds?: string[] }>
      const rawAssets = Array.isArray(v.assetIds)
        ? v.assetIds
        : Array.isArray(v.cloudAssetIds)
          ? v.cloudAssetIds
          : []
      result.push({
        id: entry.id,
        entryKind: entry.kind,
        revision: entry.revision,
        updatedAt: entry.updatedAt,
        title: String(v.title || v.name || '').trim() || '未命名草稿',
        body: String(v.body ?? ''),
        tags: String(v.tags ?? ''),
        platform: (v.platform as Draft['platform']) || 'xiaohongshu',
        folderId: typeof v.folderId === 'string' && v.folderId.trim() ? v.folderId : null,
        assetIds: rawAssets.filter((id): id is string => typeof id === 'string' && id.length > 0),
        raw: entry,
      })
    }
  }
  return result.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

async function appendFolderImages(backend: ContentLibraryBackend, folderId: string, ids: string[]) {
  // Read the latest revision after the uploads so concurrent renames and additions survive.
  const readFolder = async () => extractCloudFolders((await backend.listWorkspace()).entries)
    .find(folder => folder.id === folderId)
  const folder = await readFolder()
  if (!folder) throw new Error('Folder unavailable')
  const assetIds = [...new Set([...folder.assetIds, ...ids])]
  if (assetIds.length === folder.assetIds.length) return
  try {
    await backend.saveWorkspace('folder', folderId, folder.revision, { ...folder.value, assetIds })
  } catch (error) {
    const latest = await readFolder()
    if (!latest || latest.revision === folder.revision) throw error
    if (ids.every(id => latest.assetIds.includes(id))) return
    await backend.saveWorkspace('folder', folderId, latest.revision, {
      ...latest.value, assetIds: [...new Set([...latest.assetIds, ...ids])],
    })
  }
}

function folderPreviewItems(folder: CloudFolder, items: UnifiedTextItem[], assetsById: Map<string, Asset>) {
  const inside = items.filter(item => item.folderId === folder.id)
  const previews = inside.slice(0, 3).map(item => {
    const firstAsset = item.assetIds[0] ? assetsById.get(item.assetIds[0]) : undefined
    return {
      title: item.title,
      badge: firstAsset ? '图文' : undefined,
    }
  })
  for (const id of folder.assetIds) {
    if (previews.length >= 3) break
    const asset = assetsById.get(id)
    if (asset) previews.push({ title: asset.name, badge: undefined })
  }
  return previews
}

type LibraryProps = {
  initialDraft?: Draft
  onDraftConsumed?: () => void
  backend?: ContentLibraryBackend
}

export function UnifiedContentLibrary(props: LibraryProps) {
  const account = useContext(LibraryAccount)
  return <LibraryStorage {...props} key={account} account={account} />
}

function LibraryStorage({ account, ...props }: LibraryProps & { account?: string }) {
  const [local, setLocal] = useState(false)
  const [opened, setOpened] = useState('')
  const disk = useMemo(() => account && !props.backend ? localLibrary(account) : undefined, [account, props.backend])
  const useDisk = local && disk && !props.initialDraft
  const backend = useDisk ? disk : props.backend ?? defaultWebBackend
  return <LibraryView {...props} key={useDisk ? 'local' : 'primary'} backend={backend}
    disk={disk} account={account} opened={useDisk ? opened : ''}
    onStorageChange={(next, folderId = '') => { setOpened(folderId); setLocal(next) }} />
}

function LibraryView({ initialDraft, onDraftConsumed, backend, disk, account, opened, onStorageChange }:
  LibraryProps & { backend: ContentLibraryBackend; disk?: ContentLibraryBackend; account?: string
    opened: string; onStorageChange: (local: boolean, id?: string) => void }) {
  const { copy } = useSiteLanguage()
  const workspace = useData(backend.listWorkspace)
  const assets = useData(backend.listAssets)
  const operation = useOperation()
  const cache = useMemo(() => new Map<string, Blob>(), [])
  const uploadInputRef = useRef<HTMLInputElement>(null)
  const directoryInput = useRef<HTMLInputElement>(null)
  const zipInput = useRef<HTMLInputElement>(null)
  const readImage = useMemo(() => account && backend === defaultWebBackend && backend.readAsset
    ? cachedReader(account, backend.readAsset) : backend.readAsset, [account, backend])

  const [search, setSearch] = useState('')
  const [activeFolderId, setActiveFolderId] = useState(opened)
  const [foldersExpanded, setFoldersExpanded] = useState(true)
  const [editing, setEditing] = useState<{
    kind: 'post' | 'draft' | 'template'
    draft: Draft
    revision: number
    folderId: string | null
    assetIds: string[]
  } | null>(null)
  const [inlineNewFolderName, setInlineNewFolderName] = useState('')
  const [creatingInlineFolder, setCreatingInlineFolder] = useState(false)

  async function importFolder(files: File[], directory: boolean) {
    if (!files.length) return
    const destination = directory && disk ? disk : backend
    const source = directory ? readDirectory(files) : await readLibraryZip(files[0]!)
    const id = await importLibrary(destination, source)
    if (destination !== backend) onStorageChange(true, id)
    else {
      await Promise.all([workspace.reload(), assets.reload()])
      setActiveFolderId(id)
      setSearch('')
    }
  }

  const [folderDialog, setFolderDialog] = useState<
    | { action: 'create' }
    | { action: 'rename'; folder: CloudFolder }
    | { action: 'remove'; folder: CloudFolder }
    | null
  >(null)
  const [folderNameInput, setFolderNameInput] = useState('')
  const [migrateMode, setMigrateMode] = useState<'existing' | 'new'>('existing')
  const [migrateTargetFolderId, setMigrateTargetFolderId] = useState('')
  const [migrateNewFolderName, setMigrateNewFolderName] = useState('')
  const [createdMigrationFolderId, setCreatedMigrationFolderId] = useState('')
  const [migrationError, setMigrationError] = useState('')

  const [moveTarget, setMoveTarget] = useState<UnifiedTextItem | null>(null)
  const [moveNewFolderName, setMoveNewFolderName] = useState('')
  const [removeAsset, setRemoveAsset] = useState<Asset | null>(null)

  const allEntries = useMemo(() => workspace.value?.entries ?? [], [workspace.value?.entries])
  const cloudFolders = useMemo(() => extractCloudFolders(allEntries), [allEntries])
  const textItems = useMemo(() => extractTextItems(allEntries), [allEntries])
  const imageItems = useMemo(() => assets.value?.entries ?? [], [assets.value?.entries])
  const assetsById = useMemo(() => new Map(imageItems.map(a => [a.id, a])), [imageItems])


  useEffect(() => {
    if (!account || workspace.busy || assets.busy || workspace.error || assets.error) return
    const storage = backend === disk ? 'disk' : backend === defaultWebBackend ? 'web' : 'app'
    const key = `zsverse-library-initialized:${storage}:${account}`
    const marker = localStorage.getItem(key)
    if (marker === '2') return
    // Re-evaluate the old marker only when unrelated workspace rows could have caused it.
    const previouslyEmpty = marker === '1' && !allEntries.length
    // Both cloud and local stores retain deleted folders as tombstones.
    const hasLibraryHistory = allEntries.some(entry => entry.kind !== 'chat' && entry.kind !== 'analytics')
    if (previouslyEmpty || hasLibraryHistory || imageItems.length) {
      localStorage.setItem(key, '2')
      return
    }
    void operation.run(async () => {
      await backend.saveWorkspace('folder', '00000000-0000-4000-8000-000000000101', 0, { name: '自定义新建文件夹' })
      localStorage.setItem(key, '2')
      await workspace.reload()
    })
  }, [account, backend, disk, workspace.busy, assets.busy, workspace.error, assets.error, allEntries, imageItems])

  useEffect(() => {
    if (!initialDraft) return
    const defaultFolder = (initialDraft as Draft & { folderId?: string }).folderId ?? null
    setEditing({
      kind: 'post',
      draft: initialDraft,
      revision: 0,
      folderId: defaultFolder,
      assetIds: initialDraft.cloudAssetIds ?? [],
    })
    onDraftConsumed?.()
  }, [initialDraft, onDraftConsumed, cloudFolders])

  const currentFolder = useMemo(
    () => (activeFolderId && activeFolderId !== 'unfiled' ? cloudFolders.find(f => f.id === activeFolderId) ?? null : null),
    [activeFolderId, cloudFolders],
  )
  const unfiledMode = activeFolderId === 'unfiled'

  const query = search.trim().toLowerCase()
  const visibleTexts = useMemo(() => {
    const byFolder = currentFolder
      ? textItems.filter(item => item.folderId === currentFolder.id)
      : unfiledMode
        ? textItems.filter(item => !item.folderId || !cloudFolders.some(f => f.id === item.folderId))
        : textItems
    if (!query) return byFolder
    return byFolder.filter(item => `${item.title} ${item.body} ${item.tags}`.toLowerCase().includes(query))
  }, [textItems, currentFolder, unfiledMode, cloudFolders, query])

  const visibleImages = useMemo(() => {
    const folders = currentFolder ? [currentFolder] : cloudFolders
    const folderIds = new Set(folders.map(folder => folder.id))
    const filed = new Set(folders.flatMap(folder => folder.assetIds))
    for (const item of textItems) {
      if (item.folderId && folderIds.has(item.folderId)) {
        for (const id of item.assetIds) filed.add(id)
      }
    }
    return imageItems.filter(asset => {
      if (currentFolder && !filed.has(asset.id)) return false
      if (unfiledMode && filed.has(asset.id)) return false
      return !query || asset.name.toLowerCase().includes(query)
    })
  }, [imageItems, textItems, cloudFolders, currentFolder, unfiledMode, query])

  function openRemoveFolderDialog(folder: CloudFolder) {
    const others = cloudFolders.filter(f => f.id !== folder.id)
    setMigrationError('')
    setCreatedMigrationFolderId('')
    setMigrateNewFolderName('')
    if (others.length > 0) {
      setMigrateMode('existing')
      setMigrateTargetFolderId(others[0]!.id)
    } else {
      setMigrateMode('new')
      setMigrateTargetFolderId('')
    }
    setFolderDialog({ action: 'remove', folder })
  }

  async function handleUploadFiles(files: FileList | null) {
    const upload = backend.uploadAsset
    if (!files?.length || !upload) return
    const list = Array.from(files)
    const folder = currentFolder
    await operation.run(async () => {
      for (const file of list) {
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || !file.size || file.size > 8 * 1024 * 1024) {
          throw new Error(uiLabel('请选择不超过 8 MiB 的 PNG、JPEG 或 WebP 图片。'))
        }
      }
      const ids: string[] = []
      try {
        for (const file of list) {
          const asset = await upload(file, file.name)
          if (!asset?.id) throw new Error(copy(['未收到图片编号。', 'Missing image ID.']))
          ids.push(asset.id)
        }
      } finally {
        try {
          if (folder && ids.length) await appendFolderImages(backend, folder.id, ids)
        } catch {
          throw new Error(copy([
            `已上传 ${ids.length} 张，文件夹归属未确认，请在全部内容中核对。`,
            `${ids.length} uploaded. Check All for images whose folder could not be confirmed.`,
          ]))
        } finally {
          await Promise.all([assets.reload(), workspace.reload()])
        }
      }
      setSearch('')
      notify(copy([`已导入 ${ids.length} 张图片。`, `Imported ${ids.length} image(s).`]))
    })
  }

  async function createInlineFolderForEditing() {
    const trimmed = inlineNewFolderName.trim()
    if (!trimmed) throw new Error(copy(['请输入新文件夹名称。', 'Enter a folder name.']))
    if (cloudFolders.some(f => f.name === trimmed)) {
      throw new Error(copy(['已存在同名文件夹，请直接选择。', 'Folder already exists.']))
    }
    setCreatingInlineFolder(true)
    try {
      const id = crypto.randomUUID()
      await backend.saveWorkspace('folder', id, 0, { name: trimmed })
      setInlineNewFolderName('')
      setEditing(prev => (prev ? { ...prev, folderId: id } : prev))
      notify(copy([`已新建并选中文件夹「${trimmed}」。`, `Created and selected "${trimmed}".`]))
      await workspace.reload()
    } finally {
      setCreatingInlineFolder(false)
    }
  }

  async function saveFolderDialog() {
    if (!folderDialog) return
    if (folderDialog.action === 'remove') {
      const target = folderDialog.folder
      setMigrationError('')
      // Reload fresh revisions before migrating so retry after partial failure always uses server revisions.
      const freshRes = await backend.listWorkspace()
      const freshEntries = freshRes.entries ?? []
      const freshFolders = extractCloudFolders(freshEntries)
      const freshItems = extractTextItems(freshEntries)
      const latestTarget = freshFolders.find(f => f.id === target.id)
      if (!latestTarget) {
        setFolderDialog(null)
        await workspace.reload()
        return
      }
      const contained = freshItems.filter(item => item.folderId === latestTarget.id)
      const containedPosts = contained.filter(item => item.entryKind === 'post')
      const containedLegacy = contained.filter(item => item.entryKind !== 'post')

      const standalone = latestTarget.assetIds.filter(id => assetsById.has(id))
      if (contained.length || standalone.length) {
        // Strict backend contract: post.folderId MUST reference a valid existing non-deleted folder!
        let destFolderId = ''
        if (migrateMode === 'existing') {
          if (!migrateTargetFolderId || migrateTargetFolderId === latestTarget.id || !freshFolders.some(f => f.id === migrateTargetFolderId)) {
            throw new Error(copy(['请先选择一个有效的目标迁移文件夹。', 'Select a valid destination folder first.']))
          }
          destFolderId = migrateTargetFolderId
        } else {
          if (createdMigrationFolderId && freshFolders.some(f => f.id === createdMigrationFolderId)) {
            destFolderId = createdMigrationFolderId
          } else {
            const newName = migrateNewFolderName.trim()
            if (!newName) {
              throw new Error(copy(['请输入目标文件夹名称。', 'Enter a destination folder name.']))
            }
            if (freshFolders.some(f => f.name === newName)) {
              throw new Error(copy(['已存在同名文件夹，请切换到「迁移到现有文件夹」或更换名称。', 'Folder name already exists.']))
            }
            const createdId = crypto.randomUUID()
            await backend.saveWorkspace('folder', createdId, 0, { name: newName })
            setCreatedMigrationFolderId(createdId)
            destFolderId = createdId
          }
        }

        if (standalone.length) await appendFolderImages(backend, destFolderId, standalone)
        let migratedCount = 0
        for (const item of containedPosts) {
          try {
            const val: CloudPostValue = {
              folderId: destFolderId,
              title: item.title,
              text: item.body,
              assetIds: item.assetIds,
              platform: item.platform,
              tags: item.tags,
            }
            await backend.saveWorkspace('post', item.id, item.revision, val)
            migratedCount += 1
          } catch (err) {
            await workspace.reload()
            const remaining = containedPosts.length - migratedCount
            const detail = err instanceof Error ? err.message : copy(['迁移失败', 'Migration failed'])
            const msg = copy([
              `部分帖子迁移失败（已迁 ${migratedCount} 篇，剩余 ${remaining} 篇，原因：${detail}）。已刷新最新云端状态，未删除原文件夹；请点击「刷新并重试迁移」继续完成迁移。`,
              `Partial migration failure (${migratedCount} moved, ${remaining} remaining: ${detail}). State refreshed and folder kept; retry to finish.`,
            ])
            setMigrationError(msg)
            throw new Error(msg)
          }
        }
        for (const item of containedLegacy) {
          try {
            const prev = (item.raw.value as Record<string, unknown>) ?? {}
            await backend.saveWorkspace(item.entryKind, item.id, item.revision, { ...prev, folderId: destFolderId })
          } catch (err) {
            await workspace.reload()
            const detail = err instanceof Error ? err.message : copy(['迁移失败', 'Migration failed'])
            const msg = copy([
              `旧版记录迁移失败（${detail}），已刷新状态且未删除原文件夹，请重试。`,
              `Legacy record migration failed (${detail}); folder not deleted. Please retry.`,
            ])
            setMigrationError(msg)
            throw new Error(msg)
          }
        }
      }

      try {
        await backend.saveWorkspace('folder', latestTarget.id, latestTarget.revision, { name: latestTarget.name, deleted: true })
      } catch (err) {
        await workspace.reload()
        const detail = err instanceof Error ? err.message : copy(['删除冲突', 'Delete conflict'])
        const msg = copy([
          `删除文件夹失败（${detail}），已刷新最新云端状态；若文件夹内新增了帖子请重试迁移后再删。`,
          `Folder deletion failed (${detail}); state refreshed. Retry migration if new posts appeared.`,
        ])
        setMigrationError(msg)
        throw new Error(msg)
      }

      if (activeFolderId === latestTarget.id) setActiveFolderId('')
      setFolderDialog(null)
      setCreatedMigrationFolderId('')
      setMigrationError('')
      notify(copy(['文件夹已移除。', 'Folder removed.']))
      await workspace.reload()
      return
    }

    const trimmed = folderNameInput.trim()
    if (!trimmed) throw new Error(copy(['请输入文件夹名称。', 'Enter a folder name.']))
    const duplicate = cloudFolders.some(
      f => f.name === trimmed && (folderDialog.action === 'create' || f.id !== folderDialog.folder.id),
    )
    if (duplicate) throw new Error(copy(['已存在同名文件夹，请换一个名称。', 'Folder name already exists.']))
    if (folderDialog.action === 'create') {
      await backend.saveWorkspace('folder', crypto.randomUUID(), 0, { name: trimmed })
      notify(copy(['已新建文件夹。', 'Folder created.']))
    } else {
      await backend.saveWorkspace('folder', folderDialog.folder.id, folderDialog.folder.revision, { ...folderDialog.folder.value, name: trimmed })
      notify(copy(['文件夹已重命名。', 'Folder renamed.']))
    }
    setFolderDialog(null)
    await workspace.reload()
  }

  async function movePostToFolder(item: UnifiedTextItem, destinationFolderId: string) {
    if (!destinationFolderId || !cloudFolders.some(f => f.id === destinationFolderId)) {
      throw new Error(copy(['请选择有效的文件夹。', 'Select a valid folder.']))
    }
    if (item.entryKind === 'post') {
      const val: CloudPostValue = {
        folderId: destinationFolderId,
        title: item.title,
        text: item.body,
        assetIds: item.assetIds,
        platform: item.platform,
        tags: item.tags,
      }
      await backend.saveWorkspace('post', item.id, item.revision, val)
    } else {
      const prev = (item.raw.value as Record<string, unknown>) ?? {}
      await backend.saveWorkspace(item.entryKind, item.id, item.revision, {
        ...prev,
        folderId: destinationFolderId,
        assetIds: item.assetIds,
      })
    }
    setMoveTarget(null)
    setMoveNewFolderName('')
    notify(copy(['已更新文件夹。', 'Folder updated.']))
    await workspace.reload()
  }

  async function createAndMovePost(item: UnifiedTextItem) {
    const trimmed = moveNewFolderName.trim()
    if (!trimmed) throw new Error(copy(['请输入新文件夹名称。', 'Enter a new folder name.']))
    if (cloudFolders.some(f => f.name === trimmed)) {
      throw new Error(copy(['已存在同名文件夹，请直接点击该文件夹移入。', 'Folder already exists.']))
    }
    const newId = crypto.randomUUID()
    await backend.saveWorkspace('folder', newId, 0, { name: trimmed })
    if (item.entryKind === 'post') {
      await backend.saveWorkspace('post', item.id, item.revision, {
        folderId: newId,
        title: item.title,
        text: item.body,
        assetIds: item.assetIds,
        platform: item.platform,
        tags: item.tags,
      } satisfies CloudPostValue)
    } else {
      const prev = (item.raw.value as Record<string, unknown>) ?? {}
      await backend.saveWorkspace(item.entryKind, item.id, item.revision, {
        ...prev,
        folderId: newId,
        assetIds: item.assetIds,
      })
    }
    setMoveTarget(null)
    setMoveNewFolderName('')
    notify(copy([`已新建文件夹「${trimmed}」并移入帖子。`, `Created "${trimmed}" and moved post.`]))
    await workspace.reload()
  }

  async function saveEditing() {
    if (!editing) return
    const { kind, draft, revision, folderId, assetIds } = editing
    if (!draft.title.trim() && !draft.body.trim() && assetIds.length === 0) {
      throw new Error(uiLabel('请填写标题、正文和必填字段。'))
    }
    if (kind === 'post' && (revision > 0 || folderId)) {
      if (!folderId || !cloudFolders.some(f => f.id === folderId)) {
        throw new Error(copy(['请选择有效的文件夹。', 'Select a valid folder.']))
      }
      const payload: CloudPostValue = {
        folderId,
        title: draft.title.trim() || copy(['未命名帖子', 'Untitled post']),
        text: draft.body,
        assetIds: [...assetIds],
        platform: draft.platform,
        tags: draft.tags || '',
      }
      await backend.saveWorkspace('post', draft.id, revision, payload)
    } else if (kind === 'template') {
      const payload = {
        id: draft.id,
        name: draft.title.trim(),
        category: '',
        platform: draft.platform,
        title: draft.title.trim(),
        body: draft.body,
        tags: draft.tags,
        imageSuggestion: draft.imageSuggestion,
        folderId,
        assetIds: [...assetIds],
        cloudAssetIds: [...assetIds],
      }
      await backend.saveWorkspace('template', draft.id, revision, payload)
    } else {
      const payload = {
        ...draft,
        topic: draft.topic || draft.title,
        folderId,
        assetIds: [...assetIds],
        cloudAssetIds: [...assetIds],
      }
      await backend.saveWorkspace('draft', draft.id, revision, payload)
    }
    notify(copy(['已保存到内容库。', 'Saved to library.']))
    if (currentFolder || unfiledMode) setActiveFolderId(folderId ?? 'unfiled')
    setSearch('')
    setEditing(null)
    await workspace.reload()
  }

  async function deleteEditing() {
    if (!editing || editing.revision <= 0) return
    if (editing.kind === 'post') {
      await backend.saveWorkspace('post', editing.draft.id, editing.revision, { deleted: true })
    } else {
      await backend.saveWorkspace(editing.kind, editing.draft.id, editing.revision, null)
    }
    setEditing(null)
    notify(copy(['已删除。', 'Deleted.']))
    await workspace.reload()
  }

  function folderCount(folder: CloudFolder) {
    return textItems.filter(item => item.folderId === folder.id).length
      + folder.assetIds.filter(id => assetsById.has(id)).length
  }
  const removeContainedCount = folderDialog?.action === 'remove' ? folderCount(folderDialog.folder) : 0
  const otherFoldersForRemove =
    folderDialog?.action === 'remove'
      ? cloudFolders.filter(f => f.id !== folderDialog.folder.id)
      : []

  const hasGlass = typeof IntersectionObserver !== 'undefined'

  async function exportFolder() {
    if (!currentFolder || !readImage) return
    const posts = textItems.filter(item => item.folderId === currentFolder.id)
      .map(({ title, body, tags, platform, assetIds }) => ({ title, text: body, tags, platform, assetIds }))
    const ids = currentFolder.assetIds.filter(id => assetsById.has(id))
    const blob = await exportLibrary(currentFolder.name, ids, posts, assetsById, readImage)
    const name = currentFolder.name.replace(/[\\/:*?"<>|]/g, '_') + '.zip'
    if (backend.saveZip) await backend.saveZip(blob, name)
    else downloadFile(blob, name)
  }

  return (
    <div className="zs-xhs-library">
      {operation.feedback}

      <div className="zs-xhs-toolbar">
        {disk && <Radio.Group size="small" optionType="button" value={backend === disk}
          disabled={operation.busy} onChange={event => onStorageChange(event.target.value)}
          options={[{ value: false, label: copy(['云端', 'Cloud']) }, { value: true, label: copy(['本地', 'Local']) }]} />}
        <Input
          allowClear
          prefix={<Search size={15} style={{ color: 'var(--zv-ink-muted)' }} />}
          placeholder={copy(['搜索标题、文案或图片…', 'Search titles, posts, or images…'])}
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        <Button
          type="primary"
          icon={<Plus size={15} />}
          onClick={() => {
            setInlineNewFolderName('')
            setEditing({
              kind: 'post',
              draft: newDraft('xiaohongshu'),
              revision: 0,
              folderId: currentFolder?.id ?? null,
              assetIds: [],
            })
          }}
        >
          {copy(['新建文案', 'New note'])}
        </Button>
        {backend.uploadAsset && (
          <>
            <input
              ref={uploadInputRef}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp"
              style={{ display: 'none' }}
              onChange={event => {
                void handleUploadFiles(event.target.files)
                event.currentTarget.value = ''
              }}
            />
            <input ref={node => { directoryInput.current = node; node?.setAttribute('webkitdirectory', '') }}
              type="file" multiple hidden aria-label={copy(['选择本地目录', 'Choose directory'])}
              onChange={event => {
                const files = Array.from(event.target.files ?? [])
                event.target.value = ''
                void operation.run(() => importFolder(files, true))
              }} />
            <input ref={zipInput} type="file" hidden accept=".zip" aria-label={copy(['选择 ZIP', 'Choose ZIP'])}
              onChange={event => {
                const files = Array.from(event.target.files ?? [])
                event.target.value = ''
                void operation.run(() => importFolder(files, false))
              }} />
            <Dropdown trigger={['click']} disabled={operation.busy || workspace.busy} menu={{items: [
              { key: 'images', label: copy(['导入图片', 'Import images']), onClick: () => uploadInputRef.current?.click() },
              { key: 'directory', label: copy(['导入本地目录', 'Import local directory']), onClick: () => directoryInput.current?.click() },
              { key: 'zip', label: copy(['导入 ZIP', 'Import ZIP']), onClick: () => zipInput.current?.click() },
            ]}}>
              <Button icon={<Upload size={15} />} loading={operation.busy}>{copy(['导入', 'Import'])}</Button>
            </Dropdown>
          </>
        )}
        <RefreshButton busy={workspace.busy || assets.busy} onClick={() => { void workspace.reload(); void assets.reload() }} />
      </div>

      {/* Cloud Folder Bar (kind=folder persisted to /v1/workspace) */}
      <div className="zs-folders">
        <div className="zs-folder-tools">
          <button type="button" aria-pressed={!currentFolder && !unfiledMode} onClick={() => setActiveFolderId('')}>
            {copy(['全部', 'All'])}
          </button>
          <button type="button" aria-pressed={unfiledMode} onClick={() => setActiveFolderId('unfiled')}>
            {copy(['未分类', 'Unfiled'])}
          </button>
          <button
            type="button"
            onClick={() => {
              setFolderNameInput('')
              setFolderDialog({ action: 'create' })
            }}
          >
            <FolderPlus size={15} />
            {copy(['新建文件夹', 'New folder'])}
          </button>
          {!currentFolder && cloudFolders.length > 0 && (
            <button type="button" onClick={() => setFoldersExpanded(v => !v)}>
              {foldersExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              {foldersExpanded ? copy(['收起文件夹', 'Hide folders']) : copy([`展开文件夹（${cloudFolders.length}）`, `Show folders (${cloudFolders.length})`])}
            </button>
          )}
          {currentFolder && (
            <>
              {readImage && <button type="button" disabled={operation.busy || assets.busy}
                onClick={() => void operation.run(exportFolder)}>
                <Download size={15} />{copy(['导出 ZIP', 'Export ZIP'])}
              </button>}
              <button
                type="button"
                onClick={() => {
                  setFolderNameInput(currentFolder.name)
                  setFolderDialog({ action: 'rename', folder: currentFolder })
                }}
              >
                <Pencil size={14} />
                {copy(['重命名', 'Rename'])}
              </button>
              <button
                type="button"
                onClick={() => openRemoveFolderDialog(currentFolder)}
              >
                <Trash2 size={14} />
                {copy(['移除文件夹', 'Remove folder'])}
              </button>
            </>
          )}
        </div>

        {currentFolder && (
          <nav className="zs-folder-breadcrumb" aria-label={copy(['文件夹路径', 'Folder breadcrumb'])}>
            <button type="button" className="zs-folder-back" onClick={() => setActiveFolderId('')}>
              <ArrowLeft size={14} />
              <span>{copy(['全部内容', 'All content'])}</span>
            </button>
            <span className="zs-folder-sep" aria-hidden="true">/</span>
            <strong className="zs-folder-current">{currentFolder.name}</strong>
          </nav>
        )}

        {foldersExpanded && !currentFolder && cloudFolders.length > 0 && (
          <div className="zs-folder-grid">
            {cloudFolders.map(folder => {
              const count = folderCount(folder)
              return (
                <button
                  key={folder.id}
                  type="button"
                  className="zs-folder-tile"
                  title={folder.name}
                  aria-label={`${folder.name} · ${count} 条`}
                  onClick={() => setActiveFolderId(folder.id)}
                >
                  {hasGlass ? (
                    <div className="zs-pocket" aria-hidden="true">
                      <GlassFolder
                        options={{
                          height: 0,
                          folder: {
                            label: folder.name,
                            count,
                            previews: folderPreviewItems(folder, textItems, assetsById).map(p => p.title),
                          },
                        }}
                      />
                    </div>
                  ) : (
                    <span className="zs-folder-fallback" aria-hidden="true" />
                  )}
                  <span className="zs-folder-name">{folder.name}</span>
                  <small>{count} {copy(['项', 'items'])}</small>
                </button>
              )
            })}
          </div>
        )}
      </div>

      <LoadState error={workspace.error || assets.error} busy={workspace.busy || assets.busy}>
        {visibleTexts.length === 0 && visibleImages.length === 0 ? (
          <EmptyData
            text={
              search
                ? copy(['未找到匹配的文案或图片。', 'No matching posts or images.'])
                : currentFolder
                  ? copy([`文件夹「${currentFolder.name}」暂无内容。`, `No content in "${currentFolder.name}" yet.`])
                  : copy(['内容库为空。', 'Your library is empty.'])
            }
          />
        ) : (
          <>
            {visibleTexts.length > 0 && (
              <section>
                <div className="zs-xhs-section-head">
                  <h3>{copy(['帖子与草稿', 'Posts and drafts'])} ({visibleTexts.length})</h3>
                </div>
                <ul className="zs-xhs-card-list">
                  {visibleTexts.map(item => {
                    const assignedFolder = item.folderId ? cloudFolders.find(f => f.id === item.folderId) : null
                    return (
                      <li key={`${item.entryKind}:${item.id}`} className="zs-xhs-note-card">
                        <div className="zs-xhs-note-head">
                          <Tag color={item.entryKind === 'post' ? 'geekblue' : item.entryKind === 'template' ? 'purple' : 'blue'}>
                            {item.entryKind === 'post' ? copy(['帖子', 'Post']) : item.entryKind === 'template' ? copy(['旧模板', 'Legacy Template']) : copy(['草稿', 'Draft'])}
                          </Tag>
                          <Tag className="zv-platform-tag">
                            <PlatformIcon platform={item.platform} size={16} decorative />
                            <span>{platformLabel(item.platform)}</span>
                          </Tag>
                          {assignedFolder && <Tag color="cyan">{assignedFolder.name}</Tag>}
                          {item.assetIds.length > 0 ? (
                            <Tag icon={<ImageIcon size={11} style={{ verticalAlign: -1, marginRight: 3 }} />}>
                              {item.assetIds.length} {copy(['张配图', 'img'])}
                            </Tag>
                          ) : (
                            <Tag>{copy(['无图帖', 'Text only'])}</Tag>
                          )}
                          <span className="zv-muted" style={{ fontSize: 12, marginLeft: 'auto' }}>
                            {new Date(item.updatedAt).toLocaleDateString('zh-CN')}
                          </span>
                        </div>
                        <strong className="zs-xhs-note-title">{item.title}</strong>
                        <p className="zs-xhs-note-excerpt">{item.body || copy(['（暂无正文）', '(Empty)'])}</p>
                        {item.assetIds.length > 0 && (
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                            {item.assetIds.slice(0, 4).map(assetId => {
                              const linked = assetsById.get(assetId)
                              if (!linked) return null
                              return (
                                <div key={assetId} style={{ width: 56, height: 56, borderRadius: 8, overflow: 'hidden' }}>
                                  <AssetImage asset={linked} cache={cache} readAsset={readImage} thumbnail compact />
                                </div>
                              )
                            })}
                          </div>
                        )}
                        <div className="zs-xhs-note-actions">
                          <Button
                            size="small"
                            icon={<Copy size={13} />}
                            onClick={() => {
                              void navigator.clipboard.writeText(`${item.title}\n\n${item.body}${item.tags ? `\n\n${item.tags}` : ''}`)
                              notify(copy(['已复制全文到剪贴板。', 'Copied to clipboard.']))
                            }}
                          >
                            {copy(['复制', 'Copy'])}
                          </Button>
                          <Button
                            size="small"
                            icon={<Pencil size={13} />}
                            onClick={() => {
                              const base = newDraft(item.platform)
                              const existing = item.raw.value as Partial<Draft>
                              setInlineNewFolderName('')
                              setEditing({
                                kind: item.entryKind,
                                revision: item.revision,
                                folderId: item.folderId,
                                assetIds: item.assetIds,
                                draft: {
                                  ...base,
                                  ...existing,
                                  id: item.id,
                                  title: item.title,
                                  body: item.body,
                                  tags: item.tags,
                                  platform: item.platform,
                                  cloudAssetIds: item.assetIds,
                                },
                              })
                            }}
                          >
                            {copy(['编辑', 'Edit'])}
                          </Button>
                          <button
                            type="button"
                            className="zs-file-move"
                            aria-label={`${copy(['移至文件夹', 'Move to folder'])} · ${item.title}`}
                            onClick={() => {
                              setMoveNewFolderName('')
                              setMoveTarget(item)
                            }}
                          >
                            <FolderInput size={14} />
                            <span>{assignedFolder?.name ?? copy(['归档', 'Folder'])}</span>
                          </button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </section>
            )}

            {visibleImages.length > 0 && (
              <section>
                <div className="zs-xhs-section-head">
                  <h3>{copy(['图片素材', 'Images'])} ({visibleImages.length})</h3>
                </div>
                <div className="zs-xhs-image-grid">
                  {visibleImages.map(asset => (
                    <article key={asset.id} className="zs-xhs-image-card">
                      <AssetImage asset={asset} cache={cache} readAsset={readImage} />
                      <div className="zs-xhs-image-meta">
                        <span className="zs-xhs-image-name" title={asset.name}>{asset.name}</span>
                        <div className="zs-xhs-image-ops">
                          {backend.readAsset && (
                            <Button
                              size="small"
                              type="text"
                              title={uiLabel('下载原图')}
                              aria-label={uiLabel('下载原图')}
                              icon={<Download size={14} />}
                              onClick={() => void operation.run(async () => downloadFile(await backend.readAsset!(asset.id), asset.name))}
                            />
                          )}
                          {backend.removeAsset && (
                            <Button
                              size="small"
                              type="text"
                              danger
                              title={uiLabel('删除')}
                              aria-label={uiLabel('删除')}
                              icon={<Trash2 size={14} />}
                              onClick={() => setRemoveAsset(asset)}
                            />
                          )}
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </LoadState>

      <Modal
        centered
        destroyOnHidden
        width={680}
        open={!!editing}
        title={editing?.revision ? copy(['编辑文案', 'Edit note']) : copy(['新建文案', 'New note'])}
        footer={null}
        onCancel={() => setEditing(null)}
      >
        {editing && (
          <div className="zv-stack">
            <div className="zv-fields">
              <label>
                {uiLabel('发布平台')}
                <Select
                  aria-label={uiLabel('发布平台')}
                  value={editing.draft.platform}
                  options={[
                    { value: 'xiaohongshu', label: <PlatformBadge platform="xiaohongshu" size={16} label={uiLabel('小红书')} /> },
                    { value: 'xianyu', label: <PlatformBadge platform="xianyu" size={16} label={uiLabel('闲鱼')} /> },
                    { value: 'douyin', label: <PlatformBadge platform="douyin" size={16} label={uiLabel('抖音')} /> },
                  ]}
                  onChange={p => setEditing({ ...editing, draft: { ...editing.draft, platform: p } })}
                />
              </label>
              <label>
                {copy(['归档文件夹', 'Archive folder'])}
                <Select
                  aria-label={copy(['归档文件夹', 'Archive folder'])}
                  allowClear={!editing.revision || editing.kind !== 'post'}
                  placeholder={copy(['未分类', 'Unfiled'])}
                  value={editing.folderId ?? undefined}
                  options={cloudFolders.map(f => ({ value: f.id, label: f.name }))}
                  onChange={v => setEditing({ ...editing, folderId: v || null })}
                />
              </label>
            </div>
            {editing.kind === 'post' && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <Input
                  maxLength={64}
                  aria-label={copy(['快速新建文件夹', 'Quick create folder'])}
                  placeholder={copy(['没有合适目录？输入名称直接新建并选中', 'Create & select a new folder'])}
                  value={inlineNewFolderName}
                  onChange={e => setInlineNewFolderName(e.target.value)}
                  onPressEnter={e => {
                    if (!e.nativeEvent.isComposing) void operation.run(createInlineFolderForEditing)
                  }}
                />
                <Button
                  size="small"
                  icon={<FolderPlus size={14} />}
                  loading={creatingInlineFolder}
                  disabled={!inlineNewFolderName.trim() || operation.busy}
                  onClick={() => void operation.run(createInlineFolderForEditing)}
                >
                  {copy(['新建并选中', 'Create & select'])}
                </Button>
              </div>
            )}
            {imageItems.length > 0 && (
              <label>
                {copy(['关联图片素材（可选，留空即无图保存）', 'Attach images (optional; leave empty for text-only)'])}
                <Select
                  mode="multiple"
                  allowClear
                  aria-label={copy(['关联图片素材', 'Attach images'])}
                  placeholder={copy(['不附带图片（无图保存）', 'No images (text-only)'])}
                  value={editing.assetIds}
                  options={imageItems.map(a => ({ value: a.id, label: a.name }))}
                  onChange={vals => setEditing({ ...editing, assetIds: vals })}
                />
              </label>
            )}
            <Editor
              draft={editing.draft}
              busy={operation.busy}
              onChange={next => setEditing({ ...editing, draft: next })}
              onSave={() => void operation.run(saveEditing)}
              onDelete={editing.revision > 0 ? () => void operation.run(deleteEditing) : undefined}
              saveLabel={copy(['保存', 'Save'])}
            />
          </div>
        )}
      </Modal>

      {/* Cloud Folder Create / Rename / Guided Non-Empty Delete Modal */}
      <Modal
        centered
        destroyOnHidden
        open={!!folderDialog}
        title={
          folderDialog?.action === 'create'
            ? copy(['新建文件夹', 'New folder'])
            : folderDialog?.action === 'rename'
              ? copy(['重命名文件夹', 'Rename folder'])
              : copy(['移除文件夹', 'Remove folder'])
        }
        okText={
          folderDialog?.action === 'remove'
            ? migrationError
              ? copy(['刷新并重试迁移', 'Refresh & retry migration'])
              : removeContainedCount > 0
                ? copy(['迁移帖子并移除文件夹', 'Migrate posts & remove'])
                : copy(['确认移除', 'Remove'])
            : copy(['保存', 'Save'])
        }
        cancelText={copy(['取消', 'Cancel'])}
        okButtonProps={{
          danger: folderDialog?.action === 'remove',
          disabled:
            folderDialog?.action === 'remove' &&
            removeContainedCount > 0 &&
            (migrateMode === 'existing'
              ? !migrateTargetFolderId || !otherFoldersForRemove.some(f => f.id === migrateTargetFolderId)
              : !createdMigrationFolderId && !migrateNewFolderName.trim()),
        }}
        confirmLoading={operation.busy}
        onCancel={() => {
          setFolderDialog(null)
          setMigrationError('')
          setCreatedMigrationFolderId('')
        }}
        onOk={() => void operation.run(saveFolderDialog)}
      >
        {folderDialog?.action === 'remove' ? (
          <div className="zv-stack">
            {migrationError && (
              <Alert
                type="error"
                showIcon
                title={migrationError}
                action={
                  <Button size="small" icon={<RefreshCw size={12} />} onClick={() => void workspace.reload()}>
                    {copy(['刷新列表', 'Refresh'])}
                  </Button>
                }
              />
            )}
            {removeContainedCount === 0 ? (
              <p>{folderDialog.folder.name} · {copy(['该文件夹当前为空，可直接移除。', 'This folder is empty and can be removed directly.'])}</p>
            ) : (
              <>
                <p>
                  {copy([
                    `文件夹「${folderDialog.folder.name}」内有 ${removeContainedCount} 项内容。请选择迁移目标，迁移完成后将移除原文件夹。`,
                    `"${folderDialog.folder.name}" contains ${removeContainedCount} item(s). Choose a destination folder to migrate all items before deleting this folder:`,
                  ])}
                </p>
                <Radio.Group
                  value={migrateMode}
                  onChange={e => setMigrateMode(e.target.value)}
                  style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
                >
                  {otherFoldersForRemove.length > 0 && (
                    <Radio value="existing">
                      {copy(['迁移到另一现有文件夹', 'Migrate to another existing folder'])}
                    </Radio>
                  )}
                  <Radio value="new">
                    {copy(['新建目标文件夹并迁入', 'Create a new folder and migrate'])}
                  </Radio>
                </Radio.Group>
                {migrateMode === 'existing' && otherFoldersForRemove.length > 0 ? (
                  <Select
                    aria-label={copy(['迁移目标文件夹', 'Destination folder'])}
                    value={migrateTargetFolderId || undefined}
                    placeholder={copy(['请选择目标文件夹', 'Select destination folder'])}
                    options={otherFoldersForRemove.map(f => ({ value: f.id, label: f.name }))}
                    onChange={v => setMigrateTargetFolderId(v)}
                  />
                ) : (
                  <Input
                    maxLength={64}
                    aria-label={copy(['新目标文件夹名称', 'New destination folder name'])}
                    placeholder={copy(['输入新建目标文件夹名称（如：归档备用）', 'Enter new destination folder name'])}
                    value={migrateNewFolderName}
                    disabled={!!createdMigrationFolderId}
                    onChange={e => setMigrateNewFolderName(e.target.value)}
                  />
                )}
              </>
            )}
          </div>
        ) : (
          <Input
            autoFocus
            maxLength={64}
            aria-label={copy(['文件夹名称', 'Folder name'])}
            value={folderNameInput}
            onChange={e => setFolderNameInput(e.target.value)}
            onPressEnter={e => { if (!e.nativeEvent.isComposing) void operation.run(saveFolderDialog) }}
          />
        )}
      </Modal>

      {/* Move Post to Valid Cloud Folder Modal (NEVER null for kind='post') */}
      <Modal
        centered
        destroyOnHidden
        open={!!moveTarget}
        title={copy(['移至文件夹', 'Move to folder'])}
        footer={null}
        onCancel={() => setMoveTarget(null)}
      >
        {moveTarget && (
          <div className="zv-stack">
            <strong>{moveTarget.title}</strong>
            <div className="zs-folder-tools">
              {cloudFolders.map(f => (
                <button
                  key={f.id}
                  type="button"
                  disabled={moveTarget.folderId === f.id || operation.busy}
                  onClick={() => void operation.run(() => movePostToFolder(moveTarget, f.id))}
                >
                  {f.name}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <Input
                maxLength={64}
                aria-label={copy(['新建并移入文件夹', 'Create & move to folder'])}
                placeholder={copy(['或新建一个文件夹并移入', 'Or create a new folder and move'])}
                value={moveNewFolderName}
                onChange={e => setMoveNewFolderName(e.target.value)}
              />
              <Button
                size="small"
                icon={<FolderPlus size={14} />}
                disabled={!moveNewFolderName.trim() || operation.busy}
                onClick={() => void operation.run(() => createAndMovePost(moveTarget))}
              >
                {copy(['新建并移入', 'Create & move'])}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Delete Asset Modal */}
      <Modal
        centered
        destroyOnHidden
        open={!!removeAsset}
        title={uiLabel('确认删除图片？')}
        okText={uiLabel('删除')}
        cancelText={uiLabel('取消')}
        okButtonProps={{ danger: true }}
        confirmLoading={operation.busy}
        onCancel={() => setRemoveAsset(null)}
        onOk={() => void operation.run(async () => {
          if (!removeAsset || !backend.removeAsset) return
          await backend.removeAsset(removeAsset.id)
          dissolveLibraryImage(removeAsset.id)
          cache.delete(removeAsset.id)
          setRemoveAsset(null)
          await assets.reload()
        })}
      >
        <p>{removeAsset?.name}</p>
      </Modal>
    </div>
  )
}
