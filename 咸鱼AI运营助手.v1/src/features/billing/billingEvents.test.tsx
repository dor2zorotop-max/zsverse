import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { dismissToast, useToast } from '../../mvp/toast'
import { drawResult, paymentResult } from './billingEvents'
import { NowPay } from './NowPay'

beforeEach(()=>{
  dismissToast()
  localStorage.clear()
  localStorage.setItem('studio-language','zh-CN')
})

it('distinguishes pending, failed and confirmed payments and suppresses a replay after dismissal',()=>{
  const web = vi.fn()
  const desktop = vi.fn()
  window.addEventListener('zs-wallet-changed',web)
  window.addEventListener('billing-task-changed',desktop)
  try {
    const { result } = renderHook(useToast)
    act(()=>paymentResult('a','test','unknown',true))
    expect(result.current[0]?.kind).toBe('info')
    act(()=>paymentResult('a','other','failed',false))
    expect(result.current.at(-1)?.kind).toBe('warning')
    expect(web).not.toHaveBeenCalled()
    expect(desktop).not.toHaveBeenCalled()
    act(()=>paymentResult('a','test','payment_observed',false))
    expect(web).toHaveBeenCalledOnce()
    expect(desktop).toHaveBeenCalledOnce()
    expect(result.current.at(-1)?.message).toBe('支付宝已确认付款。')
    act(()=>dismissToast())
    act(()=>paymentResult('a','test','payment_observed',true))
    expect(result.current).toHaveLength(0)
    localStorage.setItem('studio-language','en-US')
    act(()=>paymentResult('b','test','payment_observed',true))
    expect(result.current[0]?.message).toBe('Alipay confirmed payment.')
  } finally {
    window.removeEventListener('zs-wallet-changed',web)
    window.removeEventListener('billing-task-changed',desktop)
  }
})

it('requires posted awards and deduplicates by draw id',()=>{
  const { result } = renderHook(useToast)
  const award = {id:'abc',status:'awarded',rewardStatus:'pending',credits:25,prizeName:'test',createdAt:'',expiresAt:''}
  act(()=>drawResult('a',award))
  expect(result.current[0]?.kind).toBe('info')
  act(()=>drawResult('a',{...award,rewardStatus:'posted'}))
  expect(result.current.at(-1)?.message).toContain('+25 Credits')
  act(()=>dismissToast())
  act(()=>drawResult('a',{...award,rewardStatus:'posted'}))
  expect(result.current).toHaveLength(0)
})

it('hides expired links and discards a late confirmation from a signed-out checkout',async()=>{
  const id = crypto.randomUUID()
  const offer = {sku:'fixture',skuVersion:'v1',amountMinor:990,credits:100}
  const entry = {url:'',qr:'https://example.test/expired',expiresAtBeijing:'2020-01-01 00:00:00'}
  const batch = {orderIds:[id],quantity:2,skuVersion:'v1',statuses:{[id]:'waiting'},entries:{[id]:entry}}
  const overview = vi.fn().mockResolvedValue({enabled:true,catalog:[offer],batch})
  let finish!: () => void
  const refresh = vi.fn(()=>new Promise<{id:string;status:string;balance:number}>(resolve=>{
    finish=()=>resolve({id,status:'payment_observed',balance:100})
  }))
  const create = vi.fn()
  const { result }=renderHook(useToast)
  const view=render(<NowPay scope="first" overview={overview} create={create} refresh={refresh} fallback={null}/>)
  await waitFor(()=>expect(refresh).toHaveBeenCalledExactlyOnceWith(id))
  expect(await screen.findByText('支付宝付款入口已过期，请查询原订单。')).toBeInTheDocument()
  expect(screen.queryByRole('link')).toBeNull()
  view.unmount()
  await act(async()=>finish())
  expect(result.current).toHaveLength(0)
  expect(create).not.toHaveBeenCalled()
})


it('delivers one payment notification when persistent browser storage rejects writes',()=>{
 const {result}=renderHook(useToast)
 const blocked=vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new DOMException('QuotaExceededError')})
 try{
  act(()=>paymentResult('quota','order','payment_observed',false))
  expect(result.current[0]?.message).toBe('支付宝已确认付款。')
  act(()=>dismissToast())
  act(()=>paymentResult('quota','order','payment_observed',false))
  expect(result.current).toHaveLength(0)
 }finally{
  blocked.mockRestore()
 }
})

it('clears a revoked link when the latest order explicitly has no payment entry',async()=>{
  const id=crypto.randomUUID()
  const offer={sku:'fixture',skuVersion:'v1',amountMinor:990,credits:100}
  const entry={url:'',qr:'https://example.test/valid',expiresAtBeijing:'2099-01-01 00:00:00'}
  const batch={orderIds:[id],quantity:2,skuVersion:'v1',statuses:{[id]:'waiting'},entries:{[id]:entry}}
  const overview=vi.fn().mockResolvedValue({enabled:true,purchaseApproved:true,repeatPurchases:true,catalog:[offer],batch})
  const refresh=vi.fn().mockResolvedValueOnce({id,status:'waiting',entry,balance:0})
    .mockResolvedValueOnce({id,status:'unknown',entry:null,balance:null})
  const create=vi.fn()
  render(<NowPay scope="first" overview={overview} create={create} refresh={refresh} fallback={null}/>)
  expect(await screen.findByRole('link')).toHaveAttribute('href',entry.qr)
  fireEvent.click(screen.getByRole('button',{name:'查询付款结果'}))
  await waitFor(()=>expect(screen.queryByRole('link')).toBeNull())
  expect(refresh).toHaveBeenLastCalledWith(id)
  expect(create).not.toHaveBeenCalled()
})
