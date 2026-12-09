import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AppShell } from './AppShell'
import { version } from '../../package.json'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

describe('AppShell desktop layout', () => {
  it('keeps navigation independent and exposes Privacy', () => {
    const navigate = vi.fn()
    const { container, rerender } = render(<AppShell page="today" onNavigate={navigate}><div style={{ height: 2000 }}>long page</div></AppShell>)
    expect(container.querySelector('.app-shell')).toBeInTheDocument()
    expect(container.querySelector('.sidebar')).toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(7)
    expect(screen.getByText(version)).toBeInTheDocument()
    expect(container.querySelector('.content-area')).toBeInTheDocument()
    const content = container.querySelector('.content-area') as HTMLElement
    content.scrollTop = 300
    fireEvent.click(screen.getByRole('button', { name: 'nav.privacy' }))
    expect(navigate).toHaveBeenCalledWith('privacy')
    rerender(<AppShell page="privacy" onNavigate={navigate}><div>privacy</div></AppShell>)
    expect(content.scrollTop).toBe(0)
  })
})
