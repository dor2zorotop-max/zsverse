import { createContext, useContext, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ArrowLeft, FolderInput, FolderPlus, Pencil, Trash2 } from 'lucide-react'
import { Input, Modal } from 'antd'
import { useSiteLanguage } from '../web/siteLocale'
import { GlassFolder } from '../byunie/glass-folder/GlassFolder'
import './LibraryFolders.css'

export const LibraryAccount = createContext<string | undefined>(undefined)
export const LibraryImageMove = createContext<((id: string, title: string) => ReactNode) | undefined>(undefined)
type Source = `${'local' | 'cloud'}-${'draft' | 'template' | 'image' | 'unified'}`
type Folder = { id: string; name: string }
type Catalog = { folders: Folder[]; placements: [string, string][] }
type Dialog = { action: 'create' | 'rename' | 'remove' | 'move'; id: string; name: string; scope: string }
const change = 'zs-library-folders'

function subscribe(refresh: () => void) {
  window.addEventListener('storage', refresh)
  window.addEventListener(change, refresh)
  return () => {
    window.removeEventListener('storage', refresh)
    window.removeEventListener(change, refresh)
  }
}

function decode(raw: string | null): Catalog | null {
  if (raw === null) return { folders: [], placements: [] }
  try {
    const value: Catalog = JSON.parse(raw)
    if (
      value.folders.every(f => typeof f.id === 'string' && typeof f.name === 'string') &&
      value.placements.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(v => typeof v === 'string'))
    ) {
      return value
    }
  } catch { /* Preserve unreadable metadata for recovery. */ }
  return null
}

function StableFolderPocket({
  label,
  count,
  previewKey,
  previews,
  children,
}: {
  label: string
  count: number
  previewKey: string
  previews: string[]
  children: ReactNode
}) {
  const options = useMemo(
    () => ({ height: 0, folder: { label, count, previews } }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [label, count, previewKey],
  )
  return (
    <div className="zs-pocket" aria-hidden="true">
      <GlassFolder options={options}>{children}</GlassFolder>
    </div>
  )
}

export function useLibraryFolders(source: Source) {
  const account = useContext(LibraryAccount)
  const scope = account ? 'zs.library.v1:' + JSON.stringify([account, source]) : ''
  const { language } = useSiteLanguage()
  const t = (zh: string, en: string) => language === 'en-US' ? en : zh
  const raw = useSyncExternalStore(subscribe, () => {
    try { return scope ? localStorage.getItem(scope) : null } catch { return '' }
  })
  const catalog = useMemo(() => decode(raw), [raw])
  const folders = catalog?.folders ?? []
  const placements = useMemo(() => new Map(catalog?.placements), [catalog])
  const [view, setView] = useState({ scope, id: '' })
  const [pending, setPending] = useState<Dialog>()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const dialog = pending?.scope === scope ? pending : undefined
  const current = view.scope === scope ? folders.find(f => f.id === view.id) : undefined
  const unfiled = view.scope === scope && view.id === 'unfiled'
  const labels = {
    create: t('新建文件夹', 'New folder'),
    rename: t('重命名', 'Rename'),
    remove: t('移除文件夹', 'Remove folder'),
    move: t('移至文件夹', 'Move to folder'),
  }
  const loose = t('未分类', 'Unfiled')
  const failure = t('无法保存归类，请检查本机存储。', 'Could not save folders. Check local storage.')

  function show(action: Dialog['action'], id = '', title = '') {
    setError('')
    setName(action === 'rename' ? title : '')
    setPending({ action, scope, id, name: title })
  }

  function save(destination = '') {
    if (!dialog || !scope) return
    try {
      const latest = decode(localStorage.getItem(scope))
      if (!latest) throw Error()
      const links = new Map(latest.placements)
      const { action, id } = dialog
      const target = latest.folders.find(f => f.id === id)
      if (action === 'move') {
        if (destination && !latest.folders.some(f => f.id === destination)) {
          setError(t('文件夹已移除', 'Folder removed'))
          return
        }
        if (destination) links.set(id, destination)
        else links.delete(id)
      } else if (action === 'remove') {
        latest.folders = latest.folders.filter(f => f.id !== id)
        for (const [item, folder] of links) if (folder === id) links.delete(item)
        if (current?.id === id) setView({ scope, id: '' })
      } else {
        const title = name.trim()
        if (!title || latest.folders.some(f => f.id !== id && f.name === title)) {
          setError(t('请输入未使用的文件夹名称', 'Enter a unique folder name'))
          return
        }
        if (action === 'create') {
          const folderId = crypto.randomUUID()
          latest.folders.push({ id: folderId, name: title })
          if (id) links.set(id, folderId)
        } else if (target) {
          target.name = title
        } else {
          setError(t('文件夹已移除', 'Folder removed'))
          return
        }
      }
      localStorage.setItem(scope, JSON.stringify({ folders: latest.folders, placements: [...links] }))
      window.dispatchEvent(new Event(change))
      setPending(undefined)
    } catch { setError(failure) }
  }

  function filter<T extends { id: string }>(items: T[]) {
    if (current) return items.filter(item => placements.get(item.id) === current.id)
    return unfiled ? items.filter(item => !placements.has(item.id)) : items
  }

  function move(id: string, title: string) {
    const folder = folders.find(f => f.id === placements.get(id))
    return scope && catalog && (
      <button
        type="button"
        className="zs-file-move"
        title={labels.move}
        aria-label={labels.move + ' · ' + title}
        onClick={event => {
          event.stopPropagation()
          show('move', id, title)
        }}
      >
        <FolderInput size={15} /><span>{folder?.name ?? labels.move}</span>
      </button>
    )
  }

  function bar<T extends { id: string }>(items: T[], title: (item: T) => string, thumbnail?: (item: T) => ReactNode) {
    if (!scope) return null
    if (!catalog) return <p role="alert">{failure}</p>
    const groups = new Map<string, T[]>()
    for (const item of items) {
      const id = placements.get(item.id)
      if (!id) continue
      if (!groups.has(id)) groups.set(id, [])
      groups.get(id)!.push(item)
    }
    const cancel = () => setPending(undefined)
    const hasGlass = typeof IntersectionObserver !== 'undefined'

    return (
      <div className="zs-folders">
        <div className="zs-folder-tools">
          <button type="button" aria-pressed={!current && !unfiled} onClick={() => setView({ scope, id: '' })}>{t('全部', 'All')}</button>
          <button type="button" aria-pressed={unfiled} onClick={() => setView({ scope, id: 'unfiled' })}>{loose}</button>
          <button type="button" onClick={() => show('create')}><FolderPlus size={15} />{labels.create}</button>
        </div>

        {!!folders.length && (
          <div className="zs-folder-strip">
            {folders.map(folder => {
              const rows = groups.get(folder.id) ?? []
              const previews = rows.slice(0, 3)
              const previewTitles = previews.map(item => title(item))
              const isSelected = current?.id === folder.id
              return (
                <button
                  key={folder.id}
                  type="button"
                  className="zs-folder"
                  title={folder.name}
                  aria-label={`${folder.name} (${rows.length})`}
                  aria-pressed={isSelected}
                  onClick={() => setView({ scope, id: isSelected ? '' : folder.id })}
                >
                  {hasGlass ? (
                    <StableFolderPocket
                      label={folder.name}
                      count={rows.length}
                      previewKey={previews.map(p => p.id).join('|')}
                      previews={previewTitles}
                    >
                      {previews.map((item, index) => (
                        <span key={item.id} slot={`preview-${index}`} className="zs-sheet">
                          {thumbnail ? thumbnail(item) : title(item)}
                        </span>
                      ))}
                    </StableFolderPocket>
                  ) : (
                    <span className="zs-folder-fallback-label">
                      <span className="zs-folder-name">{folder.name}</span>
                      <small>{rows.length}</small>
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        )}

        {current && (
          <div className="zs-folder-breadcrumb" role="navigation" aria-label={t('文件夹路径', 'Folder breadcrumb')}>
            <button type="button" className="zs-file-move" onClick={() => setView({ scope, id: '' })}>
              <ArrowLeft size={14} /><span>{t('返回全部', 'All items')}</span>
            </button>
            <strong>/ {current.name}</strong>
            <span className="zv-muted" style={{ fontSize: 12 }}>
              {(groups.get(current.id) ?? []).length} {t('项内容', 'items')}
            </span>
            <div className="zs-folder-breadcrumb-actions">
              <button type="button" className="zs-file-move" aria-label={labels.rename} title={labels.rename} onClick={() => show('rename', current.id, current.name)}>
                <Pencil size={14} /><span>{labels.rename}</span>
              </button>
              <button type="button" className="zs-file-move" aria-label={labels.remove} title={labels.remove} onClick={() => show('remove', current.id, current.name)}>
                <Trash2 size={14} /><span>{labels.remove}</span>
              </button>
            </div>
          </div>
        )}

        {dialog && (
          <Modal
            centered
            open
            title={labels[dialog.action]}
            onCancel={cancel}
            cancelText={t('取消', 'Cancel')}
            okText={dialog.action === 'remove' ? labels.remove : t('保存', 'Save')}
            okButtonProps={{ danger: dialog.action === 'remove' }}
            onOk={() => save()}
            footer={dialog.action === 'move' ? null : undefined}
          >
            {dialog.action === 'move' ? (
              <div className="zs-folder-tools">
                <strong>{dialog.name}</strong>
                <button type="button" disabled={!placements.has(dialog.id)} onClick={() => save()}>{t('移出文件夹', 'Move out')}</button>
                {folders.map(f => (
                  <button key={f.id} type="button" disabled={placements.get(dialog.id) === f.id} onClick={() => save(f.id)}>
                    {f.name}
                  </button>
                ))}
                <button type="button" onClick={() => show('create', dialog.id)}><FolderPlus size={16} />{labels.create}</button>
              </div>
            ) : dialog.action === 'remove' ? (
              <p>{dialog.name} · {t('保留内容并移至未分类。', 'Keep contents in Unfiled.')}</p>
            ) : (
              <Input
                autoFocus
                maxLength={64}
                aria-label={t('文件夹名称', 'Folder name')}
                value={name}
                onChange={event => setName(event.target.value)}
                onPressEnter={event => { if (!event.nativeEvent.isComposing) save() }}
              />
            )}
            {error && <p role="alert">{error}</p>}
          </Modal>
        )}
      </div>
    )
  }

  return { bar, filter, move, currentFolder: current }
}
