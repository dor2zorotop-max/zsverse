import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { ArrowDown, ArrowRight } from 'lucide-react'
import { BrandMark } from '../components/BrandMark'

const scenes = [
  { id:'assistant', label:'智枢 AI 助手', title:'把想法聊成作品', detail:'在同一个对话里写文案、看图片，或描述你想要的画面。', image:'/product/assistant.webp' },
  { id:'research', label:'市场研究', title:'找到值得做的选题', detail:'整理闲鱼与小红书的帖子和互动数据，挑出值得继续看的方向。', image:'/product/research.webp' },
  { id:'copywriting', label:'内容创作', title:'把选题写成可发布的内容', detail:'生成适合平台的文案，编辑成稿，再整理发布素材。', image:'/product/copywriting.webp' },
] as const

const dwell = 6500
const reduceMotion = '(prefers-reduced-motion: reduce)'

function HeroParticles({running}: {running: boolean}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(()=>{
    const canvas = ref.current
    if (!canvas || !running) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const points = Array.from({length:180},(_,i)=>({
      phase:i * 2.39996,
      radius:.18 + Math.sqrt((i*73%181)/180)*.8,
      size:i%13===0 ? 2.2 : .7 + (i%5)*.17,
    }))
    let width = 1, height = 1, frame = 0, previous = 0
    const start = performance.now()
    const resize = new ResizeObserver(()=>{
      const scale = Math.min(1.5, window.devicePixelRatio)
      width = canvas.clientWidth
      height = canvas.clientHeight
      canvas.width = Math.round(width*scale)
      canvas.height = Math.round(height*scale)
      ctx.setTransform(scale,0,0,scale,0,0)
    })
    resize.observe(canvas)
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw)
      if (now-previous<33) return
      previous = now
      ctx.clearRect(0,0,width,height)
      const t = (now-start)/1000
      const spread = 1 + Math.exp(-t*3)*.38
      const rx = width*.48, ry = height*.46
      for (const p of points) {
        const angle = p.phase + t*(.08 + .06*(1-p.radius))
        const dx = Math.cos(angle)*rx*p.radius*spread
        const dy = Math.sin(angle)*ry*p.radius*spread
        const x = width*.5 + dx + dy*.25
        const y = height*.47 + dy*.72 - dx*.14
        ctx.fillStyle = p.size>2 ? '#d5f7ff' : '#7acbff'
        ctx.globalAlpha = (.22 + .23*(1+Math.cos(angle+t*.7)))*(1-Math.exp(-t*5))
        ctx.fillRect(x,y,p.size*(p.size>2?2.9:1),p.size)
      }
    }
    frame = requestAnimationFrame(draw)
    return ()=>{cancelAnimationFrame(frame);resize.disconnect()}
  },[running])
  return <canvas ref={ref} className="zv-hero-particles" aria-hidden="true"/>
}

export function SiteShowcase({openLogin}: {openLogin: () => void}) {
  const [index,setIndex] = useState(0)
  const [controlsFocused,setControlsFocused] = useState(false)
  const [reduced,setReduced] = useState(()=>matchMedia(reduceMotion).matches)
  const [visible,setVisible] = useState(true)
  const [documentVisible,setDocumentVisible] = useState(()=>!document.hidden)
  const ref = useRef<HTMLElement>(null)
  const scene = scenes[index]!
  const running = !reduced && visible && documentVisible

  useEffect(()=>{
    const media=matchMedia(reduceMotion)
    const preference=()=>setReduced(media.matches)
    const visibility=()=>setDocumentVisible(!document.hidden)
    const observer=new IntersectionObserver(([entry])=>setVisible(!!entry?.isIntersecting),{threshold:.14})
    if(ref.current)observer.observe(ref.current)
    media.addEventListener('change',preference)
    document.addEventListener('visibilitychange',visibility)
    return ()=>{observer.disconnect();media.removeEventListener('change',preference);document.removeEventListener('visibilitychange',visibility)}
  },[])

  useEffect(()=>{
    if(!running || controlsFocused)return
    const timer=window.setTimeout(()=>setIndex(current=>(current+1)%scenes.length),dwell)
    return ()=>window.clearTimeout(timer)
  },[controlsFocused,index,running])

  return <section ref={ref} className="zv-showcase" data-scene={scene.id} data-running={running} style={{'--showcase-dwell':`${dwell}ms`} as CSSProperties}>
    <HeroParticles running={running}/>
    <div className="zv-site-content zv-showcase-content">
      <div className="zv-showcase-brand"><BrandMark size={34}/><h1>智枢万象 <span>ZSVerse</span></h1></div>
      <div className="zv-showcase-story" key={scene.id}>
        <h2><span>{scene.title}</span></h2>
        <p>{scene.detail}</p>
      </div>
      <figure className="zv-showcase-window" id="zv-showcase-product" aria-label={scene.label}>
        <div className="zv-showcase-window-bar"><span></span><span></span><span></span></div>
        <img key={scene.id} src={scene.image} alt={`${scene.label}的 ZSVerse 实际界面`} width={931} height={540} fetchPriority={index===0?'high':'auto'}/>
      </figure>
      <div className="zv-showcase-controls" aria-label="产品展示" onFocus={()=>setControlsFocused(true)}
        onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget)) setControlsFocused(false)}}>
        {scenes.map((value,i)=><button key={value.id} type="button" aria-pressed={i===index} aria-controls="zv-showcase-product" onClick={()=>setIndex(i)}>{value.label}</button>)}
      </div>
      <div className="zv-site-actions">
        <button type="button" onClick={openLogin} className="zv-site-primary">打开工作台 <ArrowRight size={18}/></button>
        <a href="/download/" className="zv-site-secondary">Windows 下载</a>
      </div>
      <a className="zv-showcase-more" href="#product" aria-label="向下了解工作台" title="了解工作台"><ArrowDown size={18}/></a>
    </div>
  </section>
}
