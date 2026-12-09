import { useToast } from './toast'

export default function Toast() {
  const notice = useToast()
  if (!notice) return null
  return <div key={notice.id} className={`mvp-global-toast ${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'} style={{ animationDuration: `180ms, 250ms`, animationDelay: `0ms, ${notice.duration - 250}ms` }}>
    <span>{notice.message}</span>
  </div>
}
