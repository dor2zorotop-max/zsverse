import { Button } from '../components/GlassControls'
import {label as uiLabel,readLanguage} from './siteLocale'
import {notify} from '../mvp/toast'
import { Alert, Empty, Spin } from 'antd'
import { RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'

export function useOperation() {
  const running = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  async function run(action: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
    } catch (cause) {
      const message=cause instanceof Error ? cause.message : readLanguage()==='en-US'?'Check the result and try again.':'操作未完成，请刷新后核对。'
      setError(message)
      notify(message,'error')
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  const feedback = <OperationFeedback error={error} notice={notice} />
  return { busy, run, feedback, setNotice:(message:string)=>{setNotice(message);notify(message)} }
}

export function OperationFeedback({error, notice}: {error?: string; notice?: string}) {
  if (error) return <Alert type="error" showIcon title={error} role="alert" />
  if (notice) return <Alert type="success" showIcon title={notice} role="status" />
  return null
}

export function EmptyData({text}: {text: string}) {
  return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={text} />
}

export function Panel({title, actions, children}: {title: string; actions?: ReactNode; children: ReactNode}) {
  return <section className="zv-panel">
    <div className="zv-section-heading"><h2>{title}</h2>{actions}</div>
    {children}
  </section>
}

export function RefreshButton({onClick, busy}: {onClick: () => void; busy?: boolean}) {
  return <Button onClick={onClick} loading={busy} aria-label={uiLabel("刷新")} title={uiLabel("刷新")} icon={<RefreshCw size={15} />}/>
}

export function useData<T>(load: () => Promise<T>) {
  const [value, setValue] = useState<T>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const count = useRef(0)
  const reload = useCallback(async () => {
    const request = ++count.current
    setBusy(true)
    setError('')
    try {
      const next = await load()
      if (request === count.current) setValue(next)
    } catch (cause) {
      if (request === count.current) {
        setError(cause instanceof Error ? cause.message : '加载失败，请刷新。')
      }
    } finally {
      if (request === count.current) setBusy(false)
    }
  }, [load])
  useEffect(() => {
    void reload()
    return () => { count.current += 1 }
  }, [reload])
  return { value, error, busy, reload }
}

export function LoadState({error, busy, children}: {error: string; busy: boolean; children?: ReactNode}) {
  return <><OperationFeedback error={error}/>{busy && !children ? <div className="zv-loading" role="status"><Spin />{uiLabel("正在加载")}</div> : children}</>
}
