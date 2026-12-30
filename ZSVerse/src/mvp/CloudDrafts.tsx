import { useLibraryFolders } from '../components/LibraryFolders'
import { Button } from '../components/GlassControls'
import {label as uiLabel} from '../web/siteLocale'
import { useState } from 'react'
import { Alert, Space } from 'antd'
import { invoke } from '@tauri-apps/api/core'
import type { Draft } from './api'

type CloudDraft = { id: string; revision: number; value: Draft }

export default function CloudDrafts({ draft, onImported }: { draft: Draft | null; onImported: (draft: Draft) => void }) {
  const folders = useLibraryFolders('cloud-draft')
  const [entries, setEntries] = useState<CloudDraft[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' }>()
  const matching = draft && entries?.find(entry => entry.id === draft.id)

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setMessage(undefined)
    try {
      await action()
    } catch (error) {
      const detail = (error as { detail?: string })?.detail
      setMessage({ text: detail || '云端操作未确认，请刷新列表查看。', type: 'error' })
    } finally {
      setBusy(false)
    }
  }

  return <details className="studio-cloud-drafts">
    <summary>{uiLabel("云端草稿")}</summary>
    <Space wrap>
      <Button loading={busy} onClick={() => void run(async () => setEntries(await invoke<CloudDraft[]>('workspace_list_drafts')))}>{uiLabel("读取云端草稿")}</Button>
      {draft && <Button disabled={busy} onClick={() => void run(async () => {
        const entry = await invoke<CloudDraft>('workspace_upload_draft', { id: draft.id, baseRevision: matching?.revision ?? 0 })
        setEntries(current => [entry, ...(current ?? []).filter(item => item.id !== entry.id)])
        setMessage({ type: 'success', text: `已上传云端版本 ${entry.revision}` })
      })}>{matching ? `用本机已保存稿更新云端版本 ${matching.revision}` : '上传本机已保存稿'}</Button>}
    </Space>
    {message && <Alert type={message.type} title={message.text} showIcon />}
    {entries?.length === 0 && <p>{uiLabel("暂无云端草稿。")}</p>}
    {folders.bar(entries ?? [], entry => entry.value.title)}
    {entries && entries.length > 0 && <ul>{folders.filter(entries).map(entry => <li key={entry.id}>
      <span>{entry.value.title || entry.id} · 版本 {entry.revision}</span>
      <Button disabled={busy} onClick={() => void run(async () => {
        const saved = await invoke<Draft>('workspace_import_draft', { id: entry.id, revision: entry.revision })
        onImported(saved)
        setMessage({ type: 'success', text: '已另存为本机草稿' })
      })}>{uiLabel("另存到本机")}</Button>
      {folders.move(entry.id,entry.value.title)}
    </li>)}</ul>}
  </details>
}
