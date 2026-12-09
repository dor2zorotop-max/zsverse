import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { DailyPlan } from '../../types'
import { DailyPlanList } from './DailyPlanList'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const plan: DailyPlan = {
  id: 'plan', date: '2026-08-12', targetCount: 2, status: 'draft', notes: '', createdAt: '', updatedAt: '',
  items: [
    { id: 'ready', dailyPlanId: 'plan', serviceType: 'store_poster', titleSeed: 'Poster', searchIntent: 'poster', targetCustomer: 'store', differentiationAngle: 'clear', requiresReferenceImages: false, productionReadiness: 'ready', generationStatus: 'planned', publishStatus: 'not_queued', sourceStrategy: 'rotation_pool', sortOrder: 0, locked: false, productId: null, lastErrorCode: null, lastErrorMessage: null, similarityWarning: false, similarityWarningMessage: null, createdAt: '', updatedAt: '' },
    { id: 'portrait', dailyPlanId: 'plan', serviceType: 'ai_portrait', titleSeed: 'Portrait', searchIntent: 'portrait', targetCustomer: 'person', differentiationAngle: 'natural', requiresReferenceImages: true, productionReadiness: 'needs_reference', generationStatus: 'planned', publishStatus: 'not_queued', sourceStrategy: 'rotation_pool', sortOrder: 1, locked: true, productId: null, lastErrorCode: null, lastErrorMessage: null, similarityWarning: false, similarityWarningMessage: null, createdAt: '', updatedAt: '' },
  ],
}

describe('DailyPlanList', () => {
  it('exposes candidate details and editing controls', () => {
    const lock = vi.fn()
    const replace = vi.fn()
    render(<DailyPlanList plan={plan} selected={new Set(['ready'])} busy={null} onToggleSelected={vi.fn()} onSelectAll={vi.fn()} onLock={lock} onEdit={vi.fn()} onDelete={vi.fn()} onReplace={replace} onMove={vi.fn()} onViewProduct={vi.fn()} onAddReference={vi.fn()} />)
    expect(screen.getByText('Poster')).toBeInTheDocument()
    expect(screen.getByText('poster')).toBeInTheDocument()
    const lockButtons = screen.getAllByTitle('m4.lock')
    const replaceButtons = screen.getAllByTitle('m4.replace')
    expect(lockButtons).toHaveLength(1)
    expect(replaceButtons).toHaveLength(2)
    fireEvent.click(lockButtons[0]!)
    fireEvent.click(replaceButtons[0]!)
    expect(lock).toHaveBeenCalledWith(plan.items[0])
    expect(replace).toHaveBeenCalledWith(plan.items[0])
    expect(replaceButtons[1]).toBeDisabled()
  })

  it('shows a replaceable warning for malformed historical candidates', () => {
    const malformed: DailyPlan = {
      ...plan,
      items: [{ ...plan.items[0]!, similarityWarning: true, similarityWarningMessage: 'malformed_candidate' }],
    }
    render(<DailyPlanList plan={malformed} selected={new Set()} busy={null} onToggleSelected={vi.fn()} onSelectAll={vi.fn()} onLock={vi.fn()} onEdit={vi.fn()} onDelete={vi.fn()} onReplace={vi.fn()} onMove={vi.fn()} onViewProduct={vi.fn()} onAddReference={vi.fn()} />)
    expect(screen.getByText('m4.malformedCandidateWarning')).toBeInTheDocument()
    expect(screen.getByTitle('m4.replace')).toBeEnabled()
    expect(screen.getByRole('checkbox')).toBeDisabled()
  })
})
