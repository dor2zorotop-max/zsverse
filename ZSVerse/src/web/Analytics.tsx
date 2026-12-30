import { Button } from '../components/GlassControls'
import {label as uiLabel} from './siteLocale'
import { useMemo, useState } from 'react'
import { Input, InputNumber, Select } from 'antd'
import { Download, Save } from 'lucide-react'
import { platformLabel, platformRequest, type Platform, type PublishRecord } from '../features/platform/api'
import { downloadFile, workspaceApi } from './api'
import { EmptyData, LoadState, Panel, RefreshButton, useData, useOperation } from './shared'

const metricFields = [
  ['views','浏览'],['likes','点赞'],['favorites','收藏'],['comments','评论'],
  ['inquiries','咨询'],['orders','订单'],
] as const
type MetricKey = typeof metricFields[number][0]
type Snapshot = {
  schema: 'zhishuverse-metric-v1'
  platform: Platform
  publishId: string
  title: string
  day: string
  metrics: Partial<Record<MetricKey, number>>
}
type Row = Snapshot & {id: string; updatedAt: string}
const dayInChina = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date())
const published = () => platformRequest<{entries:PublishRecord[]}>({action:'publish_list',offset:0})

function csvText(column: string | number | null | undefined) {
  const value = String(column ?? '')
  // A title may begin with a spreadsheet formula sigil.
  const safe = /^[=+\-@\s]/.test(value) ? "'" + value : value
  return '"' + safe.replace(/"/g,'""') + '"'
}

export default function Analytics() {
  const data = useData(workspaceApi.list)
  const releases = useData(published)
  const operation = useOperation()
  const [platform,setPlatform] = useState<Platform | ''>('')
  const [from,setFrom] = useState('')
  const [to,setTo] = useState('')
  const [publishId,setPublishId] = useState('')
  const [day,setDay] = useState(dayInChina)
  const [metrics,setMetrics] = useState<Snapshot['metrics']>({})
  const [chartField,setChartField] = useState<MetricKey>('views')
  const [chartTarget,setChartTarget] = useState('')
  const creationPolicy = releases.value?.entries.filter(row=>row.state==='published') ?? []
  const rows = useMemo(()=>data.value?.entries.flatMap(row=>{
    const value = row.value as Partial<Snapshot> | null
    if (row.kind !== 'analytics' || value?.schema !== 'zhishuverse-metric-v1' ||
        typeof value.publishId !== 'string' || typeof value.title !== 'string' ||
        (value.platform !== 'xianyu' && value.platform !== 'xiaohongshu') ||
        typeof value.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.day) ||
        !value.metrics || typeof value.metrics !== 'object' || Array.isArray(value.metrics) ||
        !Object.values(value.metrics).every(v=>Number.isSafeInteger(v)&&v>=0)) return []
    return [{...value,id:row.id,updatedAt:row.updatedAt} as Row]
  }).sort((a,b)=>b.day.localeCompare(a.day)||b.updatedAt.localeCompare(a.updatedAt)) ?? [],[data.value])
  const filtered = rows.filter(row=>(!platform||row.platform===platform)&&(!from||row.day>=from)&&(!to||row.day<=to))
  const latest = filtered.filter((row,index)=>filtered.findIndex(other=>other.publishId===row.publishId)===index)
  const points = filtered.filter(row=>row.publishId===chartTarget&&row.metrics[chartField]!==undefined).slice(0,20).reverse()
  const maximum = Math.max(1,...points.map(row=>row.metrics[chartField] ?? 0))
  const chartTargets = [...new Map(filtered.map(row=>[row.publishId,row])).values()]
  const comparison = useMemo(()=>{
    const grouped = new Map<string, { first: Row; last: Row }>()
    for (const row of [...filtered].reverse()) {
      if (row.metrics[chartField] === undefined) continue
      const existing = grouped.get(row.publishId)
      if (existing) existing.last = row
      else grouped.set(row.publishId,{first:row,last:row})
    }
    return [...grouped.values()].filter(({first,last})=>first.day!==last.day).map(({first,last})=>({
      id:last.publishId, platform:last.platform, title:last.title, from:first.day, to:last.day,
      first:first.metrics[chartField]!, last:last.metrics[chartField]!,
    })).sort((a,b)=>(b.last-b.first)-(a.last-a.first))
  },[filtered,chartField])
  const metricLabel = metricFields.find(([key])=>key===chartField)?.[1]

  async function save() {
    const source = creationPolicy.find(row=>row.id===publishId)
    if (!source || !day || day>dayInChina() || !Object.keys(metrics).length) throw new Error('请选择已确认发布的记录、日期，并填写至少一项指标。')
    if (!Object.values(metrics).every(v=>Number.isSafeInteger(v)&&v>=0)) throw new Error('指标须为非负整数。')
    const value: Snapshot = {schema:'zhishuverse-metric-v1',platform:source.document.platform,title:source.document.title,publishId,day,metrics}
    await workspaceApi.save('analytics',crypto.randomUUID(),0,value)
    operation.setNotice('指标快照已记录。')
    setMetrics({})
    setChartTarget(publishId)
    await data.reload()
  }

  function exportCsv() {
    const header = ['发布时间记录','平台','标题','采样日',...metricFields.map(([,label])=>label)]
    const values = filtered.map(row=>[row.publishId,platformLabel(row.platform),row.title,row.day,...metricFields.map(([key])=>row.metrics[key])])
    const csv = [header,...values].map(row=>row.map(csvText).join(',')).join('\r\n')
    downloadFile(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}),'zhishuverse-performance.csv')
  }

  return <div className="zv-stack">
    {operation.feedback}
    <Panel title="记录发布指标" actions={<RefreshButton busy={releases.busy} onClick={()=>void releases.reload()}/>}>
      <LoadState busy={releases.busy} error={releases.error}>
        {releases.value && (creationPolicy.length ? <form className="zv-stack" onSubmit={event=>{event.preventDefault();void operation.run(save)}}>
          <div className="zv-fields">
            <label>{uiLabel("已发布内容")}<Select value={publishId||undefined} options={creationPolicy.map(row=>({value:row.id,label:`${platformLabel(row.document.platform)} · ${row.document.title}`}))} onChange={setPublishId}/></label>
            <label>{uiLabel("采样日")}<Input type="date" required value={day} max={dayInChina()} onChange={e=>setDay(e.target.value)}/></label>
          </div>
          <div className="zv-fields">{metricFields.map(([key,label])=><label key={key}>{label}<InputNumber value={metrics[key]??null} min={0} max={Number.MAX_SAFE_INTEGER} precision={0} onChange={value=>setMetrics(previous=>{
            const next={...previous}
            if(value===null)delete next[key]
            else next[key]=value
            return next
          })}/></label>)}</div>
          <div><Button type="primary" htmlType="submit" icon={<Save size={16}/>} loading={operation.busy} disabled={!publishId||!Object.keys(metrics).length}>{uiLabel("保存指标快照")}</Button></div>
        </form> : <EmptyData text="最近 20 条发布记录中暂无已确认发布内容"/>)}
      </LoadState>
    </Panel>
    <Panel title="发布表现" actions={<Button icon={<Download size={16}/>} disabled={!filtered.length} onClick={exportCsv}>{uiLabel("导出 CSV")}</Button>}>
      <div className="zv-fields">
        <label>{uiLabel("平台")}<Select value={platform} options={[{value:'',label:'全部平台'},{value:'xiaohongshu',label:'小红书'},{value:'xianyu',label:'闲鱼'}]} onChange={setPlatform}/></label>
        <label>{uiLabel("开始日期")}<Input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label>
        <label>{uiLabel("结束日期")}<Input type="date" min={from} value={to} onChange={e=>setTo(e.target.value)}/></label>
      </div>
      <LoadState error={data.error} busy={data.busy}>
        {data.value && (!filtered.length ? <EmptyData text="暂无匹配的指标快照"/> : <>
          <div className="zv-metrics">{metricFields.map(([key,label])=>{
            const values=latest.flatMap(row=>row.metrics[key]===undefined?[]:[row.metrics[key]])
            return <div className="zv-metric" key={key}><span>{label}（各帖最近快照）</span><strong>{values.length?values.reduce((sum,value)=>sum+value,0).toLocaleString('zh-CN'):'—'}</strong></div>
          })}</div>
          <div className="zv-fields">
            <label>{uiLabel("趋势内容")}<Select value={chartTarget||undefined} options={chartTargets.map(row=>({value:row.publishId,label:row.title}))} onChange={setChartTarget}/></label>
            <label>{uiLabel("趋势指标")}<Select value={chartField} options={metricFields.map(([value,label])=>({value,label}))} onChange={setChartField}/></label>
          </div>
          {points.length>0 && <ul className="zv-chart" aria-label="所选内容最近二十个有值快照">
            {points.map(row=><li key={row.id}><span>{row.day}</span><meter min={0} max={maximum} value={row.metrics[chartField]??0}/><strong>{row.metrics[chartField]}</strong></li>)}
          </ul>}
          <div className="platform-table"><table className="zv-table">
            <caption>{metricLabel} · 筛选区间首末快照对照</caption>
            <thead><tr><th>{uiLabel("平台 / 内容")}</th><th>{uiLabel("首次采样")}</th><th>{uiLabel("末次采样")}</th><th>{uiLabel("净变化")}</th></tr></thead>
            <tbody>{comparison.length ? comparison.map(row=>{
              const change = row.last-row.first
              return <tr key={row.id}><td>{platformLabel(row.platform)}<small>{row.title}</small></td>
                <td>{row.first.toLocaleString('zh-CN')}<small>{row.from}</small></td>
                <td>{row.last.toLocaleString('zh-CN')}<small>{row.to}</small></td>
                <td>{change>0 ? '+' : ''}{change.toLocaleString('zh-CN')}</td></tr>
            }) : <tr><td colSpan={4}>{uiLabel("当前筛选范围内没有两日以上的可比较数据")}</td></tr>}</tbody>
          </table></div>
          <div className="platform-table"><table className="zv-table">
            <thead><tr><th>{uiLabel("采样日")}</th><th>{uiLabel("平台 / 内容")}</th>{metricFields.map(([key,label])=><th key={key}>{label}</th>)}</tr></thead>
            <tbody>{filtered.map(row=><tr key={row.id}><td>{row.day}</td><td>{platformLabel(row.platform)}<small>{row.title}</small></td>{metricFields.map(([key])=><td key={key}>{row.metrics[key]??'—'}</td>)}</tr>)}</tbody>
          </table></div>
        </>)}
      </LoadState>
    </Panel>
  </div>
}
