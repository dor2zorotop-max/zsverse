import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { UserFacingError } from './UserFacingError'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key === 'errors.unknown' ? '操作失败，请稍后重试。' : key }) }))

describe('UserFacingError', () => {
  it('keeps internal details behind a disclosure and shows safe copy', () => {
    render(<UserFacingError error={{ code: 'RESEARCH_PROVIDER_NOT_CONFIGURED', messageKey: 'internal.raw', requestId: 'req-1', httpStatus: 503 }} />)
    expect(screen.getByText('操作失败，请稍后重试。')).toBeInTheDocument()
    expect(screen.getByText('RESEARCH_PROVIDER_NOT_CONFIGURED')).toBeInTheDocument()
    expect(screen.getByText('req-1')).toBeInTheDocument()
  })
})
