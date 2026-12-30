import { useEffect, useRef, useState } from 'react'

// A send gesture belongs to one draft. Never carry it over to a different quote.
export function useQuotedSend(signature: string, pending: boolean, ready: boolean, submit: () => void) {
  const [waiting, setWaiting] = useState<string>()
  const queued = waiting === signature
  const send = useRef(submit)
  send.current = submit

  useEffect(() => {
    if (!waiting) return
    if (!queued || (!pending && !ready)) {
      setWaiting(undefined)
      return
    }
    if (pending) return
    const timer = window.setTimeout(() => {
      setWaiting(undefined)
      send.current()
    }, 500)
    return () => window.clearTimeout(timer)
  }, [waiting, queued, pending, ready])

  useEffect(() => {
    if (!waiting) return
    const cancel = () => setWaiting(undefined)
    const timeout = window.setTimeout(cancel, 15000)
    document.addEventListener('visibilitychange', cancel)
    return () => {
      window.clearTimeout(timeout)
      document.removeEventListener('visibilitychange', cancel)
    }
  }, [waiting])

  function requestSend() {
    if (queued) return
    if (ready) submit()
    else if (pending) setWaiting(signature)
  }

  const notice = null
  return { requestSend, notice, disabled: queued || (!ready && !pending) }
}
