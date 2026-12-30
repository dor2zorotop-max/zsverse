import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PlatformCapabilityBanner } from './PublishPage'

describe('publishing capability boundary', () => {
  it('communicates that an unconnected platform is manual and cannot auto publish', () => {
    render(<PlatformCapabilityBanner capability={{
      platform: 'xiaohongshu', connected: false, authorized: false,
      automaticPublish: false, executionMode: 'manual_assisted',
      reason: '当前未取得可验证的官方发布权限，仅支持审核、导出和人工发布',
    }} />)
    expect(screen.getByText('未连接')).toBeInTheDocument()
    expect(screen.getByText('未授权')).toBeInTheDocument()
    expect(screen.getByText('不可用')).toBeInTheDocument()
    expect(screen.getByText('人工确认')).toBeInTheDocument()
    expect(screen.getByText(/仅支持审核、导出和人工发布/)).toBeInTheDocument()
  })
})
