import { act, render, screen } from '@testing-library/react'
import { useContext } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { ToastProvider } from './ToastProvider'
import { ToastContext } from './ToastContext'
afterEach(()=>vi.useRealTimers())
it('retains all toast states and auto expiry without rendering close controls',()=>{
  vi.useFakeTimers()
  let publish: NonNullable<React.ContextType<typeof ToastContext>>['notify']
  function Sender(){publish=useContext(ToastContext)!.notify;return null}
  render(<ToastProvider><Sender/></ToastProvider>)
  act(()=>{publish('成功','success');publish('失败','error');publish('提醒','info')})
  expect(screen.getAllByRole('status')).toHaveLength(3)
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
  expect(screen.queryByText('×')).not.toBeInTheDocument()
  act(()=>vi.advanceTimersByTime(4200));expect(screen.queryByRole('status')).not.toBeInTheDocument()
})
