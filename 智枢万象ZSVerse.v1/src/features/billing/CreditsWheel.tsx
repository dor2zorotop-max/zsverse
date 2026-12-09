import { useId } from 'react'
import { CircleHelp, Gift, History, Ticket } from 'lucide-react'
import { creditsLabel } from './Presentation'
import { dateLabel, type Snapshot, type Draw } from './wallet'
import './credits-wheel.css'

const palette = ['#2372a6', '#227c79', '#6d5ba6', '#8a5e94', '#246685', '#5368ad']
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
  const weight = prizes.reduce((sum, prize) => sum + prize.weight, 0)
  const sectors = prizes.length ? prizes.map(prize => prize.credits ? creditsLabel(prize.credits) : '未中奖') : palette.map(() => '')
  const latest = draw ?? history[0]
  const available = !!lottery?.available && weight > 0 && !!onDraw
  return <section className="zv-wheel" aria-label="Credits 幸运转盘">
    <div className="zv-wheel-stage">
      <header><h3>Credits 幸运转盘</h3><p>{lottery?.campaign?.rules.description ?? '充值赠券活动筹备中'}</p></header>
      <div className="zv-wheel-assembly">
        <svg viewBox="0 0 400 400" aria-hidden="true" className={spinning ? 'zv-wheel-disc spinning' : 'zv-wheel-disc'}
          style={{transform: `rotate(${rotation}deg)`}} onTransitionEnd={onStop}>
          <defs><linearGradient id={ringId} x1="0" y1="0" x2="1" y2="1" gradientUnits="objectBoundingBox">
            <stop stopColor="#eafaff"/><stop offset=".48" stopColor="#54a4d0"/><stop offset="1" stopColor="#133953"/>
          </linearGradient></defs>
          <circle cx="200" cy="200" r="195" fill={`url(#${ringId})`}/>
          <circle cx="200" cy="200" r="185" fill="#102a42"/>
          {sectors.map((label, index) => {
            const step = 360 / sectors.length
            const [x, y] = point((index + .5) * step, 119)
            return <g key={index}>
              {sectors.length === 1 ? <circle cx="200" cy="200" r="172" fill={palette[0]}/> :
                <path d={`M200 200 L${point(index * step, 172).join(' ')} A172 172 0 ${step > 180 ? 1 : 0} 1 ${point((index + 1) * step, 172).join(' ')} Z`}
                  fill={palette[index % palette.length]} stroke="#e1f1fc" strokeOpacity=".65" strokeWidth="1.5"/>}
              {label && <text x={x} y={sectors.length === 1 ? 84 : y} textAnchor="middle" dominantBaseline="central">{label}</text>}
            </g>
          })}
          <circle cx="200" cy="200" r="145" fill="none" stroke="#fff" strokeOpacity=".24"/>
          {Array.from({length:24}, (_, index) => {
            const [cx,cy] = point(index * 15, 190)
            return <circle key={index} cx={cx} cy={cy} r="2.4" fill="#e4f7ff"/>
          })}
        </svg>
        <div className="zv-wheel-pin" aria-hidden="true"/>
        <button type="button" className="zv-wheel-button" onClick={onDraw}
          disabled={!available || busy || spinning || !lottery?.drawsRemaining}><Gift size={20}/>抽奖</button>
      </div>
      <p className="zv-wheel-result" role="status">{spinning ? '转盘正在停靠…' : latest ?
        `${latest.prizeName} · ${creditsLabel(latest.credits)} Credits` : available ?
          (lottery?.drawsRemaining ? '点击转盘开始抽奖' : '暂无可用抽奖券') : '活动暂未开放'}</p>
    </div>
    <div className="zv-wheel-details">
      <section><h3><Ticket size={18}/>我的抽奖券</h3>
        <dl>{[
          ['可用', lottery?.drawsRemaining], ['已使用', lottery?.drawsUsed], ['已过期', lottery?.drawsExpired],
        ].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}</dl>
      </section>
      <section><h3><CircleHelp size={18}/>奖池与概率</h3>
        {prizes.length && weight > 0 ? <div className="zv-wheel-table"><table>
          <thead><tr><th>奖项</th><th>Credits</th><th>概率</th><th>剩余</th></tr></thead>
          <tbody>{prizes.map((prize,index)=><tr key={prize.code}><td><i style={{background:palette[index % palette.length]}}/>{prize.name}</td>
            <td>{creditsLabel(prize.credits)}</td><td>{(prize.weight / weight * 100).toLocaleString('zh-CN',{maximumFractionDigits:4})}%</td><td>{prize.remaining ?? '—'}</td></tr>)}</tbody>
        </table></div> : <><p>活动开启后公布奖项与概率。</p><div className="zv-wheel-tiers">
          {ticketTiers.slice(1).map(([amount, tickets])=><span key={amount}>¥{amount}<b>{tickets} 张</b></span>)}
        </div></>}
      </section>
      <section><h3><History size={18}/>抽奖记录</h3>
        {history.length ? <ol>{history.map(item=><li key={item.id}><span>{item.prizeName}</span><span>{dateLabel(item.createdAt)}</span></li>)}</ol> : <p>暂无记录</p>}
      </section>
    </div>
  </section>
}
