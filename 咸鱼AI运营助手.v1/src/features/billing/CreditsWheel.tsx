import { ActionButton } from '../../components/GlassControls'
import {label as uiLabel} from '../../web/siteLocale'
import { useId } from 'react'
import { CircleHelp, Gift, History, Ticket } from 'lucide-react'
import { creditsLabel } from './Presentation'
import { dateLabel, type Snapshot, type Draw } from './wallet'
import { wheelSectors } from './wheelGeometry'
import './credits-wheel.css'

const palette = ['#2372a6', '#196e6b', '#6953a4', '#9c426c', '#295986', '#824160', '#4763a2', '#8b521c', '#984b41']
const ticketTiers = [[9.9, 0], [45, 2], [85, 4], [239, 10], [699, 20]]
const point = (angle: number, radius: number) => {
  const radians = angle * Math.PI / 180
  return [200 + Math.sin(radians) * radius, 200 - Math.cos(radians) * radius]
}

export function CreditsWheel({lottery, history = [], draw, busy, rotation = 0, spinning, onDraw, onStop}: {
  lottery?: Snapshot['lottery']; history?: Draw[]; draw?: Draw | null; busy?: boolean
  rotation?: number; spinning?: boolean; onDraw?: () => void; onStop?: () => void
}) {
  const ringId = useId()
  const prizes = lottery?.prizes ?? []
  const weighted = wheelSectors(prizes.map(prize => prize.weight))
  const sectors = weighted.length ? weighted : wheelSectors(palette.map(() => 1))
  const latest = draw ?? history[0]
  const available = !!lottery?.available && weighted.length > 0 && !!onDraw
  return <section className="zv-wheel" aria-label={uiLabel("Credits 幸运转盘")}>
    <div className="zv-wheel-stage">
      <header><h3>{uiLabel("Credits 幸运转盘")}</h3><p>{lottery?.campaign?.rules.description ?? uiLabel("充值赠券活动筹备中")}</p></header>
      <div className="zv-wheel-assembly">
        <svg viewBox="0 0 400 400" aria-hidden="true" className={spinning ? 'zv-wheel-disc spinning' : 'zv-wheel-disc'}
          style={{transform: `rotate(${rotation}deg)`}} onTransitionEnd={onStop}>
          <defs><linearGradient id={ringId} x1="0" y1="0" x2="1" y2="1" gradientUnits="objectBoundingBox">
            <stop stopColor="#eafaff"/><stop offset=".48" stopColor="#54a4d0"/><stop offset="1" stopColor="#133953"/>
          </linearGradient></defs>
          <circle cx="200" cy="200" r="195" fill={`url(#${ringId})`}/>
          <circle cx="200" cy="200" r="185" fill="#102a42"/>
          {sectors.map(({start, end, midpoint, percent}, index) => {
            const prize = weighted.length ? prizes[index] : undefined
            const label = prize ? (prize.credits ? creditsLabel(prize.credits) : uiLabel("未中奖")) : ''
            const narrow = percent < 8
            const [x, y] = point(midpoint, narrow ? 139 : 118)
            const angle = narrow ? midpoint + (midpoint > 180 ? 90 : -90) : 0
            return <g key={index}>
              {prize && <title>{prize.name} · {percent.toLocaleString('zh-CN',{maximumFractionDigits:4})}%</title>}
              {sectors.length === 1 ? <circle cx="200" cy="200" r="172" fill={palette[0]}/> :
                <path d={`M200 200 L${point(start, 172).join(' ')} A172 172 0 ${end - start > 180 ? 1 : 0} 1 ${point(end, 172).join(' ')} Z`}
                  fill={palette[index % palette.length]} stroke="#e1f1fc" strokeOpacity=".65" strokeWidth=".75"/>}
              {label && <text x={x} y={y} textAnchor="middle" dominantBaseline="central"
                style={{fontSize: narrow ? Math.min(12, Math.max(8, percent * 3.5)) : undefined}}
                transform={narrow ? `rotate(${angle} ${x} ${y})` : undefined}>{label}</text>}
            </g>
          })}
          <circle cx="200" cy="200" r="145" fill="none" stroke="#fff" strokeOpacity=".24"/>
          {Array.from({length:24}, (_, index) => {
            const [cx,cy] = point(index * 15, 190)
            return <circle key={index} cx={cx} cy={cy} r="2.4" fill="#e4f7ff"/>
          })}
        </svg>
        <div className="zv-wheel-pin" aria-hidden="true"/>
        <ActionButton type="button" className="zv-wheel-button" onClick={onDraw}
          disabled={!available || busy || spinning || !lottery?.drawsRemaining}><Gift size={20}/>{uiLabel("抽奖")}</ActionButton>
      </div>
      <p className="zv-wheel-result" role="status">{spinning ? uiLabel("转盘正在停靠…") : latest ?
        `${latest.prizeName} · ${creditsLabel(latest.credits)} Credits` : available ?
          (lottery?.drawsRemaining ? uiLabel("点击转盘开始抽奖") : uiLabel("暂无可用抽奖券")) : uiLabel("活动暂未开放")}</p>
    </div>
    <div className="zv-wheel-details">
      <section><h3><Ticket size={18}/>{uiLabel("我的抽奖券")}</h3>
        <dl>{[
          [uiLabel("可用"), lottery?.drawsRemaining], [uiLabel("已使用"), lottery?.drawsUsed], [uiLabel("已过期"), lottery?.drawsExpired],
        ].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}</dl>
      </section>
      <section><h3><CircleHelp size={18}/>{uiLabel("奖池与概率")}</h3>
        {weighted.length > 0 ? <div className="zv-wheel-table"><table>
          <thead><tr><th>{uiLabel("奖项")}</th><th>Credits</th><th>{uiLabel("概率")}</th><th>{uiLabel("剩余")}</th></tr></thead>
          <tbody>{weighted.map(({percent},index)=>{
            const prize=prizes[index]!
            return <tr key={prize.code}><td><i style={{background:palette[index % palette.length]}}/>{prize.name}</td>
              <td>{creditsLabel(prize.credits)}</td><td>{percent.toLocaleString('zh-CN',{maximumFractionDigits:4})}%</td><td>{prize.remaining ?? '—'}</td></tr>
          })}</tbody>
        </table></div> : <><p>{uiLabel("活动开启后公布奖项与概率。")}</p><div className="zv-wheel-tiers">
          {ticketTiers.slice(1).map(([amount, tickets])=><span key={amount}>¥{amount}<b>{uiLabel('{n} 张').replace('{n}',String(tickets))}</b></span>)}
        </div></>}
      </section>
      <section><h3><History size={18}/>{uiLabel("抽奖记录")}</h3>
        {history.length ? <ol>{history.map(item=><li key={item.id}><span>{item.prizeName}</span><span>{dateLabel(item.createdAt)}</span></li>)}</ol> : <p>{uiLabel("暂无记录")}</p>}
      </section>
    </div>
  </section>
}
