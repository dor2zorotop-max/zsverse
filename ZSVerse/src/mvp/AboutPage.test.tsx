import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import AboutPage from './AboutPage'
import { defaultAboutConfig } from './about'

it('renders configured product details and safe placeholders', () => {
  render(<AboutPage config={{ ...defaultAboutConfig, officialWebsite: '', supportEmail: '', businessEntity: '' }} />)
  expect(screen.getByRole('heading', { name: '智枢万象 ZSVerse' })).toBeInTheDocument()
  expect(screen.getAllByText('待配置').length).toBeGreaterThan(0)
  expect(screen.getByText(/自动发布能力仍在后续开发/)).toBeInTheDocument()
})
