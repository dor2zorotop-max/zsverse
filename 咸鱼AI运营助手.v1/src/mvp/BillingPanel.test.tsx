import {render,screen,fireEvent,waitFor} from '@testing-library/react'
import {beforeEach,expect,it,vi} from 'vitest'
import {invoke} from '@tauri-apps/api/core'
import BillingPanel from './BillingPanel'
import i18n from '../i18n'
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}))
beforeEach(async()=>{vi.clearAllMocks();await i18n.changeLanguage('zh-CN')})
it('unconfigured billing shows no fake balance or activation and disables purchases',async()=>{
 vi.mocked(invoke).mockResolvedValue({status:'not_configured',balance:null,paymentsEnabled:false});render(<BillingPanel/>);
 await screen.findByText('计费服务尚未配置。');expect(screen.getByRole('button',{name:'充值暂未开放'})).toBeDisabled();
 expect(screen.getByText('尚未接入账户服务')).toBeInTheDocument();expect(screen.queryByText(/余额.*0|支付成功|订阅已激活/)).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'充值暂未开放'}));expect(invoke).toHaveBeenCalledTimes(1);expect(invoke).toHaveBeenCalledWith('billing_status')
})
it('unavailable backend fails closed and does not retry',async()=>{
 vi.mocked(invoke).mockRejectedValue(new Error('offline'));render(<BillingPanel/>);await screen.findByRole('alert');expect(invoke).toHaveBeenCalledTimes(1);expect(screen.getByRole('button',{name:'充值暂未开放'})).toBeDisabled()
})
it('malformed or mock-looking balance is never treated as trusted billing',async()=>{
 localStorage.setItem('credits','9999');vi.mocked(invoke).mockResolvedValue({status:'mock',balance:9999,paymentsEnabled:true});render(<BillingPanel/>);
 await waitFor(()=>expect(screen.getByRole('alert')).toBeInTheDocument());expect(screen.queryByText('9999')).not.toBeInTheDocument();expect(screen.getByRole('button',{name:'充值暂未开放'})).toBeDisabled();localStorage.removeItem('credits')
})
it('unconfigured commercial center exposes all client sections with safe empty states',async()=>{
 vi.mocked(invoke).mockResolvedValue({status:'not_configured',balance:null,paymentsEnabled:false});render(<BillingPanel/>);await screen.findByText('计费服务尚未配置。')
 const tabs=['钱包','充值与订阅','订阅记录','订单','抽奖活动','AI 使用记录','消费记录','Credits 流水']
 for(const tab of tabs){fireEvent.click(screen.getByRole('button',{name:tab}));expect(screen.getByRole('button',{name:tab})).toHaveAttribute('aria-pressed','true')}
 expect(screen.queryByRole('button',{name:'AI 测试任务'})).not.toBeInTheDocument();expect(screen.getByText('暂无可查询记录')).toBeInTheDocument();expect(screen.queryByText('支付成功')).not.toBeInTheDocument();expect(invoke).toHaveBeenCalledTimes(1)
})
