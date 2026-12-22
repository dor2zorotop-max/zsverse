import { imageAspects } from './imageWorkflow'
import { tx } from './locale'
import { UISelect, UIInput, UIButton } from './ui'
import { useState } from 'react'
import { libraryApi, libraryError, type ImageCapability, type ImageConfig } from './libraryApi'
import { notify } from './toast'

export default function ImageSettings({ capability, disabled, onSaved }: { capability: ImageCapability; disabled: boolean; onSaved: (value: ImageCapability) => void }) {
  const [form, setForm] = useState<ImageConfig>(capability.config ?? { endpoint: '', model: '', protocol: 'images', hostModel: '' })
  const [saving, setSaving] = useState(false)
  async function save() {
    if (saving || disabled) return
    setSaving(true)
    try { const updated = await libraryApi.saveImageConfig(capability.channelId, form); onSaved(updated); notify(tx("图片配置已保存，未调用付费接口")) }
    catch (e) { notify(libraryError(e), 'error') }
    finally { setSaving(false) }
  }
  return <details open={!capability.available} className="mvp-settings"><summary>{tx("当前通道的图片配置")}</summary>
    <p>{tx("复用「")}{capability.channelName}{tx("」已保存的密钥。文字模型和图片模型分别配置。")}</p>
    {capability.suggested && <p className="mvp-hint">{tx("以下 Dasein 参数来自项目历史成功记录，尚未验证当前服务状态。图片地址与文字地址不同，请核对后保存；不会自动切换路线。")}</p>}
    <label>{tx("图片模型")}<UIInput aria-label={tx("图片模型")} disabled={disabled || saving} value={form.model} onChange={e => setForm({ ...form, model: e.target.value.trim() })}/></label>
    <details><summary>{tx("高级选项")}</summary><label>{tx("图片协议")}<UISelect aria-label={tx("图片协议")} disabled={disabled || saving} value={form.protocol} onChange={e => setForm({ ...form, protocol: e.target.value as ImageConfig['protocol'], preferences:{count:1,aspect:form.preferences?.aspect??"1:1"} })}><option value="images">{tx("Images API（data 内含 b64_json / url）")}</option><option value="responses_image_tool">{tx("Responses 图片工具（image_generation_call）")}</option></UISelect></label>
    <label>{tx("图片接口完整地址")}<UIInput aria-label={tx("图片接口完整地址")} disabled={disabled || saving} value={form.endpoint} placeholder={tx("请填写服务商图片接口的 HTTPS 地址")} onChange={e => setForm({ ...form, endpoint: e.target.value.trim() })}/></label>

    {form.protocol === 'responses_image_tool' && <label>{tx("工具调用主模型")}<UIInput aria-label={tx("工具调用主模型")} disabled={disabled || saving} value={form.hostModel} placeholder={tx("服务商支持调用图片工具的主模型")} onChange={e => setForm({ ...form, hostModel: e.target.value.trim() })}/></label>}
    </details><div className="mvp-options"><label>{tx("默认图片生成数量")}<UISelect aria-label={tx("默认图片生成数量")} value={form.preferences?.count??1} onChange={e=>setForm({...form,preferences:{aspect:form.preferences?.aspect??"1:1",count:Number(e.target.value)}})}>{(form.protocol==="responses_image_tool"?[1]:[1,2,3,4,5,6]).map(n=><option key={n} value={n}>{n}</option>)}</UISelect></label><label>{tx("默认图片横竖比")}<UISelect aria-label={tx("默认图片横竖比")} value={form.preferences?.aspect??"1:1"} onChange={e=>setForm({...form,preferences:{count:form.preferences?.count??1,aspect:e.target.value}})}>{imageAspects.map(r=><option key={r}>{r}</option>)}</UISelect></label></div>
    <p className="mvp-hint">{tx("仅支持上方明确列出的两类图片协议；不会用文本接口冒充生图。保存配置不产生 API 费用。")}</p>
    <UIButton disabled={disabled || saving || !form.endpoint || !form.model || (form.protocol === 'responses_image_tool' && !form.hostModel)} onClick={() => void save()}>{saving ? tx("正在保存…") : tx("保存图片配置")}</UIButton>
  </details>
}
