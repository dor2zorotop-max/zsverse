import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { NowPay } from './NowPay'

const pilot = { sku: 'ZV-C100', skuVersion: 'ZV-C100-nowpay-v1', amountMinor: 990, credits: 100 }
const catalog = [pilot, { sku: 'ZV-C500', skuVersion: 'ZV-C500-nowpay-v1', amountMinor: 4500, credits: 500 }]

it('shows the authorized amount before creating any purchase and keeps other tiers closed', async () => {
  const create = vi.fn()
  render(<NowPay overview={async () => ({ enabled: true, purchaseApproved: false, purchaseSkuVersion: pilot.skuVersion, catalog })}
    create={create} refresh={vi.fn()} fallback={null}/>)
  fireEvent.click(await screen.findByRole('button', { name: '选择 ZV-C100' }))
  expect(await screen.findByText('此档位暂不可购买。')).toBeInTheDocument()
  expect(screen.getByRole('button',{name:'选择 ZV-C500'})).toBeVisible()
  expect(screen.queryByRole('button', { name: '确认创建支付宝付款入口' })).not.toBeInTheDocument()
  expect(create).not.toHaveBeenCalled()
})

it('uses a single creation and confirms returning funds through the original order status', async () => {
  const create = vi.fn().mockResolvedValue({ id: 'original', status: 'waiting', entry: {
    url: 'alipays://platformapi/startapp?test=1', qr: 'https://mobilecodec.alipay.com/show.htm?test=1', expiresAtBeijing: '2099-01-01 00:00:00',
  } })
  const refresh = vi.fn().mockResolvedValue({ id: 'original', status: 'payment_observed', balance: 100 })
  const overview = vi.fn().mockResolvedValueOnce({ enabled: true, purchaseApproved: true, purchaseSkuVersion: pilot.skuVersion, catalog, balance: 0 })
    .mockResolvedValueOnce({ enabled: true, purchaseApproved: true, purchaseSkuVersion: pilot.skuVersion, catalog, balance: 0,
      orders: [{ id: 'original', status: 'waiting', offer: pilot, createdAt: '2026-12-09' }] })
  render(<NowPay overview={overview} create={create} refresh={refresh} fallback={null}/>)
  fireEvent.click(await screen.findByRole('button', { name: '选择 ZV-C100' }))
  expect(create).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '确认创建支付宝付款入口' }))
  await waitFor(() => expect(refresh).toHaveBeenCalledExactlyOnceWith('original'))
  expect(create).toHaveBeenCalledExactlyOnceWith(pilot.skuVersion)
  expect(await screen.findByText(/100\.0 Credits · 支付宝已确认付款/)).toBeVisible()
  expect(screen.queryByRole('link', { name: '打开支付宝购买页' })).not.toBeInTheDocument()
})
