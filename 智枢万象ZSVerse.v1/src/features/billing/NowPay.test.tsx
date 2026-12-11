import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { NowPay } from './NowPay'

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('studio-language', 'zh-CN')
  Object.defineProperty(navigator, 'locks', {configurable:true, value:{request:async (_name:string, action:()=>unknown)=>action()}})
})

const pilot = { sku: 'ZV-C100', skuVersion: 'ZV-C100-nowpay-v1', amountMinor: 990, credits: 100 }
const catalog = [pilot, { sku: 'ZV-C500', skuVersion: 'ZV-C500-nowpay-v1', amountMinor: 4500, credits: 500 }]

it('recovers the batch and original payment link on a device with no saved checkout', async () => {
  const first = crypto.randomUUID(), second = crypto.randomUUID()
  const batch = {skuVersion:pilot.skuVersion, quantity:3, orderIds:[first,second],
    statuses:{[first]:'payment_observed',[second]:'unknown'}}
  const overview = vi.fn().mockResolvedValue({enabled:true,repeatPurchases:true,purchaseApproved:true,catalog,orders:[],batch})
  const create = vi.fn()
  const entry = {url:'alipays://platformapi/startapp',qr:'https://mobilecodec.alipay.com/show.htm?fixture',expiresAtBeijing:'2099-01-01 00:00:00'}
  const refresh = vi.fn().mockResolvedValue({id:second,status:'waiting',balance:100,entry})
  render(<NowPay scope="new-device" overview={overview} create={create} refresh={refresh} fallback={null}/>)
  expect(await screen.findByRole('link',{name:'打开支付宝购买页'})).toHaveAttribute('href',entry.qr)
  expect(screen.getByRole('dialog')).toHaveTextContent('已确认 1/3 份')
  expect(refresh).toHaveBeenCalledExactlyOnceWith(second)
  expect(create).not.toHaveBeenCalled()
  expect(localStorage.getItem('zsverse-checkout-v1:new-device')).not.toContain('alipay.com')
})

it('shows the authorized amount before creating any purchase and keeps other tiers closed', async () => {
  const create = vi.fn()
  render(<NowPay scope="fixture-account" overview={async () => ({ enabled: true, purchaseApproved: false, purchaseSkuVersion: pilot.skuVersion, catalog })}
    create={create} refresh={vi.fn()} fallback={null}/>)
  fireEvent.click(await screen.findByRole('button', { name: '选择 ZV-C100' }))
  expect(await screen.findByText('当前购买未开放。')).toBeInTheDocument()
  expect(screen.getByRole('button',{name:'选择 ZV-C500'})).toBeVisible()
  expect(screen.queryByRole('button', { name: '确认创建支付宝付款入口' })).not.toBeInTheDocument()
  expect(create).not.toHaveBeenCalled()
})

it('quotes multiple packs at the catalog price and creates only one request before confirmation', async () => {
  const purchaseId = '02e6baee-53d2-4791-9559-b2d0cbdd5694'
  vi.spyOn(crypto,'randomUUID').mockReturnValueOnce(purchaseId)
  const offer = catalog[1]!
  const orders = [{ id:purchaseId, status:'waiting', offer, createdAt:'2026-12-09' }]
  const response = { enabled: true, repeatPurchases: true, purchaseApproved: true, catalog }
  const overview = vi.fn().mockResolvedValueOnce(response).mockResolvedValue({...response,orders})
  const create = vi.fn().mockResolvedValue({id:purchaseId,status:'waiting',entry:{
    url:'alipays://platformapi/startapp?test=1',qr:'https://mobilecodec.alipay.com/show.htm?test=1',expiresAtBeijing:'2099-01-01 00:00:00',
  }})
  const refresh = vi.fn().mockResolvedValue({id:purchaseId,status:'waiting',balance:0})
  render(<NowPay scope="fixture-account" overview={overview} create={create} refresh={refresh} fallback={null}/>)
  fireEvent.click(await screen.findByRole('button',{name:'选择 ZV-C500'}))
  fireEvent.change(screen.getByRole('spinbutton',{name:'购买数量（份）'}),{target:{value:'3'}})
  expect(screen.getByText('¥135.00')).toBeInTheDocument()
  expect(screen.getByText('1,500.0 Credits')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button',{name:'创建第 1 份付款入口'}))
  expect(await screen.findByRole('link',{name:'打开支付宝购买页'})).toBeInTheDocument()
  expect(create).toHaveBeenCalledExactlyOnceWith(offer.skuVersion,expect.stringMatching(/^[a-f0-9-]{36}$/))
  expect(screen.queryByRole('button',{name:'创建第 2 份付款入口'})).not.toBeInTheDocument()
})

it('uses a single creation and confirms returning funds through the original order status', async () => {
  const create = vi.fn().mockResolvedValue({ id: 'original', status: 'waiting', entry: {
    url: 'alipays://platformapi/startapp?test=1', qr: 'https://mobilecodec.alipay.com/show.htm?test=1', expiresAtBeijing: '2099-01-01 00:00:00',
  } })
  const refresh = vi.fn().mockResolvedValue({ id: 'original', status: 'payment_observed', balance: 100 })
  const overview = vi.fn().mockResolvedValueOnce({ enabled: true, purchaseApproved: true, purchaseSkuVersion: pilot.skuVersion, catalog, balance: 0 })
    .mockResolvedValueOnce({ enabled: true, purchaseApproved: true, purchaseSkuVersion: pilot.skuVersion, catalog, balance: 0,
      orders: [{ id: 'original', status: 'waiting', offer: pilot, createdAt: '2026-12-09' }] })
  render(<NowPay scope="fixture-account" overview={overview} create={create} refresh={refresh} fallback={null}/>)
  fireEvent.click(await screen.findByRole('button', { name: '选择 ZV-C100' }))
  expect(create).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '确认创建支付宝付款入口' }))
  await waitFor(() => expect(refresh).toHaveBeenCalledExactlyOnceWith('original'))
  expect(create).toHaveBeenCalledExactlyOnceWith(pilot.skuVersion)
  expect(await screen.findByText(/100\.0 Credits · 支付宝已确认付款/)).toBeVisible()
  expect(screen.queryByRole('link', { name: '打开支付宝购买页' })).not.toBeInTheDocument()
})
it('restores a timed-out installment across reloads, scopes it to the account, and requires a click for the next pack', async () => {
  const response = {enabled:true, repeatPurchases:true, purchaseApproved:true, catalog, orders:[]}
  const overview = vi.fn().mockResolvedValue(response)
  const create = vi.fn().mockRejectedValue(new Error('timeout'))
  const refresh = vi.fn().mockImplementation(async id => ({id,status:'waiting',balance:0}))
  const checkout = (scope:string) => <NowPay scope={scope} overview={overview} create={create} refresh={refresh} fallback={null}/>
  const first = render(checkout('alice'))
  fireEvent.click(await screen.findByRole('button',{name:'选择 ZV-C100'}))
  fireEvent.change(screen.getByRole('spinbutton'),{target:{value:'2'}})
  fireEvent.click(screen.getByRole('button',{name:'创建第 1 份付款入口'}))
  await screen.findByRole('alert')
  const id = create.mock.calls[0]![1]
  first.unmount()
  refresh.mockClear()
  const other = render(checkout('bob'))
  await screen.findByRole('button',{name:'选择 ZV-C100'})
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(refresh).not.toHaveBeenCalledWith(id)
  other.unmount()
  const resumed = render(checkout('alice'))
  await waitFor(()=>expect(refresh).toHaveBeenCalledWith(id))
  const resume = await screen.findByRole('button',{name:'恢复原支付宝付款入口'})
  expect(create).toHaveBeenCalledTimes(1)
  fireEvent.click(resume)
  await screen.findByRole('alert')
  expect(create.mock.calls[1]).toEqual([pilot.skuVersion,id])
  resumed.unmount()
  overview.mockResolvedValue({...response,orders:[{id,status:'payment_observed',offer:pilot}]})
  render(checkout('alice'))
  const next = await screen.findByRole('button',{name:'创建第 2 份付款入口'})
  expect(screen.getByRole('dialog')).toHaveTextContent('每份单独在支付宝付款。已确认 1/2 份。')
  expect(create).toHaveBeenCalledTimes(2)
  fireEvent.click(next)
  fireEvent.click(next)
  await waitFor(()=>expect(create).toHaveBeenCalledTimes(3))
  expect(create.mock.calls[2]![1]).not.toEqual(id)
})
