import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ZsMemberCard } from './ZsMemberCard'
import {
  CelebrationHost,
  triggerCardCeremony,
  triggerLoginCelebration,
} from './GlassCelebrationOverlays'
import { UploadTile } from './UploadTile'
import { paymentResult } from '../features/billing/billingEvents'
import { extractZsCard, maskAccountLabel } from '../features/billing/wallet'
import { dismissToast } from '../mvp/toast'
import Toast from '../mvp/ToastViewport'

describe('ZSVerse V4 glass motion, ZS Card & unified toast', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    dismissToast()
  })

  it('extractZsCard preserves leading zeros and tolerates missing legacy fields', () => {
    expect(extractZsCard(null)).toBeUndefined()
    expect(extractZsCard({})).toBeUndefined()
    expect(extractZsCard({ zsCard: { cardNumber: '000001', issuedAt: '2026-12-15T12:00:00Z', newlyIssued: true } })).toEqual({
      cardNumber: '000001',
      issuedAt: '2026-12-15T12:00:00Z',
      newlyIssued: true,
    })
    expect(maskAccountLabel('linxinghe@example.test')).toBe('li***e@example.test')
  })

  it('ZsMemberCard renders number, nickname, masked account, balance and 3D tilts on pointer move', () => {
    render(
      <ZsMemberCard
        card={{ cardNumber: '000042', issuedAt: '2026-12-15T12:00:00Z', newlyIssued: false }}
        nickname="林星河"
        account="linxinghe@example.test"
        balance={250}
      />,
    )
    const card = screen.getByTestId('zs-member-card')
    expect(card.getAttribute('data-card-number')).toBe('000042')
    expect(screen.getByText('000042')).toBeInTheDocument()
    expect(screen.getByText('林星河')).toBeInTheDocument()
    expect(screen.getByText('li***e@example.test')).toBeInTheDocument()
    expect(screen.getByText('250.0')).toBeInTheDocument()

    vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 250,
      right: 400,
      bottom: 250,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    })
    fireEvent.pointerMove(card, { clientX: 380, clientY: 20 })
    expect(card.style.getPropertyValue('--zv-ry')).not.toBe('0.00deg')
    expect(card.style.getPropertyValue('--zv-rx')).not.toBe('0.00deg')

    fireEvent(window, new Event('blur'))
    expect(card).not.toHaveClass('is-tilting')
    expect(card.style.getPropertyValue('--zv-ry')).toBe('0.00deg')
    fireEvent.pointerMove(card, { clientX: 30, clientY: 100 })
    expect(card).toHaveClass('is-tilting')
    fireEvent.pointerLeave(card)
    expect(card.style.getPropertyValue('--zv-rx')).toBe('0.00deg')
    expect(card.style.getPropertyValue('--zv-ry')).toBe('0.00deg')
  })

  it('keeps a live ceremony across workspace remounts and accepts only the matching wallet', () => {
    const card = { cardNumber: '000042', newlyIssued: true, issuedAt: '2026-12-15' }
    const snapshot = (available: number, cardNumber = card.cardNumber) => ({
      zsCard: { ...card, cardNumber, newlyIssued: false },
      credits: { available, frozen: 0, consumed: 0, expiringSoon: 0, expiringAt: null },
    })
    const view = render(<><div key="old" /><CelebrationHost /></>)
    act(() => {
      window.dispatchEvent(new Event('billing-identity-changed'))
      triggerCardCeremony({ card })
    })
    const modal = screen.getByTestId('zs-card-ceremony')
    expect(modal).toHaveTextContent('待刷新')
    view.rerender(<><div key="new" /><CelebrationHost wallet={snapshot(431, '000099')} /></>)
    expect(modal).not.toHaveTextContent('431.0')
    view.rerender(<><div key="new" /><CelebrationHost wallet={snapshot(0)} /></>)
    expect(modal).toHaveTextContent('0.0')
    view.rerender(<><div key="new" /><CelebrationHost wallet={snapshot(1250)} /></>)
    expect(screen.getByTestId('zs-card-ceremony')).toBe(modal)
    expect(modal).toHaveTextContent('1,250.0')
    act(() => { window.dispatchEvent(new Event('billing-identity-changed')) })
    expect(screen.queryByTestId('zs-card-ceremony')).toBeNull()
  })

  it('triggers ZS Card ceremony ONLY when newlyIssued=true, never when newlyIssued=false', () => {
    const onDone = vi.fn()
    render(<CelebrationHost />)

    // Legacy/login card with newlyIssued=false must NOT open ceremony
    act(() => {
      triggerCardCeremony({
        displayName: '老用户',
        account: 'old@example.test',
        card: { cardNumber: '000009', issuedAt: '2026-01-01T00:00:00Z', newlyIssued: false },
        onComplete: onDone,
      })
    })
    expect(screen.queryByTestId('zs-card-ceremony')).not.toBeInTheDocument()
    expect(onDone).toHaveBeenCalledTimes(1)

    // Newly registered card with newlyIssued=true opens ceremony with exact copy
    const onCeremonyComplete = vi.fn()
    act(() => {
      triggerCardCeremony({
        displayName: '林星河',
        account: 'new@example.test',
        card: { cardNumber: '000088', issuedAt: '2026-12-15T12:00:00Z', newlyIssued: true },
        balance: 0,
        onComplete: onCeremonyComplete,
      })
    })
    expect(screen.getByTestId('zs-card-ceremony')).toBeInTheDocument()
    expect(screen.getByText('您好，林星河')).toBeInTheDocument()
    expect(screen.getByText('这是您的专有 ZS Card')).toBeInTheDocument()
    expect(screen.getByText('000088')).toBeInTheDocument()
    expect(screen.getByText(/可随时在/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /开启智枢之旅/ }))
    expect(screen.queryByTestId('zs-card-ceremony')).not.toBeInTheDocument()
    expect(onCeremonyComplete).toHaveBeenCalledTimes(1)
  })

  it('shows GlassBadgeCelebration on login and payment_observed recharge (deduplicated) with bottom-right toast', () => {
    render(
      <>
        <CelebrationHost />
        <Toast />
      </>,
    )

    const onLoginDone = vi.fn()
    act(() => {
      triggerLoginCelebration({ displayName: '林星河', onComplete: onLoginDone })
    })
    const loginDlg = screen.getByTestId('glass-badge-celebration')
    expect(loginDlg.getAttribute('data-kind')).toBe('login')
    expect(screen.getByText('欢迎回来，林星河')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /立即进入工作台/ }))
    expect(onLoginDone).toHaveBeenCalledTimes(1)

    // Recharge confirmed by server
    act(() => {
      paymentResult('scope-1', 'order-abc', 'payment_observed', true, { credits: 1000, balance: 1250 })
    })
    const rechargeDlg = screen.getByTestId('glass-badge-celebration')
    expect(rechargeDlg.getAttribute('data-kind')).toBe('recharge')
    expect(screen.getByText(/Credits 已到账/)).toBeInTheDocument()
    expect(screen.getByText(/1,250\.0 Credits/)).toBeInTheDocument()
    expect(screen.getByText('支付宝已确认付款。')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /我知道了/ }))
    expect(screen.queryByTestId('glass-badge-celebration')).not.toBeInTheDocument()

    // Duplicate poll of the same order must NOT re-trigger celebration
    act(() => {
      paymentResult('scope-1', 'order-abc', 'payment_observed', false, { credits: 1000, balance: 1250 })
    })
    expect(screen.queryByTestId('glass-badge-celebration')).not.toBeInTheDocument()
  })

  it('UploadTile handles file selection and clear callbacks cleanly', () => {
    const onFile = vi.fn()
    const onClear = vi.fn()
    const { rerender } = render(<UploadTile label="上传参考图" onFile={onFile} onClear={onClear} />)
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    const sampleFile = new File(['hello'], 'hero.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [sampleFile] } })
    expect(onFile).toHaveBeenCalledWith(sampleFile)

    rerender(<UploadTile label="上传参考图" selectedName="hero.png" onFile={onFile} onClear={onClear} />)
    expect(screen.getByText('hero.png')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '移除文件' }))
    expect(onClear).toHaveBeenCalledTimes(1)
  })
})
