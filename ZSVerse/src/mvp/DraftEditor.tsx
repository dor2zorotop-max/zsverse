import type {ReactNode} from 'react'
import { tx } from './locale'
import { UITextArea, UISelect, UIButton } from './ui'
import type { Draft } from './api'
import { PlatformIcon } from '../components/PlatformIcon'
import { platformLabel } from '../features/platform/api'
import ReferenceSources from './ReferenceSources'
import { draftImagePrompt } from './imagePrompt'
export default function Editor({ draft, onChange, onSave, onRegenerate, onDelete, onSaveTemplate, imageControls, saveLabel = tx("保存草稿"), busy }: { draft: Draft; onChange: (draft: Draft) => void; onSave: () => void; onRegenerate?: () => void; onDelete?: () => void; onSaveTemplate?: () => void; saveLabel?: string; imageControls?:ReactNode; busy: boolean }) {
  const field = (key: 'title' | 'body' | 'tags' | 'sellingPoints' | 'imageSuggestion', label: string, rows: number) => <label>{label}<UITextArea aria-label={label} rows={rows} value={draft[key]} onChange={e => onChange({ ...draft, [key]: e.target.value })} /></label>
  const titles = draft.titleOptions?.length === 2 ? draft.titleOptions : []
  return <article className="mvp-editor"><div className="mvp-editor-heading"><span className="zv-platform-badge"><PlatformIcon platform={draft.platform} size={20} decorative /><span>{platformLabel(draft.platform)}</span></span><small>{draft.topic}</small></div>
    {titles.length === 2 && <label>{tx("备选标题")}<UISelect aria-label={tx("备选标题")} value={titles.includes(draft.title) ? draft.title : ''} onChange={e => onChange({ ...draft, title: e.target.value })}>{!titles.includes(draft.title) && <option value="" disabled>{tx("使用自定义标题")}</option>}{titles.map(title => <option key={title}>{title}</option>)}</UISelect></label>}
    {field('title', tx("标题"), 2)}{field('body', draft.platform === 'xianyu' ? tx("商品 / 服务描述") : tx("正文"), 9)}
    {draft.platform === 'xianyu' && field('sellingPoints', tx("卖点"), 3)}
    {field('tags', draft.platform === 'xianyu' ? tx("关键词") : tx("标签"), 2)}{field('imageSuggestion', tx("配图建议 / AI 生图提示词"), 3)}
    <div className="mvp-actions"><UIButton disabled={busy || !draft.body.trim()} onClick={() => onChange({ ...draft, imageSuggestion: draftImagePrompt(draft) })}>{tx("从正文整理配图提示词")}</UIButton></div><p className="mvp-hint">{tx("本地整理，不调用 API。可在配图建议中继续编辑，随草稿一起保存。")}</p>
    {imageControls}
    {draft.referenceContext && <ReferenceSources context={draft.referenceContext} />}<div className="mvp-actions"><UIButton className="primary" disabled={busy} onClick={onSave}>{saveLabel}</UIButton>{onSaveTemplate && <UIButton disabled={busy} onClick={onSaveTemplate}>{tx("保存为模板")}</UIButton>}{onRegenerate && <UIButton disabled={busy} onClick={onRegenerate}>{tx("重新生成这篇")}</UIButton>}{onDelete && <UIButton className="danger" disabled={busy} onClick={onDelete}>{tx("删除草稿")}</UIButton>}</div>
  </article>
}
