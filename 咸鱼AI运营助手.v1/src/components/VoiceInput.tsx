import { useSiteLanguage } from '../web/siteLocale'
import { Button } from './GlassControls'
import { useEffect, useRef, useState } from 'react'
import { message } from 'antd'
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
  const { copy, language } = useSiteLanguage()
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
  const label = listening ? copy(['结束语音输入', 'Stop dictation']) : copy(['语音输入', 'Voice input'])
  return <Button type="text" disabled={disabled && !listening} aria-label={label} title={label}
    icon={listening ? <Square size={16}/> : <Mic size={16}/>} onClick={()=>{
      if (active.current) { active.current.stop(); return }
      if (!Recognizer) { windowsFallback?.(); return }
      const recognition = new Recognizer()
      active.current = recognition
      recognition.lang = language
      recognition.onresult = event => {
        const transcript = event.results[0]?.[0]?.transcript.trim()
        if (transcript) onText(transcript)
      }
      recognition.onerror = event => {
        if (event.error === 'not-allowed') void message.warning(copy(['请允许麦克风访问后再试。', 'Allow microphone access and try again.']))
        else if (event.error !== 'aborted') {
          if (windowsFallback) windowsFallback()
          else void message.info(event.error==='no-speech' ? copy(['未听清，请再说一次。', 'No speech detected. Try again.']) : copy(['语音识别暂不可用。', 'Speech recognition is unavailable.']))
        }
      }
      recognition.onend = () => { active.current = null; setListening(false) }
      try { recognition.start(); setListening(true) }
      catch { active.current = null; void message.info(copy(['语音输入暂不可用。', 'Voice input is unavailable.'])) }
    }}/>
}
