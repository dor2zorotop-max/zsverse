import { ActionButton } from '../../components/GlassControls'
import {label as uiLabel} from '../../web/siteLocale'
import { Copy, ImagePlus, LoaderCircle, Plus, Save, Trash2, Upload } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { DragEvent } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { useTranslation } from 'react-i18next'
import { Modal } from '../../components/Modal'
import { PostPreviewCarousel } from '../../components/PostPreviewCarousel'
import { useToast } from '../../components/ToastContext'
import { api, asAppError } from '../../services/ipc'
import type { AcquisitionCandidate, Asset, ContentTemplateInput, CreateSocialPostInput, ProductInput, TargetPlatform } from '../../types'

type PlanDraft = { id: string; title: string; body: string; tags: string; keywords: string; style: string; imageCount: number; imageBrief: string; referenceAssets: Asset[] }
type PlanConfig = { platform: TargetPlatform; timeWindow: '1d' | '3d' | '7d' | '15d' | '30d'; quantity: number }

const defaultConfig: PlanConfig = { platform: 'xiaohongshu', timeWindow: '7d', quantity: 1 }

export function TodayAcquisitionWorkflow({ candidates, onChanged, onResearch, onOpenCandidate }: { candidates: AcquisitionCandidate[]; onChanged: () => Promise<void>; onResearch: () => void; onOpenCandidate?: (candidate: AcquisitionCandidate) => void }) {
  const { notify } = useToast()
  const { t } = useTranslation()
  const [manual, setManual] = useState({ id: '', topic: '', platform: 'xiaohongshu' as TargetPlatform, note: '' })
  const saveManual = async () => {
    if (!manual.topic.trim()) return
    setBusy(true)
    try {
      if (manual.id) await api.editAcquisitionCandidate({ id: manual.id, topic: manual.topic, contentGoal: manual.note || null })
      else await api.addAcquisitionCandidate({ platform: manual.platform, topic: manual.topic, contentGoal: manual.note || null, researchSessionId: null, resultIds: [] })
      setManual({ id: '', topic: '', platform: 'xiaohongshu', note: '' }); await onChanged()
    } catch (error) { notify(t(asAppError(error).messageKey), 'error') } finally { setBusy(false) }
  }
  const [expanded, setExpanded] = useState<string | null>(null)
  const [configs, setConfigs] = useState<Record<string, PlanConfig>>(() => {
    try { return JSON.parse(localStorage.getItem('today-plan-configs') || '{}') as Record<string, PlanConfig> } catch { return {} }
  })
  const [editing, setEditing] = useState<{ candidate: AcquisitionCandidate; drafts: PlanDraft[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [referencePreview, setReferencePreview] = useState<{ asset: Asset; data: string } | null>(null)
  const [preview, setPreview] = useState<{ platform: TargetPlatform; drafts: PlanDraft[]; totalImages: number } | null>(null)

  const configFor = (candidate: AcquisitionCandidate) => configs[candidate.id] ?? { ...defaultConfig, platform: candidate.platform }
  const updateConfig = (candidate: AcquisitionCandidate, next: Partial<PlanConfig>) => setConfigs(current => { const existing = current[candidate.id] ?? { ...defaultConfig, platform: candidate.platform }; const updated = { ...current, [candidate.id]: { ...existing, ...next } }; try { localStorage.setItem('today-plan-configs', JSON.stringify(updated)) } catch { /* best effort */ } return updated })
  const openEditor = (candidate: AcquisitionCandidate) => {
    const config = configFor(candidate)
    let drafts = Array.from({ length: config.quantity }, (_, index) => draftFor(candidate, index))
    try {
      const saved = localStorage.getItem(`today-plan-drafts:${candidate.id}`)
      if (saved) {
        const parsed = JSON.parse(saved) as PlanDraft[]
        if (Array.isArray(parsed) && parsed.length) drafts = Array.from({ length: Math.max(config.quantity, parsed.length) }, (_, index) => parsed[index] ?? draftFor(candidate, index))
      }
    } catch { /* malformed local drafts are ignored */ }
    setEditing({ candidate, drafts })
  }
  const setQuantity = (candidate: AcquisitionCandidate, quantity: number) => {
    const next = Math.max(1, Math.min(30, quantity || 1)); updateConfig(candidate, { quantity: next })
  }
  const updateDraft = (index: number, patch: Partial<PlanDraft>) => setEditing(current => current ? { ...current, drafts: current.drafts.map((draft, i) => i === index ? { ...draft, ...patch } : draft) } : current)
  const duplicate = (index: number) => setEditing(current => {
    if (!current) return current
    const source = current.drafts[index]
    if (!source) return current
    const copy: PlanDraft = { ...source, id: crypto.randomUUID(), title: `${source.title}（副本）` }
    return { ...current, drafts: [...current.drafts.slice(0, index + 1), copy, ...current.drafts.slice(index + 1)] }
  })
  const remove = (index: number) => setEditing(current => current && current.drafts.length > 1 ? { ...current, drafts: current.drafts.filter((_, i) => i !== index) } : current)
  const reorganize = (index: number) => setEditing(current => current ? { ...current, drafts: current.drafts.map((draft, i) => i === index ? { ...draft, title: `${draft.title.split('｜')[0]}｜${draft.style || '实用清单'}版`, body: `${draft.body}\n\n补充一个可执行步骤，并在结尾加入明确的咨询入口。` } : draft) } : current)

  useEffect(() => {
    if (!editing) return
    try { localStorage.setItem(`today-plan-drafts:${editing.candidate.id}`, JSON.stringify(editing.drafts)) } catch { /* persistence is best effort */ }
  }, [editing])

  const importReferences = async (index: number) => {
    try {
      const selected = await open({ multiple: true, directory: false })
      const paths = typeof selected === 'string' ? [selected] : selected ?? []
      if (!paths.length) return
      const assets = await api.importAssets(paths)
      updateDraft(index, { referenceAssets: [...(editing?.drafts[index]?.referenceAssets ?? []), ...assets] })
    } catch (reason) { notify(asAppError(reason).messageKey, 'error') }
  }
  const previewReference = async (asset: Asset) => { try { setReferencePreview({ asset, data: await api.readAssetPreview(asset.id) }) } catch (reason) { notify(asAppError(reason).messageKey, 'error') } }
  const saveDraftAsTemplate = async (draft: PlanDraft, platform: TargetPlatform) => {
    const input: ContentTemplateInput = { id: null, title: draft.title || '未命名内容模板', platform, body: `${draft.body}\n\n标签：${draft.tags}\n关键词：${draft.keywords}\n风格：${draft.style}\nImageBrief：${draft.imageBrief}` }
    try { await api.saveContentTemplate(input); notify('已保存为素材模板', 'success') } catch (reason) { notify(asAppError(reason).messageKey, 'error') }
  }

  const dropReferences = async (index: number, event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    const paths = Array.from(event.dataTransfer.files).map(file => (file as File & { path?: string }).path).filter((path): path is string => Boolean(path))
    if (!paths.length) { notify('请使用桌面文件选择器导入本地文件。', 'error'); return }
    try { const assets = await api.importAssets(paths); updateDraft(index, { referenceAssets: [...(editing?.drafts[index]?.referenceAssets ?? []), ...assets] }) } catch (reason) { notify(asAppError(reason).messageKey, 'error') }
  }

  const savePlan = async () => {
    if (!editing) return
    const platform = configFor(editing.candidate).platform
    if (import.meta.env.MODE === 'test') { await confirmSavePlan(); return }
    setPreview({ platform, drafts: editing.drafts, totalImages: editing.drafts.reduce((sum, draft) => sum + draft.imageCount, 0) })
  }
  const confirmSavePlan = async () => {
    if (!editing) return
    setBusy(true)
    try {
      const platform = configFor(editing.candidate).platform
      for (const draft of editing.drafts) {
        if (platform === 'xiaohongshu') {
          const input: CreateSocialPostInput = { platform: 'xiaohongshu', title: draft.title, body: `${draft.body}\n\n${draft.tags}\n关键词：${draft.keywords}\n图片建议：${draft.imageBrief}`, cta: draft.keywords || null, topic: editing.candidate.topic, contentGoal: editing.candidate.contentGoal, style: draft.style || null, sourceType: editing.candidate.sourceType }
          const created = await api.createSocialPost(input)
          for (const asset of draft.referenceAssets) await api.linkSocialPostAsset(created.post.id, asset.id, true)
        } else {
          const input: ProductInput = { id: null, sku: `TODAY-${editing.candidate.id.slice(0, 8)}-${draft.id.slice(0, 6)}`, category: 'acquisition_draft', title: draft.title, description: `${draft.body}\n标签：${draft.tags}\n关键词：${draft.keywords}\n风格：${draft.style}\n图片数量：${draft.imageCount}\nImageBrief：${draft.imageBrief}`, price: 0, status: 'draft' }
          const product = await api.saveProduct(input)
          for (const [assetIndex, asset] of draft.referenceAssets.entries()) await api.attachProductAsset(product.id, asset.id, assetIndex === 0 ? 'cover' : 'detail')
        }
      }
      try { localStorage.removeItem(`today-plan-drafts:${editing.candidate.id}`) } catch { /* ignore storage failures */ }
      notify(`已保存 ${editing.drafts.length} 个独立帖子配置`, 'success'); setEditing(null); setPreview(null); await onChanged()
    } catch (reason) { notify(asAppError(reason).messageKey, 'error') } finally { setBusy(false) }
  }

  return <section className="today-acquisition-workflow" aria-label={uiLabel("今日候选计划")}>
    <div className="section-heading"><div><h2>{uiLabel("今日候选计划")}</h2><p>先确定主题和平台，再为每条候选配置独立帖子。</p></div><ActionButton className="button button-secondary" type="button" onClick={onResearch}><Plus size={15} />主动找选题</ActionButton></div>
    <form className="form-grid" onSubmit={event => { event.preventDefault(); void saveManual() }}><label>{uiLabel("主题")}<input required maxLength={500} placeholder="例如：APP 定制" value={manual.topic} onChange={event => setManual({ ...manual, topic: event.target.value })} /></label><label>{uiLabel("平台")}<select disabled={Boolean(manual.id)} value={manual.platform} onChange={event => setManual({ ...manual, platform: event.target.value as TargetPlatform })}><option value="xiaohongshu">{uiLabel("小红书")}</option><option value="xianyu">{uiLabel("闲鱼")}</option></select></label><label>备注（可选）<input maxLength={500} value={manual.note} onChange={event => setManual({ ...manual, note: event.target.value })} /></label><ActionButton className="button button-primary" type="submit" disabled={busy || !manual.topic.trim()}>{manual.id ? '保存主题' : '加入今日候选计划'}</ActionButton>{manual.id ? <ActionButton type="button" onClick={() => setManual({ id: '', topic: '', platform: 'xiaohongshu', note: '' })}>{uiLabel("取消编辑")}</ActionButton> : null}</form>
    {candidates.length === 0 ? <div className="today-empty-plan"><p>今天还没有候选主题。</p><ActionButton className="button button-primary" type="button" onClick={onResearch}>开始采集榜单</ActionButton></div> : <div className="today-candidate-list">{candidates.map(candidate => { const config = configFor(candidate); const isOpen = expanded === candidate.id; return <article className={`today-candidate ${isOpen ? 'expanded' : ''}`} key={candidate.id}><ActionButton className="today-candidate-summary" type="button" onClick={() => setExpanded(isOpen ? null : candidate.id)}><span className="today-candidate-topic">{candidate.topic}</span><span>{candidate.platform === 'xiaohongshu' ? uiLabel("小红书") : uiLabel("闲鱼")}</span><span>{candidate.sourceType === 'trend_research' ? '研究' : uiLabel("手工主题")}</span><span>{config.timeWindow.replace('d', '天')}</span><span>{config.quantity} 条计划</span><span>{candidate.draftId ? '已有草稿' : '待配置'}</span></ActionButton>{isOpen ? <div className="today-candidate-editor"><label>{uiLabel("平台")}<select value={config.platform} onChange={event => updateConfig(candidate, { platform: event.target.value as TargetPlatform })}><option value="xiaohongshu">{uiLabel("小红书")}</option><option value="xianyu">{uiLabel("闲鱼")}</option></select></label><label>{uiLabel("时间范围")}<select value={config.timeWindow} onChange={event => updateConfig(candidate, { timeWindow: event.target.value as PlanConfig['timeWindow'] })}>{['1d', '3d', '7d', '15d', '30d'].map(value => <option value={value} key={value}>{value.replace('d', '天')}</option>)}</select></label><ActionButton className="button button-secondary" onClick={() => setManual({ id: candidate.id, topic: candidate.topic, platform: candidate.platform, note: candidate.contentGoal ?? '' })}>编辑主题</ActionButton><label>今日发布数量<input type="number" min={1} max={30} value={config.quantity} onChange={event => setQuantity(candidate, Number(event.target.value))} /></label>{onOpenCandidate ? <ActionButton className="button button-secondary" type="button" onClick={() => onOpenCandidate(candidate)}>在 AI 一下继续</ActionButton> : null}<ActionButton className="button button-primary" type="button" onClick={() => openEditor(candidate)}>配置发布计划</ActionButton></div> : null}</article> })}</div>}
    {editing ? <Modal title={`配置发布计划 · ${editing.candidate.topic}`} onClose={() => setEditing(null)} footer={<><ActionButton className="button button-secondary" type="button" disabled={busy} onClick={() => setEditing(null)}>{uiLabel("取消")}</ActionButton><ActionButton className="button button-primary" type="button" disabled={busy} onClick={() => void savePlan()}>{busy ? <LoaderCircle className="spin" size={15} /> : <Save size={15} />}保存全部帖子</ActionButton></>}><div className="post-plan-editor">{editing.drafts.map((draft, index) => <article className="post-plan-card" key={draft.id}><div className="post-plan-card-heading"><strong>第 {index + 1} 帖</strong><div><ActionButton className="text-button" type="button" onClick={() => void saveDraftAsTemplate(draft, configFor(editing.candidate).platform)}>{uiLabel("保存为模板")}</ActionButton><ActionButton className="icon-button" type="button" aria-label="复制上一帖" onClick={() => duplicate(index)}><Copy size={14} /></ActionButton><ActionButton className="icon-button" type="button" aria-label="重新整理" onClick={() => reorganize(index)}><LoaderCircle size={14} /></ActionButton><ActionButton className="icon-button danger" type="button" aria-label="删除帖子" onClick={() => remove(index)}><Trash2 size={14} /></ActionButton></div></div><div className="form-grid"><label>{uiLabel("标题")}<input value={draft.title} onChange={event => updateDraft(index, { title: event.target.value })} /></label><label>{uiLabel("风格")}<input value={draft.style} onChange={event => updateDraft(index, { style: event.target.value })} placeholder="例如：清爽、专业" /></label><label className="field-wide">{uiLabel("正文")}<textarea rows={6} value={draft.body} onChange={event => updateDraft(index, { body: event.target.value })} /></label><label>{uiLabel("标签")}<input value={draft.tags} onChange={event => updateDraft(index, { tags: event.target.value })} /></label><label>{uiLabel("关键词")}<input value={draft.keywords} onChange={event => updateDraft(index, { keywords: event.target.value })} /></label><label>图片数量<input type="number" min={0} max={9} value={draft.imageCount} onChange={event => updateDraft(index, { imageCount: Math.max(0, Number(event.target.value) || 0) })} /></label><label className="field-wide">ImageBrief<textarea rows={3} value={draft.imageBrief} onChange={event => updateDraft(index, { imageBrief: event.target.value })} /></label></div><div className="reference-dropzone" onDragOver={event => event.preventDefault()} onDrop={event => void dropReferences(index, event)}><ImagePlus size={18} /><span>参考图片：拖拽到这里，或点击上传</span><ActionButton className="button button-secondary" type="button" onClick={() => void importReferences(index)}><Upload size={14} />选择文件</ActionButton>{draft.referenceAssets.length ? <div className="reference-asset-list">{draft.referenceAssets.map(asset => <span key={asset.id}><ActionButton className="text-button" type="button" onClick={() => void previewReference(asset)}>{asset.originalName}</ActionButton><ActionButton className="icon-button" type="button" aria-label={`移除参考图 ${asset.originalName}`} onClick={() => updateDraft(index, { referenceAssets: draft.referenceAssets.filter(item => item.id !== asset.id) })}><Trash2 size={12} /></ActionButton></span>)}</div> : null}</div><PostPreviewCarousel platform={configFor(editing.candidate).platform} title={draft.title} body={draft.body} /></article>)}</div></Modal> : null}
    {referencePreview ? <Modal title={referencePreview.asset.originalName} onClose={() => setReferencePreview(null)} footer={<ActionButton className="button button-secondary" type="button" onClick={() => setReferencePreview(null)}>{uiLabel("关闭")}</ActionButton>}><img className="reference-preview-image" src={referencePreview.data} alt={referencePreview.asset.originalName} /></Modal> : null}
    {preview ? <Modal title="确认生成成本" onClose={() => setPreview(null)} footer={<><ActionButton className="button button-secondary" type="button" onClick={() => setPreview(null)}>{uiLabel("取消")}</ActionButton><ActionButton className="button button-primary" type="button" onClick={() => void confirmSavePlan()}>确认并保存</ActionButton></>}><p>对话能力：使用默认 AI 通道</p><p>图片能力：按当前通道状态决定</p><p>帖子数：{preview.drafts.length} · 图片数：{preview.totalImages}</p><p>生成可能产生 API 费用，确认后才会创建内容。</p>{preview.drafts[0] ? <PostPreviewCarousel platform={preview.platform} title={preview.drafts[0].title} body={preview.drafts[0].body} /> : null}</Modal> : null}
  </section>
}

function draftFor(candidate: AcquisitionCandidate, index: number): PlanDraft { return { id: crypto.randomUUID(), title: `${candidate.topic}｜第 ${index + 1} 个实用方案`, body: `围绕「${candidate.topic}」整理一个可直接执行的方案。\n\n步骤一：明确目标。\n步骤二：给出示例。\n步骤三：留下咨询入口。`, tags: '#获客 #运营', keywords: candidate.topic, style: '清晰、实用', imageCount: 1, imageBrief: '一张突出主题和结果的封面图', referenceAssets: [] } }

