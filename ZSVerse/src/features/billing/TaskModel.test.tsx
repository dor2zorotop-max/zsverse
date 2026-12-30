import { fireEvent, render, renderHook, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { useTaskModel } from './TaskModel'
import type { TaskAccessEntry, TaskPrice } from './wallet'

const pricing = {
  mode: 'standard_usd', model: 'a', availableModels: ['a', 'b'],
  reasoningEfforts: { a: ['low', 'high', 'unknown'], b: ['medium'] },
}
const rule = { operation: 'text_chat', version: '1', reserve: 10, usagePricing: pricing }
const quote: TaskAccessEntry = {
  quoteId: 'id', operation: 'text_chat', source: 'ledger', enabled: true,
  availableCredits: 20, reserve: 10, blockedReason: null,
}

function Choice({ price }: { price: TaskPrice }) {
  const { params, selector } = useTaskModel(price)
  return <>{selector}<output>{JSON.stringify(params)}</output></>
}

it('rejects a quote for another model or an unrequested effort', () => {
  const { result } = renderHook(() => useTaskModel(rule))
  const { params, checkSelection } = result.current
  expect(checkSelection({ ...quote, breakdown: params }).quoteId).toBe('id')
  expect(() => checkSelection({ ...quote, breakdown: { model: 'b' } })).toThrow('quote_stale')
  expect(() => checkSelection({ ...quote, breakdown: { ...params, reasoningEffort: 'high' } })).toThrow('quote_stale')
})

it.each(['text_chat', 'vision', 'copywriting'])('binds %s effort to the selected model and quote', operation => {
  render(<Choice price={{ ...rule, operation }} />)
  const [model, effort] = screen.getAllByRole('combobox')
  expect(screen.getByRole('status').textContent).toBe('{"model":"a"}')
  expect(screen.getAllByRole('option').map(o => (o as HTMLOptionElement).value)).toEqual(['a', 'b', '', 'low', 'high'])
  fireEvent.change(effort!, { target: { value: 'high' } })
  expect(screen.getByRole('status').textContent).toBe('{"model":"a","reasoningEffort":"high"}')
  fireEvent.change(model!, { target: { value: 'b' } })
  expect(screen.getByRole('status').textContent).toBe('{"model":"b"}')
  expect(effort).toHaveValue('')
  fireEvent.change(effort!, { target: { value: 'medium' } })
  expect(screen.getByRole('status').textContent).toBe('{"model":"b","reasoningEffort":"medium"}')
})

it('omits unsupported settings on legacy catalogs and image operations', () => {
  const { rerender } = render(<Choice price={rule} />)
  fireEvent.change(screen.getAllByRole('combobox')[1]!, { target: { value: 'high' } })
  rerender(<Choice price={{ ...rule, usagePricing: { ...pricing, reasoningEfforts: undefined } }} />)
  expect(screen.getAllByRole('combobox')).toHaveLength(1)
  expect(screen.getByRole('status').textContent).toBe('{"model":"a"}')
  for (const operation of ['image_generation', 'image_edit']) {
    rerender(<Choice price={{ ...rule, operation }} />)
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.getByRole('status').textContent).toBe('{}')
  }
})
