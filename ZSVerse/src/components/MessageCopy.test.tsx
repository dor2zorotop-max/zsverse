import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MessageCopy } from './MessageCopy'

const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
afterEach(() => {
  if (original) Object.defineProperty(navigator, 'clipboard', original)
  else Reflect.deleteProperty(navigator, 'clipboard')
})

function mockClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
}

it('copies only the selected turn verbatim without submitting the form', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  mockClipboard(writeText)
  const submit = vi.fn()
  const prompt = ' 帮帮帮，测试 ABC123\n第二行 '
  const reply = 'QA120 收到'
  render(<form onSubmit={submit}>
    <MessageCopy text={prompt} fromUser />
    <MessageCopy text={reply} />
    <MessageCopy text=" " />
  </form>)
  expect(screen.getAllByRole('button')).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: /复制我的消息|Copy my message/ }))
  fireEvent.click(screen.getByRole('button', { name: /复制回复|Copy reply/ }))
  await waitFor(() => expect(screen.getAllByText(/已复制|Copied/)).toHaveLength(2))
  expect(writeText.mock.calls).toEqual([[prompt], [reply]])
  expect(submit).not.toHaveBeenCalled()
})

it('reports clipboard denial without claiming success', async () => {
  mockClipboard(vi.fn().mockRejectedValue(new Error('denied')))
  render(<MessageCopy text="QA120" />)
  fireEvent.click(screen.getByRole('button'))
  expect(await screen.findByText(/复制失败|Copy failed/)).toBeInTheDocument()
})
