import { useLibraryFolders } from '../components/LibraryFolders'
import { Button, ActionButton } from '../components/GlassControls'
import {label as uiLabel} from './siteLocale'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Checkbox, Input, Modal, Select } from 'antd'
import { Copy, FilePlus, Plus, Trash2 } from 'lucide-react'
import Editor from '../mvp/DraftEditor'
import { PlatformBadge, PlatformIcon } from '../components/PlatformIcon'
import { platformLabel } from '../features/platform/api'
import type { Draft } from '../mvp/api'
import type { Template } from '../mvp/libraryApi'
import { assetsApi, WebApiError, workspaceApi, type WorkspaceEntry } from './api'
import { EmptyData, LoadState, Panel, RefreshButton, useData, useOperation } from './shared'

export function newDraft(platform: Draft['platform'] = 'xiaohongshu'): Draft {
  const now = new Date().toISOString()
  return {
    id: crypto.randomUUID(), platform, topic: '', title: '', body: '', tags: '',
    sellingPoints: '', imageSuggestion: '', createdAt: now, updatedAt: now,
  }
}

export function Workspace({tab, platform, initialDraft}: {
  tab: 'draft' | 'template'
  platform?: Draft['platform']
  initialDraft?: Draft
}) {
  const data = useData(workspaceApi.list)
  const assets = useData(assetsApi.list)
  const operation = useOperation()
  const [editing, setEditing] = useState<Draft | null>(initialDraft ?? null)
  const [revision, setRevision] = useState(0)
  const [name, setName] = useState('')
  const [category, setCategory] = useState('')
  const [search, setSearch] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [loadConfirm, setLoadConfirm] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [batchAvailable, setBatchAvailable] = useState(true)
  const pendingBatch = useRef<{key:string; entries:Parameters<typeof workspaceApi.saveBatch>[0]} | null>(null)
  const list = useMemo(() => data.value?.entries.filter(row =>
    row.kind === tab && row.value && (!platform || row.value.platform === platform)) ?? [], [data.value, tab, platform])
  const folders = useLibraryFolders(`cloud-${tab}`)
  const filtered = folders.filter(list).filter(row => {
    const value = row.value as Draft & Partial<Template>
    return [value.title, value.name, value.body].some(v => v?.toLowerCase().includes(search.trim().toLowerCase()))
  })
  const selectedRows = list.filter(row=>selected.includes(row.id))

  useEffect(() => {
    const refresh = () => { void data.reload() }
    window.addEventListener('focus',refresh)
    return () => window.removeEventListener('focus',refresh)
  }, [data.reload])

  async function copySelection() {
    const key = JSON.stringify([tab,selectedRows.map(row=>[row.id,row.revision]).sort()])
    if (pendingBatch.current?.key !== key) {
      pendingBatch.current = {key, entries:selectedRows.map(row=>{
        const id = crypto.randomUUID()
        const value = {...row.value, id}
        const now = new Date().toISOString()
        return {kind:tab,id,baseRevision:0,value:tab==='draft' ? {...value,createdAt:now,updatedAt:now} : value}
      })}
    }
    const {entries} = pendingBatch.current
    try {
      await workspaceApi.saveBatch(entries)
    } catch (error) {
      if (error instanceof WebApiError && [404,405].includes(error.status)) {
        setBatchAvailable(false)
        throw new Error(uiLabel("当前服务版本还未启用批量操作。"))
      }
      throw error
    }
    pendingBatch.current = null
    setSelected([])
    operation.setNotice(`已复制 ${entries.length} 条记录。`)
    await data.reload()
  }

  function choose(entry: WorkspaceEntry<Draft | Template | Record<string, unknown> | null>) {
    setConflict(false)
    if (tab === 'template') {
      const item = entry.value as Template
      setName(item.name)
      setCategory(item.category)
      setEditing({...newDraft(item.platform), ...item, topic: item.name, updatedAt: entry.updatedAt})
    } else {
      setEditing(entry.value as Draft)
    }
    setRevision(entry.revision)
  }

  function newEntry() {
    setConflict(false)
    setEditing(newDraft(platform))
    setRevision(0)
    setName('')
    setCategory('')
  }

  async function save(asCopy = false) {
    if (!editing?.title.trim() || !editing.body.trim() || (tab === 'template' && !name.trim())) {
      throw new Error(uiLabel("请填写标题、正文和必填字段。"))
    }
    const copy = asCopy ? newDraft(editing.platform) : editing
    const draft = {...editing, id: copy.id, createdAt: copy.createdAt, topic: editing.topic || editing.title}
    const saved = await workspaceApi.save(tab, draft.id, asCopy ? 0 : revision, tab === 'draft' ? draft : {
      id: draft.id, name: name.trim(), category: category.trim(), platform: draft.platform,
      title: draft.title, body: draft.body, tags: draft.tags, imageSuggestion: draft.imageSuggestion,
      cloudAssetIds:draft.cloudAssetIds,
    }).catch((error: unknown) => {
      if (!(error instanceof WebApiError) || error.status !== 409) throw error
      setConflict(true)
      return null
    })
    if (!saved) return
    setConflict(false)
    setEditing(draft)
    setRevision(saved.revision)
    operation.setNotice(asCopy ? '已保存为新的云端副本。' : '已保存到云端工作区。')
    await data.reload()
  }

  async function loadCloudVersion() {
    if (!editing) return
    const page = await workspaceApi.list()
    const remote = page.entries.find(row => row.kind === tab && row.id === editing.id && row.value !== null)
    if (!remote) throw new Error(uiLabel("云端版本已删除或无法读取，可以另存当前内容。"))
    choose(remote)
    setLoadConfirm(false)
    await data.reload()
  }

  async function remove() {
    if (!editing || revision === 0) return
    await workspaceApi.save(tab, editing.id, revision, null)
    setConfirm(false)
    setEditing(null)
    setRevision(0)
    operation.setNotice(uiLabel("已删除所选记录。"))
    await data.reload()
  }

  async function saveAs(other: 'draft' | 'template') {
    if (!editing?.title.trim() || !editing.body.trim()) throw new Error(uiLabel("请先填写标题与正文。"))
    const draft = {...editing, ...newDraft(editing.platform), title:editing.title, body:editing.body,
      tags:editing.tags, sellingPoints:editing.sellingPoints, imageSuggestion:editing.imageSuggestion,
      cloudAssetIds:editing.cloudAssetIds, topic:editing.topic || editing.title}
    const value = other === 'draft' ? draft : {
      id: draft.id, name: draft.title, platform: draft.platform, category: '',
      title: draft.title, body: draft.body, tags: draft.tags, imageSuggestion: draft.imageSuggestion,
      cloudAssetIds:draft.cloudAssetIds,
    }
    await workspaceApi.save(other, draft.id, 0, value)
    operation.setNotice(other === 'draft' ? '已在草稿库创建新草稿。' : '已在模板库创建新模板。')
  }

  return <div className="zv-stack">
    {operation.feedback}
    {!!data.value?.incompatibleCount && <Alert type="warning" showIcon title={uiLabel("有些云端记录的格式无法读取。请在原设备核对。")}/>}
    <div className="zv-workspace-columns">
      <Panel title={tab === 'draft' ? uiLabel("草稿") : uiLabel("模板")} actions={<Button icon={<Plus size={16}/>} onClick={newEntry} type="primary">{tab === 'draft' ? uiLabel("新建草稿") : uiLabel("新建模板")}</Button>}>
        <div className="zv-toolbar">
          <Input allowClear aria-label={uiLabel("搜索标题和正文")} placeholder={uiLabel("搜索标题和正文")} value={search} onChange={e=>setSearch(e.target.value)} />
          <RefreshButton busy={data.busy} onClick={()=>void data.reload()}/>
          {batchAvailable && <Button icon={<Copy size={16}/>} disabled={!selectedRows.length || operation.busy}
            onClick={()=>void operation.run(copySelection)}>{uiLabel("批量复制")}{selectedRows.length ? `（${selectedRows.length}）` : ''}</Button>}
        </div>
        {folders.bar(list, row => {
          const item = row.value as Draft & Partial<Template>
          return item.name || item.title
        })}
        <LoadState error={data.error} busy={data.busy}>{data.value && (filtered.length ?
          <ul className="zv-record-list">{filtered.map(row => {
            const item = row.value as Draft & Partial<Template>
            return <li key={row.id} className="zv-workspace-record">
              {batchAvailable && <Checkbox aria-label={`选择${item.name || item.title}`} checked={selected.includes(row.id)}
                disabled={operation.busy || (selected.length>=20 && !selected.includes(row.id))}
                onChange={e=>setSelected(value=>e.target.checked ? [...value,row.id] : value.filter(id=>id!==row.id))}/>}
              <ActionButton type="button" aria-pressed={row.id === editing?.id} onClick={()=>choose(row)}><strong>{item.name || item.title}</strong><span className="zv-platform-badge"><PlatformIcon platform={item.platform} size={16} decorative /><span>{platformLabel(item.platform)} · {new Date(row.updatedAt).toLocaleDateString('zh-CN')}</span></span></ActionButton>
              {folders.move(row.id,item.name || item.title)}
            </li>
          })}</ul> : <EmptyData text={search ? '未找到匹配记录' : uiLabel("暂无记录")}/>)}</LoadState>
      </Panel>
      <Panel title={editing ? (revision ? uiLabel("编辑记录") : uiLabel("新建记录")) : uiLabel("编辑区")} actions={
        revision > 0 && editing ? <Button danger icon={<Trash2 size={16}/>} disabled={operation.busy} onClick={()=>setConfirm(true)}>{uiLabel("删除")}</Button> : null}>
        {!editing ? <EmptyData text={uiLabel("选择一条记录，或新建内容")}/> : <>
          {conflict && <Alert type="warning" showIcon title={uiLabel("此记录已在其他设备修改")}
            description={uiLabel("当前编辑仍保留。可以另存副本，或载入云端版本并替换当前编辑。")}
            action={<div className="zv-toolbar">
              <Button size="small" disabled={operation.busy} onClick={()=>void operation.run(()=>save(true))}>{uiLabel("另存当前编辑")}</Button>
              <Button size="small" disabled={operation.busy} onClick={()=>setLoadConfirm(true)}>{uiLabel("载入云端版本")}</Button>
            </div>} />}
          <div className="zv-fields">
            <label>{uiLabel("关联图片素材")}<Select mode="multiple" maxCount={40} value={editing.cloudAssetIds ?? []}
              loading={assets.busy} disabled={!!assets.error}
              options={assets.value?.entries.map(asset=>({value:asset.id,label:asset.name})) ?? []}
              onChange={cloudAssetIds=>setEditing({...editing,cloudAssetIds})}/></label>
            {!platform && <label>{uiLabel("发布平台")}<Select value={editing.platform} options={[{value:'xiaohongshu',label:<PlatformBadge platform="xiaohongshu" size={16} label={uiLabel("小红书")} />},{value:'xianyu',label:<PlatformBadge platform="xianyu" size={16} label={uiLabel("闲鱼")} />},{value:'douyin',label:<PlatformBadge platform="douyin" size={16} label={uiLabel("抖音")} />}]} onChange={p=>setEditing({...editing,platform:p})}/></label>}
            {tab === 'template' && <>
              <label>{uiLabel("模板名称")}<Input maxLength={100} value={name} onChange={e=>setName(e.target.value)}/></label>
              <label>{uiLabel("分类")}<Input maxLength={100} value={category} onChange={e=>setCategory(e.target.value)}/></label>
            </>}
          </div>
          <Editor draft={editing} busy={operation.busy} onChange={setEditing} onSave={()=>void operation.run(()=>save())} saveLabel={tab === 'draft' ? '保存草稿' : '保存模板'} />
          <Button icon={<FilePlus size={16}/>} disabled={operation.busy} onClick={()=>void operation.run(()=>saveAs(tab === 'draft' ? 'template' : 'draft'))}>
            {tab === 'draft' ? '另存为模板' : '复制为草稿'}
          </Button>
        </>}
      </Panel>
    </div>
    <Modal centered open={confirm} title={uiLabel("确认删除记录？")} okText="删除" cancelText="取消" okButtonProps={{danger:true}} confirmLoading={operation.busy} onCancel={()=>setConfirm(false)} onOk={()=>void operation.run(remove)}>
      <p>{uiLabel("删除后，此记录将从云端列表移除。已另存到设备的副本仍可打开。")}</p>
    </Modal>
    <Modal centered open={loadConfirm} title={uiLabel("载入云端版本？")} okText="载入云端版本" cancelText="取消"
      confirmLoading={operation.busy} onCancel={()=>setLoadConfirm(false)} onOk={()=>void operation.run(loadCloudVersion)}>
      <p>{uiLabel("当前未保存的编辑将被替换。")}</p>
    </Modal>
  </div>
}
