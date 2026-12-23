import { useState } from 'react'
import { useSiteLanguage } from '../../web/siteLocale'
import type { TaskAccessEntry, TaskPrice } from './wallet'

const effortNames = {
  none: ['关闭', 'Off'],
  minimal: ['最低', 'Minimal'],
  low: ['低', 'Low'],
  medium: ['中', 'Medium'],
  high: ['高', 'High'],
  xhigh: ['极高', 'Extra high'],
} as const

function knownEffort(value: string): value is keyof typeof effortNames {
  return Object.hasOwn(effortNames, value)
}

export function useTaskModel(rule?: TaskPrice) {
  const { copy } = useSiteLanguage()
  const [selected, setSelected] = useState('')
  const [effort, setEffort] = useState('')
  const pricing = rule?.usagePricing
  const options = pricing?.availableModels ?? []
  const enabled = rule && ['text_chat', 'vision', 'copywriting'].includes(rule.operation)
  const preferred = options.includes(selected) ? selected : pricing?.model
  const model = enabled && preferred && options.includes(preferred) ? preferred : undefined
  const offered = model && pricing?.reasoningEfforts?.[model]
  const efforts = Array.isArray(offered) ? offered.filter(knownEffort) : []
  const reasoningEffort = efforts.find(value => value === effort)
  const params = { ...(model && { model }), ...(reasoningEffort && { reasoningEffort }) }

  function checkSelection(quote: TaskAccessEntry) {
    if (quote.quoteId && model && (quote.breakdown?.model !== model ||
        (quote.breakdown?.reasoningEffort ?? undefined) !== reasoningEffort)) {
      throw new Error('quote_stale')
    }
    return quote
  }

  const selector = model && (
    <div className="zs-model-options">
      <label className="zs-model-choice">
        {copy(['模型', 'Model'])}
        <select value={model} onChange={event => {
          setSelected(event.target.value)
          setEffort('')
        }} disabled={options.length === 1}>
          {options.map(name => <option value={name} key={name}>{name}</option>)}
        </select>
      </label>
      {efforts.length > 0 && <label className="zs-model-choice">
        {copy(['推理强度', 'Reasoning effort'])}
        <select value={reasoningEffort ?? ''} onChange={event => setEffort(event.target.value)}>
          <option value="">{copy(['默认', 'Default'])}</option>
          {efforts.map(value => <option key={value} value={value}>{copy(effortNames[value])}</option>)}
        </select>
      </label>}
    </div>
  )
  // The image endpoint chooses the model. Keep its name visible without sending text-only quote fields.
  const imageModel = rule?.operation === 'image_generation' || rule?.operation === 'image_edit'
    ? pricing?.model : undefined
  const composerModel = {
    models: model ? options : imageModel ? [imageModel] : [],
    selectedModel: model ?? imageModel ?? '',
    onModelChange(name: string) {
      if (!options.includes(name)) return
      setSelected(name)
      setEffort('')
    },
    efforts: [
      { id: '', label: copy(['默认', 'Default']) },
      ...efforts.map(id => ({ id, label: copy(effortNames[id]) })),
    ],
    value: reasoningEffort ?? '',
    onValueChange: setEffort,
  }
  return { params, selector, checkSelection, composerModel }
}
