import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { RechargeView, OrdersView } from './CommercialViews'
import { wheelSectors, wheelTarget } from './wheelGeometry'
it('package selection requires confirmation and never accepts a client-entered price',()=>{
 const create=vi.fn(),p={skuVersion:'v1',kind:'credit_pack',name:'fixture',amountMinor:3600,currency:'CNY',credits:1000,bonusCredits:0,validityDays:90,rules:'TEST'}
 render(<RechargeView products={[p]} busy={false} create={create}/>);
 expect(screen.getByText('确认创建测试订单')).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'选择 fixture'}));expect(create).not.toHaveBeenCalled();fireEvent.click(screen.getByText('确认创建测试订单'));expect(create).toHaveBeenCalledExactlyOnceWith(p,'mock_wechat')
 expect(screen.getByRole('button',{name:'微信 · 测试模拟'})).toHaveAttribute('aria-pressed','true')
})
it('wheel stops under fixed top pointer at server prize midpoint for every sector and repeat spin',()=>{
 const prizes=[{code:'a',weight:70},{code:'b',weight:25},{code:'c',weight:5}];let prior=0
 const sectors=wheelSectors(prizes.map(prize=>prize.weight))
 expect(sectors.map(({start,end})=>end-start)).toEqual([252,90,18])
 for(const [code,mid] of [['a',126],['b',297],['c',351]] as const){const target=wheelTarget(prizes,code,prior);expect(target).toBeGreaterThan(prior+1080);expect((target+mid)%360).toBeCloseTo(0);prior=target}
 expect(()=>wheelTarget(prizes,'forged',0)).toThrow()
})
it('cancelled and expired orders cannot trigger payment',()=>{
 const pay=vi.fn();render(<OrdersView orders={['cancelled','expired'].map((status,i)=>({id:String(i),status,skuVersion:'v1',amountMinor:3600,currency:'CNY',credits:1000,bonusCredits:0,createdAt:'2026-10-29'}))} busy={false} pay={pay} cancel={vi.fn()} query={vi.fn()}/>);expect(screen.queryByText('执行测试支付')).not.toBeInTheDocument();expect(pay).not.toHaveBeenCalled()
})

it('quantity only selects server SKU and alternate simulated payment is passed explicitly',()=>{
 const create=vi.fn(),p={skuVersion:'v1',kind:'credit_pack',name:'fixture',amountMinor:3600,currency:'CNY',credits:1000,bonusCredits:0,validityDays:90,rules:'TEST'}
 render(<RechargeView products={[p]} busy={false} create={create}/>);
 fireEvent.change(screen.getByLabelText('充值数量'),{target:{value:'999999'}});expect(screen.getByText('确认创建测试订单')).toBeDisabled()
 fireEvent.change(screen.getByLabelText('充值数量'),{target:{value:'1000'}});fireEvent.click(screen.getByRole('button',{name:'支付宝 · 测试模拟'}));fireEvent.click(screen.getByText('确认创建测试订单'));expect(create).toHaveBeenCalledExactlyOnceWith(p,'mock_alipay')
})
