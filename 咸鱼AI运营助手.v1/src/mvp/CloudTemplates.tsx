import { useLibraryFolders } from '../components/LibraryFolders'
import { Button } from '../components/GlassControls'
import { CloudDownload, CloudUpload } from 'lucide-react'
import { Alert, Space } from 'antd'
import { invoke } from '@tauri-apps/api/core'
import { useRef, useState } from 'react'
import type { Template } from './libraryApi'
import { tx } from './locale'

type CloudTemplate = { id: string; revision: number; value: Template }

export default function CloudTemplates({ template, disabled, onImported }: {
  template?: Template
  disabled: boolean
  onImported: (template: Template) => void
}) {
  const folders = useLibraryFolders('cloud-template')
  const [entries, setEntries] = useState<CloudTemplate[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string }>()
  const pending = useRef(false)
  const matching = entries?.find(entry => entry.id === template?.id)

  async function run(action: () => Promise<void>) {
    if (pending.current || disabled) return
    pending.current = true
    setBusy(true)
    setMessage(undefined)
    try {
      await action()
    } catch (error) {
      const detail = (error as { detail?: string })?.detail
      setMessage({ type: 'error', text: detail || tx('云端模板操作未确认，请刷新列表。') })
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return <details className="studio-cloud-drafts">
    <summary>{tx('云端模板')}</summary>
    <Space wrap>
      <Button icon={<CloudDownload size={16} />} disabled={disabled || busy} onClick={() => void run(async () => {
        setEntries(await invoke<CloudTemplate[]>('workspace_list_templates'))
      })}>{tx('读取云端模板')}</Button>
      {template && <Button icon={<CloudUpload size={16} />} disabled={disabled || busy} onClick={() => void run(async () => {
        const entry = await invoke<CloudTemplate>('workspace_upload_template', { id: template.id, baseRevision: matching?.revision ?? 0 })
        setEntries(current => [entry, ...(current ?? []).filter(item => item.id !== entry.id)])
        setMessage({ type: 'success', text: tx('已上传云端模板版本 {{revision}}', { revision: entry.revision }) })
      })}>{matching ? tx('用本机已保存模板更新云端版本 {{revision}}', { revision: matching.revision }) : tx('上传本机已保存模板')}</Button>}
    </Space>
    {message && <Alert type={message.type} title={message.text} showIcon />}
    {entries?.length === 0 && <p>{tx('暂无云端模板。')}</p>}
    {folders.bar(entries ?? [], entry => entry.value.name)}
    {entries && entries.length > 0 && <ul>{folders.filter(entries).map(entry => <li key={entry.id}>
      <span>{tx('{{name}} · 版本 {{revision}}', { name: entry.value.name || entry.id, revision: entry.revision })}</span>
      <Button disabled={disabled || busy} onClick={() => void run(async () => {
        const saved = await invoke<Template>('workspace_import_template', { id: entry.id, revision: entry.revision })
        onImported(saved)
        setMessage({ type: 'success', text: tx('已另存为本机模板') })
      })}>{tx('另存为本机模板')}</Button>
      {folders.move(entry.id,entry.value.name)}
    </li>)}</ul>}
  </details>
}
