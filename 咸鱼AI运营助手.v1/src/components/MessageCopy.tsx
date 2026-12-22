import { useEffect, useRef, useState } from 'react'
import { Check, Copy, TriangleAlert } from 'lucide-react'
import { useSiteLanguage } from '../web/siteLocale'
import './message-copy.css'

export function MessageCopy({ text, fromUser = false }: { text: string; fromUser?: boolean }) {
  const { copy } = useSiteLanguage()
  const [status, setStatus] = useState<'idle' | 'copied' | 'error'>('idle')
  const reset = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(reset.current), [])

  if (!text.trim()) return null
  const label = fromUser ? copy(['复制我的消息', 'Copy my message']) : copy(['复制回复', 'Copy reply'])
  const feedback = status === 'copied' ? copy(['已复制', 'Copied']) : copy(['复制失败，请手动选择文字复制', 'Copy failed. Select the text and copy it manually.'])
  const Icon = status === 'copied' ? Check : status === 'error' ? TriangleAlert : Copy

  async function copyText() {
    try {
      await navigator.clipboard.writeText(text)
      setStatus('copied')
    } catch {
      setStatus('error')
    }
    window.clearTimeout(reset.current)
    reset.current = window.setTimeout(() => setStatus('idle'), 2000)
  }

  return (
    <button type="button" className="zs-message-copy" aria-label={label}
      title={status === 'idle' ? label : feedback} onClick={copyText}>
      <Icon size={14} aria-hidden="true" />
      <span role="status">{status !== 'idle' && feedback}</span>
    </button>
  )
}
