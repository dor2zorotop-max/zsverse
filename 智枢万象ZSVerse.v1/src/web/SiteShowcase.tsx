import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { ArrowDown, ArrowRight, Download, Code2 } from 'lucide-react'
import { BrandMark } from '../components/BrandMark'
import { useSiteLanguage } from './siteLocale'
import { repository } from './publicRelease'
import { WelcomeOffer } from './WelcomeOffer'

const scenes = [
  { id:'assistant', label:['智枢 AI 助手','AI assistant'], title:['把想法聊成作品','Bring your ideas to life'], detail:['在同一个对话里写文案、看图片，或描述你想要的画面。','Write copy, work with images, and explore ideas in one conversation.'], image:'/product/assistant-v1.0.1.webp' },
  { id:'research', label:['市场研究','Market research'], title:['找到值得做的选题','Find ideas worth pursuing'], detail:['整理闲鱼与小红书的帖子和互动数据。','Review posts and engagement from Xianyu and Xiaohongshu.'], image:'/product/research-v1.0.1.webp' },
  { id:'copywriting', label:['内容创作','Copywriting'], title:['把选题写成可发布的内容','Take an idea from draft to publish'], detail:['生成适合平台的文案，编辑成稿，再整理发布素材。','Draft platform-specific copy and prepare it for publication.'], image:'/product/copywriting-v1.0.1.webp' },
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
      const motion = t * .28
      ctx.save()
      ctx.lineCap = 'round'
      for (let strand = 0; strand < 45; strand++) {
        const spread = (strand - 22) / 22
        ctx.beginPath()
        for (let step = 0; step <= 64; step++) {
          const progress = step / 64
          const x = (progress * 1.28 - .14) * width
          const envelope = Math.sin(progress * Math.PI)
          const opening = Math.pow(envelope, 3)
          const wave = Math.sin(progress * 9 + motion + spread * (1.3 + opening))
          const fold = Math.sin(progress * 14 - motion * .7 + spread * 2.4)
          const y = height * (.63 - .40 * progress + (.19 * wave + .10 * fold + spread * .13) * envelope)
          if (step === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        }
        ctx.strokeStyle = strand % 7 ? (strand < 23 ? '#7cb3ff' : '#83eee5') : '#cbeaff'
        ctx.globalAlpha = (.06 + .20 * (1 - Math.abs(spread))) * Math.min(1, t * 1.9)
        ctx.lineWidth = strand % 7 ? .75 : 1.55
        ctx.stroke()
      }
      ctx.restore()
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
  const {copy} = useSiteLanguage()
  const [index,setIndex] = useState(0)
  const [controlsFocused,setControlsFocused] = useState(false)
  const [reduced,setReduced] = useState(()=>matchMedia(reduceMotion).matches)
  const [visible,setVisible] = useState(true)
  const [documentVisible,setDocumentVisible] = useState(()=>!document.hidden)
  const ref = useRef<HTMLDivElement>(null)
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

  return <section className="zv-showcase" data-scene={scene.id} data-running={running && !controlsFocused} style={{'--showcase-dwell':`${dwell}ms`} as CSSProperties}>
    <div className="zv-launch-hero" ref={ref}>
    <HeroParticles running={running}/>
    <div className="zv-launch-hero-inner">
      <div className="zv-showcase-brand"><BrandMark size={39}/><h1>{copy(['智枢万象','ZSVerse'])}{copy([' ZSVerse',''])}</h1></div>
      <div className="zv-showcase-story" key={scene.id}>
        <h2><span>{copy(scene.title)}</span></h2>
        <p>{copy(scene.detail)}</p>
      </div>
      <button className="zv-launch-primary zv-hero-start" onClick={openLogin}>{copy(['开始体验','Get started'])}<ArrowRight size={17}/></button>
      <WelcomeOffer/>
      <a className="zv-showcase-more" href="#product" aria-label={copy(['浏览产品','Explore the product'])}><ArrowDown size={18}/></a>
    </div>
    </div>
    <div className="zv-launch-preview" id="product">
      <div className="zv-showcase-controls" aria-label={copy(['产品展示','Product preview'])} onFocus={()=>setControlsFocused(true)}
        onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget)) setControlsFocused(false)}}>
        {scenes.map((value,i)=><button key={value.id} type="button" aria-pressed={i===index} aria-controls="zv-showcase-product" onClick={()=>setIndex(i)}>{copy(value.label)}</button>)}
      </div>
      <figure className="zv-showcase-window" id="zv-showcase-product" aria-label={copy(scene.label)}>
        <div className="zv-showcase-window-bar"><span></span><span></span><span></span></div>
        <img key={scene.id} src={scene.image} alt={copy(scene.label)} width={1180} height={750} fetchPriority={index===0?'high':'auto'}/>
      </figure>
      <div className="zv-launch-downloads">
        <a className="zv-launch-primary" href="/download/"><Download size={17}/>{copy(['下载 Windows 版','Download for Windows'])}</a>
        <a className="zv-launch-secondary" href={repository}><Code2 size={17}/>{copy(['在 GitHub 查看','View on GitHub'])}</a>
      </div>
    </div>
  </section>
}
