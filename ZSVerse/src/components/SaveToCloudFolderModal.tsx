import { useEffect, useState } from 'react'
import { Checkbox, Input, Modal, Select } from 'antd'
import { FolderPlus } from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import { Button } from './GlassControls'
import { PlatformBadge } from './PlatformIcon'
import { notify } from '../mvp/toast'
import type { Draft } from '../mvp/api'
import { assetsApi, workspaceApi, type Asset, type WorkspaceEntry, type WorkspaceKind } from '../web/api'
import type { CloudFolderValue, CloudPostValue, ContentLibraryBackend } from '../web/UnifiedContentLibrary'
import { label as uiLabel, useSiteLanguage } from '../web/siteLocale'

function decodeAssetName(asset: Asset): Asset {
  try {
    return { ...asset, name: decodeURIComponent(asset.name) }
  } catch {
    return asset
  }
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  const step = 0x8000
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step))
  }
  return btoa(binary)
}

function base64ToBlob(base64: string, contentType: string): Blob {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new Blob([bytes], { type: contentType || 'image/png' })
}

export const webCloudArchiveBackend: ContentLibraryBackend = {
  listWorkspace: () => workspaceApi.list(),
  saveWorkspace: (kind: WorkspaceKind, id: string, baseRevision: number, value: unknown) =>
    workspaceApi.save(kind, id, baseRevision, value),
  listAssets: () => assetsApi.list(),
  readAsset: (id: string, signal?: AbortSignal) => assetsApi.read(id, signal),
  uploadAsset: (file: Blob, name: string) => assetsApi.upload(file, name),
  removeAsset: (id: string) => assetsApi.remove(id),
}

export function createDesktopLocalBackend() {
  let scope: Promise<string> | undefined
  async function request<T>(action: string, input: Record<string, unknown> = {}): Promise<T> {
    scope ??= invoke<string>('local_library', { scope: null, request: null }).catch(error => {
      scope = undefined
      throw error
    })
    return invoke<T>('local_library', { scope: await scope, request: { action, ...input } })
  }
  const backend: ContentLibraryBackend & { saveZip: (blob: Blob, name: string) => Promise<void> } = {
    listWorkspace: () => request('list'),
    saveWorkspace: (kind, id, baseRevision, value) => request('save', { kind, id, baseRevision, value }),
    listAssets: () => request('assets'),
    readAsset: async (id, signal) => {
      signal?.throwIfAborted()
      const result = await request<{ base64: string; contentType: string }>('read', { id })
      signal?.throwIfAborted()
      return base64ToBlob(result.base64, result.contentType)
    },
    uploadAsset: async (file, name) => request('upload', { name, data: await blobToBase64(file) }),
    removeAsset: id => request('remove', { id }),
    saveZip: async (blob, name) => invoke<void>('save_library_zip', { name, data: await blobToBase64(blob) }),
  }
  return backend
}

export function createDesktopCloudBackend(): ContentLibraryBackend {
  return {
    listWorkspace: async () => {
      const response = await invoke<{ entries?: WorkspaceEntry<unknown>[] }>('workspace_list_all')
      return { entries: Array.isArray(response?.entries) ? response.entries : [] }
    },
    saveWorkspace: async (kind, id, baseRevision, value) =>
      invoke<{ revision: number }>('workspace_save_entry', {
        kind,
        id,
        baseRevision,
        value,
      }),
    listAssets: async () => {
      const response = await invoke<{ entries?: Asset[] }>('workspace_list_assets')
      const raw = Array.isArray(response?.entries) ? response.entries : []
      return { entries: raw.map(decodeAssetName) }
    },
    readAsset: async (id: string) => {
      const response = await invoke<{ contentType?: string; base64?: string }>('workspace_read_asset', { id })
      if (!response?.base64) throw new Error('云端素材内容为空')
      return base64ToBlob(response.base64, response.contentType || 'image/png')
    },
    uploadAsset: async (file: Blob, name: string) => {
      const contentType = file.type && ['image/png', 'image/jpeg', 'image/webp'].includes(file.type)
        ? file.type
        : 'image/png'
      const base64Data = await blobToBase64(file)
      const created = await invoke<Asset>('workspace_upload_asset', {
        name,
        contentType,
        base64Data,
      })
      return decodeAssetName(created)
    },
    removeAsset: async (id: string) => {
      await invoke('workspace_delete_asset', { id })
    },
  }
}

export type ArchivableImage = {
  id: string
  name: string
  getBlob?: () => Promise<Blob>
  existingAssetId?: string
}

type CloudFolderOption = {
  id: string
  name: string
}

export function SaveToCloudFolderModal({
  open,
  onClose,
  backend = webCloudArchiveBackend,
  initialTitle,
  initialText,
  initialPlatform = 'xiaohongshu',
  initialTags = '',
  initialImages = [],
}: {
  open: boolean
  onClose: () => void
  backend?: ContentLibraryBackend
  initialTitle: string
  initialText: string
  initialPlatform?: Draft['platform']
  initialTags?: string
  initialImages?: ArchivableImage[]
}) {
  const { copy } = useSiteLanguage()
  const [folders, setFolders] = useState<CloudFolderOption[]>([])
  const [loadingFolders, setLoadingFolders] = useState(false)
  const [folderId, setFolderId] = useState('')
  const [newFolderName, setNewFolderName] = useState('')
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [title, setTitle] = useState(initialTitle)
  const [text, setText] = useState(initialText)
  const [platform, setPlatform] = useState<Draft['platform']>(initialPlatform)
  const [tags, setTags] = useState(initialTags)
  const [selectedImageIds, setSelectedImageIds] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    setTitle(initialTitle)
    setText(initialText)
    setPlatform(initialPlatform)
    setTags(initialTags)
    setSelectedImageIds(initialImages.map(img => img.id))
    setError('')
    setNewFolderName('')
    let alive = true
    setLoadingFolders(true)
    void backend
      .listWorkspace()
      .then(res => {
        if (!alive) return
        const list = (res.entries ?? [])
          .filter(entry => entry.kind === 'folder' && entry.value && !(entry.value as CloudFolderValue).deleted)
          .map(entry => ({
            id: entry.id,
            name: String((entry.value as CloudFolderValue).name || '').trim(),
          }))
          .filter(item => item.name.length > 0)
        setFolders(list)
        setFolderId('')
      })
      .catch(err => {
        if (!alive) return
        setError(err instanceof Error ? err.message : copy(['读取文件夹失败，请重试。', 'Failed to load folders.']))
      })
      .finally(() => {
        if (alive) setLoadingFolders(false)
      })
    return () => {
      alive = false
    }
  }, [open, initialTitle, initialText, initialPlatform, initialTags]) // eslint-disable-line react-hooks/exhaustive-deps

  async function handleCreateFolder() {
    const trimmed = newFolderName.trim()
    if (!trimmed) {
      setError(copy(['请输入新文件夹名称。', 'Enter a folder name.']))
      return
    }
    if (folders.some(f => f.name === trimmed)) {
      setError(copy(['已存在同名文件夹，请直接选择或更换名称。', 'Folder name already exists.']))
      return
    }
    setCreatingFolder(true)
    setError('')
    try {
      const id = crypto.randomUUID()
      await backend.saveWorkspace('folder', id, 0, { name: trimmed })
      setFolders(prev => [{ id, name: trimmed }, ...prev])
      setFolderId(id)
      setNewFolderName('')
      notify(copy([`已新建文件夹「${trimmed}」`, `Created folder "${trimmed}"`]))
    } catch (err) {
      setError(err instanceof Error ? err.message : copy(['新建文件夹失败，请重试。', 'Could not create folder.']))
    } finally {
      setCreatingFolder(false)
    }
  }

  async function handleSave() {
    if (folderId && !folders.some(f => f.id === folderId)) {
      setError(copy(['请先选择或新建一个有效的文件夹。', 'Select or create a valid folder first.']))
      return
    }
    const chosenImages = initialImages.filter(img => selectedImageIds.includes(img.id))
    const trimmedTitle = title.trim()
    const trimmedText = text.trim()
    if (!trimmedTitle && !trimmedText && chosenImages.length === 0) {
      setError(copy(['请至少填写标题、正文或保留一张图片。', 'Provide a title, body text, or at least one image.']))
      return
    }
    setSaving(true)
    setError('')
    try {
      const assetIds: string[] = []
      for (const img of chosenImages) {
        if (img.existingAssetId) {
          if (!assetIds.includes(img.existingAssetId)) assetIds.push(img.existingAssetId)
        } else if (img.getBlob) {
          if (!backend.uploadAsset) {
            throw new Error(copy(['当前无法保存图片。', 'Image saving is unavailable.']))
          }
          const blob = await img.getBlob()
          const uploaded = (await backend.uploadAsset(blob, img.name)) as Asset
          if (!uploaded?.id) throw new Error(copy(['图片保存后未返回有效素材 ID。', 'Asset upload returned no ID.']))
          if (!assetIds.includes(uploaded.id)) assetIds.push(uploaded.id)
        }
      }
      const payload: CloudPostValue = {
        folderId,
        title: trimmedTitle || copy(['未命名作品', 'Untitled post']),
        text,
        assetIds,
        platform,
        tags,
      }
      if (folderId) {
        await backend.saveWorkspace('post', crypto.randomUUID(), 0, payload)
      } else {
        const id = crypto.randomUUID()
        const now = new Date().toISOString()
        await backend.saveWorkspace('draft', id, 0, {
          id, title: payload.title, topic: payload.title, body: text, tags, platform, assetIds,
          cloudAssetIds: assetIds, titleOptions: [], imageSuggestion: '', sellingPoints: '',
          createdAt: now, updatedAt: now,
        })
      }
      const folderName = folders.find(f => f.id === folderId)?.name ?? ''
      notify(
        copy([
          folderName ? `已保存到「${folderName}」` : '已保存到内容库',
          folderName ? `Saved to "${folderName}"` : 'Saved to library',
        ]),
        'success',
      )
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : copy(['保存到内容库失败，请重试。', 'Could not save to the library.']))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      centered
      destroyOnHidden
      open={open}
      width={600}
      title={copy(['保存到内容库', 'Save to library'])}
      okText={copy(['保存', 'Save'])}
      cancelText={copy(['取消', 'Cancel'])}
      confirmLoading={saving}
      okButtonProps={{ disabled: loadingFolders || creatingFolder }}
      onCancel={onClose}
      onOk={() => void handleSave()}
    >
      <div className="zv-stack">
        {error && <p role="alert" style={{ color: '#cf1322', margin: 0 }}>{error}</p>}

        <label>
          {copy(['保存位置', 'Destination'])}
          <Select
            aria-label={copy(['保存位置', 'Destination'])}
            loading={loadingFolders}
            value={folderId}
            options={[{ value: '', label: copy(['未分类', 'Unfiled']) }, ...folders.map(f => ({ value: f.id, label: f.name }))]}
            onChange={v => { setFolderId(v); setError('') }}
            style={{ width: '100%', marginTop: 4 }}
          />
        </label>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <Input
            maxLength={64}
            aria-label={copy(['新建目标文件夹名称', 'New folder name'])}
            placeholder={copy(['或直接新建文件夹（如：爆款图文）', 'Or create a new folder'])}
            value={newFolderName}
            onChange={e => setNewFolderName(e.target.value)}
            onPressEnter={e => {
              if (!e.nativeEvent.isComposing) void handleCreateFolder()
            }}
          />
          <Button
            icon={<FolderPlus size={14} />}
            loading={creatingFolder}
            disabled={!newFolderName.trim() || saving}
            onClick={() => void handleCreateFolder()}
          >
            {copy(['新建并选中', 'Create & select'])}
          </Button>
        </div>

        <div className="zv-fields">
          <label>
            {uiLabel('发布平台')}
            <Select
              aria-label={uiLabel('发布平台')}
              value={platform}
              options={[
                { value: 'xiaohongshu', label: <PlatformBadge platform="xiaohongshu" size={16} label={uiLabel('小红书')} /> },
                { value: 'xianyu', label: <PlatformBadge platform="xianyu" size={16} label={uiLabel('闲鱼')} /> },
                { value: 'douyin', label: <PlatformBadge platform="douyin" size={16} label={uiLabel('抖音')} /> },
              ]}
              onChange={v => setPlatform(v)}
            />
          </label>
          <label>
            {copy(['帖子标题', 'Post title'])}
            <Input
              aria-label={copy(['帖子标题', 'Post title'])}
              maxLength={200}
              value={title}
              onChange={e => setTitle(e.target.value)}
            />
          </label>
        </div>

        <label>
          {copy(['正文内容', 'Post text'])}
          <Input.TextArea
            aria-label={copy(['正文内容', 'Post text'])}
            rows={4}
            value={text}
            onChange={e => setText(e.target.value)}
          />
        </label>

        {initialImages.length > 0 && (
          <div>
            <p style={{ margin: '0 0 6px', fontWeight: 600 }}>
              {copy(['同时归档以下图片（取消全部勾选则存为无图帖）', 'Include images (uncheck all for a text-only post)'])}
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              {initialImages.map(img => (
                <Checkbox
                  key={img.id}
                  checked={selectedImageIds.includes(img.id)}
                  onChange={e =>
                    setSelectedImageIds(prev =>
                      e.target.checked ? [...prev, img.id] : prev.filter(id => id !== img.id),
                    )
                  }
                >
                  {img.name}
                </Checkbox>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
