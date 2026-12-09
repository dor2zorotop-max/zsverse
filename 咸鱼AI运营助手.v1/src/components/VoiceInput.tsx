import { useEffect, useRef, useState } from 'react'
import { Button, message } from 'antd'
import { Mic, Square } from 'lucide-react'

type Recognition = {
  lang: string
  onresult: ((event: {results: ArrayLike<ArrayLike<{transcript: string}>>}) => void) | null
  onerror: ((event: {error: string}) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition
  webkitSpeechRecognition?: new () => Recognition
}

export function VoiceInput({disabled, onText, windowsFallback}: {
  disabled?: boolean
  onText: (value: string) => void
  windowsFallback?: () => void
}) {
  const active = useRef<Recognition | null>(null)
  const [listening,setListening] = useState(false)
  useEffect(()=>()=> {
    if (!active.current) return
    active.current.onend = active.current.onerror = active.current.onresult = null
    active.current.abort()
  },[])
  const speech = window as SpeechWindow
  const Recognizer = speech.SpeechRecognition ?? speech.webkitSpeechRecognition
  if (!Recognizer && !windowsFallback) return null
  const label = listening ? '结束语音输入' : '语音输入'
  return <Button type="text" disabled={disabled && !listening} aria-label={label} title={label}
    icon={listening ? <Square size={16}/> : <Mic size={16}/>} onClick={()=>{
      if (active.current) { active.current.stop(); return }
      if (!Recognizer) { windowsFallback?.(); return }
      const recognition = new Recognizer()
      active.current = recognition
      recognition.lang = document.documentElement.lang || 'zh-CN'
      recognition.onresult = event => {
        const transcript = event.results[0]?.[0]?.transcript.trim()
        if (transcript) onText(transcript)
      }
      recognition.onerror = event => {
        if (event.error === 'not-allowed') void message.warning('请允许麦克风访问后再试。')
        else if (event.error !== 'aborted') {
          if (windowsFallback) windowsFallback()
          else void message.info(event.error==='no-speech' ? '未听清，请再说一次。' : '语音识别暂不可用。')
        }
      }
      recognition.onend = () => { active.current = null; setListening(false) }
      try { recognition.start(); setListening(true) }
      catch { active.current = null; void message.info('语音输入暂不可用。') }
    }}/>
}
