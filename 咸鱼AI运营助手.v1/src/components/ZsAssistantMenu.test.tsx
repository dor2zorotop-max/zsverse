import { useState } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { ZsAssistantMenu } from './ZsAssistantMenu'
import { AiGenerationState } from './AiGenerationState'

function Workbench() {
  const [open, setOpen] = useState(false)
  return <>
    <span id="zs-assistant-menu" />
    <ZsAssistantMenu open={open} onOpen={setOpen}>
      <button>Example conversation</button>
    </ZsAssistantMenu>
  </>
}

it('puts the fixed title and a single collapsible history in the header', () => {
  render(<Workbench />)
  const title = screen.getByRole('button', {name: /智枢 AI 助手|ZSVerse assistant/})
  expect(document.getElementById('zs-assistant-menu')).toContainElement(title)
  expect(screen.queryByText('Example conversation')).toBeNull()
  fireEvent.click(title)
  const chat = screen.getByRole('button', {name: 'Example conversation'})
  chat.focus()
  fireEvent.keyDown(chat, {key:'Escape'})
  expect(title).toHaveFocus()
  expect(title).toHaveAttribute('aria-expanded','false')
})

it('restores elapsed progress, prioritizes measured progress and starts new jobs separately', () => {
  const startedAt = Date.now() - 90000
  const view = render(<AiGenerationState image startedAt={startedAt} />)
  expect(screen.getByRole('status')).toHaveTextContent(/84%/)
  view.rerender(<AiGenerationState image startedAt={startedAt} progress={53} />)
  expect(screen.getByRole('status')).toHaveTextContent('53%')
  view.rerender(<AiGenerationState image startedAt={Date.now()} />)
  expect(screen.getByRole('status')).toHaveTextContent('1%')
})

it('shows live percentage for text and images and stays below completion (#8)', () => {
  vi.useFakeTimers()
  try {
    const view = render(<AiGenerationState />)
    expect(screen.getByRole('status')).toHaveTextContent(/\d+%/)
    act(() => vi.advanceTimersByTime(600000))
    expect(screen.getByRole('status')).toHaveTextContent('97%')
    view.rerender(<AiGenerationState image />)
    act(() => vi.advanceTimersByTime(600000))
    expect(screen.getByRole('status')).toHaveTextContent('97%')
  } finally {
    vi.useRealTimers()
  }
})
