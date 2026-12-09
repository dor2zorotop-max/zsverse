import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { WorkbenchBilling, useWorkbenchBilling } from './WorkbenchBilling'
import type { Snapshot } from './wallet'
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}))
it('no account snapshot never invents available or estimated credits',()=>{
 render(<WorkbenchBilling snapshot={null} operation="copywriting"/>);expect(screen.queryByText(/Credits/)).not.toBeInTheDocument()
})
it('insufficient credits uses server quote and does not create or recharge anything',()=>{
 vi.mocked(invoke).mockClear();const snapshot={credits:{available:3},catalog:{pricing:[{operation:'image_generation',reserve:10,successCharge:8}]}} as Snapshot
 render(<WorkbenchBilling snapshot={snapshot} operation="image_generation"/>);expect(screen.getByText(/可用 3 Credits.*预计冻结 10.*成功结算 8/)).toBeInTheDocument();expect(screen.getByText(/额度不足/)).toBeInTheDocument();expect(invoke).not.toHaveBeenCalled()
})
it('disconnected backend does not load a fake snapshot',async()=>{
 vi.mocked(invoke).mockClear();vi.mocked(invoke).mockResolvedValue({status:'not_configured',testMode:true})
 function Harness(){const s=useWorkbenchBilling('test');return <div>{s?'connected':'unconfigured'}</div>}
 render(<Harness/>);await screen.findByText('unconfigured');expect(invoke).toHaveBeenCalledWith('billing_status');expect(invoke).not.toHaveBeenCalledWith('billing_snapshot')
})
