import {fireEvent,render,screen,waitFor} from '@testing-library/react'
import {expect,it,vi} from 'vitest'
import {invoke} from '@tauri-apps/api/core'
import {RecordExplorer} from './RecordExplorer'
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}))
it('filters go to backend before pagination and summaries do not use current page totals',async()=>{
 vi.mocked(invoke).mockResolvedValue({entries:[],total:41,consumed:300,todayConsumed:20})
 render(<RecordExplorer section="tasks" inspect={vi.fn()}/>);
 fireEvent.change(screen.getByLabelText('开始日期'),{target:{value:'2026-10-01'}});fireEvent.change(screen.getByLabelText('业务类型'),{target:{value:'image_generation'}});fireEvent.change(screen.getByLabelText('Task ID / 订单关联号'),{target:{value:'task-123'}});fireEvent.click(screen.getByText('查询全部记录'));
 await screen.findByText(/总记录数 41/);expect(invoke).toHaveBeenLastCalledWith('billing_wallet_request',{input:{action:'records',section:'tasks',offset:0,from:'2026-10-01',to:'',kind:'image_generation',q:'task-123'}});
 fireEvent.click(screen.getByText('下一页查询'));await waitFor(()=>expect(invoke).toHaveBeenLastCalledWith('billing_wallet_request',{input:expect.objectContaining({offset:20,q:'task-123',kind:'image_generation'})}));expect(screen.getByText(/筛选消耗 300/)).toBeInTheDocument()
})
