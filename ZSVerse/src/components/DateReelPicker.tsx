import { Button, ActionButton } from './GlassControls'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Popover } from 'antd'
import { Calendar } from 'lucide-react'
import { useSiteLanguage } from '../web/siteLocale'
import './date-reel.css'

const pad2 = (n: number) => String(n).padStart(2, '0')
const daysInMonth = (year: number, month: number) => new Date(year, month, 0).getDate()

function parseIso(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) {
    const now = new Date()
    return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() }
  }
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) }
}

function ReelColumn({
  values,
  selected,
  format,
  onSelect,
  ariaLabel,
}: {
  values: number[]
  selected: number
  format: (v: number) => string
  onSelect: (v: number) => void
  ariaLabel: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const idx = values.indexOf(selected)
    if (idx >= 0) el.scrollTo({ top: idx * 32, behavior: 'smooth' })
  }, [selected, values])

  return (
    <div
      ref={ref}
      className="zv-reel-col"
      role="listbox"
      aria-label={ariaLabel}
      onScroll={e => {
        const top = e.currentTarget.scrollTop
        window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => {
          const idx = Math.max(0, Math.min(values.length - 1, Math.round(top / 32)))
          const next = values[idx]
          if (next !== undefined && next !== selected) onSelect(next)
        }, 90)
      }}
    >
      {values.map(v => (
        <ActionButton
          key={v}
          type="button"
          role="option"
          aria-selected={v === selected}
          className={`zv-reel-item${v === selected ? ' active' : ''}`}
          onClick={() => onSelect(v)}
        >
          {format(v)}
        </ActionButton>
      ))}
    </div>
  )
}

export function DateReelPicker({
  value,
  onChange,
  placeholder,
  ariaLabel,
}: {
  value: string
  onChange: (next: string) => void
  placeholder?: string
  ariaLabel?: string
}) {
  const { copy } = useSiteLanguage()
  const [open, setOpen] = useState(false)
  const parsed = useMemo(() => parseIso(value), [value])
  const [draft, setDraft] = useState(parsed)

  useEffect(() => {
    if (open) setDraft(parseIso(value))
  }, [open, value])

  const years = useMemo(() => {
    const current = new Date().getFullYear()
    return Array.from({ length: 6 }, (_, i) => current - 4 + i)
  }, [])
  const months = useMemo(() => Array.from({ length: 12 }, (_, i) => i + 1), [])
  const days = useMemo(() => Array.from({ length: daysInMonth(draft.y, draft.m) }, (_, i) => i + 1), [draft.y, draft.m])

  const safeDay = Math.min(draft.d, days.length)
  const formatted = `${draft.y}-${pad2(draft.m)}-${pad2(safeDay)}`

  const content = (
    <div className="zv-date-reel-pop">
      <div className="zv-date-reel">
        <ReelColumn
          values={years}
          selected={draft.y}
          format={v => `${v}`}
          onSelect={y => setDraft(prev => ({ ...prev, y }))}
          ariaLabel={copy(['选择年份', 'Select year'])}
        />
        <ReelColumn
          values={months}
          selected={draft.m}
          format={v => `${pad2(v)}月`}
          onSelect={m => setDraft(prev => ({ ...prev, m, d: Math.min(prev.d, daysInMonth(prev.y, m)) }))}
          ariaLabel={copy(['选择月份', 'Select month'])}
        />
        <ReelColumn
          values={days}
          selected={safeDay}
          format={v => `${pad2(v)}日`}
          onSelect={d => setDraft(prev => ({ ...prev, d }))}
          ariaLabel={copy(['选择日期', 'Select day'])}
        />
      </div>
      <div className="zv-date-reel-foot">
        <Button size="small" type="text" onClick={() => { onChange(''); setOpen(false) }}>
          {copy(['清除', 'Clear'])}
        </Button>
        <Button size="small" type="primary" onClick={() => { onChange(formatted); setOpen(false) }}>
          {copy(['确认日期', 'Apply'])}
        </Button>
      </div>
    </div>
  )

  return (
    <Popover trigger="click" open={open} onOpenChange={setOpen} content={content} placement="bottomLeft">
      <ActionButton type="button" className="zv-date-reel-trigger" aria-label={ariaLabel || placeholder}>
        <span className={value ? undefined : 'placeholder'}>{value || placeholder || copy(['选择日期', 'Pick date'])}</span>
        <Calendar size={14} aria-hidden="true" />
      </ActionButton>
    </Popover>
  )
}
