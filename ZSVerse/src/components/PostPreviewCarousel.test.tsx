import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { PostPreviewCarousel } from './PostPreviewCarousel'

describe('PostPreviewCarousel', () => {
  it('renders platform controls and advances after one second', () => {
    vi.useFakeTimers()
    render(<PostPreviewCarousel platform="xiaohongshu" title="标题" body="正文" images={['a', 'b']} />)
    expect(screen.getByLabelText('xiaohongshu preview')).toBeInTheDocument()
    expect(screen.getByLabelText('上一张')).toBeInTheDocument()
    expect(screen.getByLabelText('下一张')).toBeInTheDocument()
    expect(screen.getByText('1/2')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(1000))
    expect(screen.getByText('2/2')).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('暂停轮播'))
    expect(screen.getByLabelText('继续轮播')).toBeInTheDocument()
    vi.useRealTimers()
  })
})
