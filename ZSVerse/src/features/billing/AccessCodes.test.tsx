import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ConfigProvider } from 'antd'
import { expect, it, vi } from 'vitest'
import { AdminTestLogin, InviteShareDialog } from './AccessCodes'
import { AccountGate } from '../../web/Account'
import { setSessionToken } from '../../web/api'
import { NowPay } from './NowPay'
import { paymentResult } from './billingEvents'

it('retains leading zeroes and shows a consumed invitation', async () => {
  render(<ConfigProvider theme={{ token: { motion: false } }}><InviteShareDialog close={vi.fn()} load={async () => ({code:'001234', used:true, rewardCredits:300})} /></ConfigProvider>)
  await waitFor(() => expect(screen.getByText('001234')).toBeVisible())
  expect(screen.getByText('已使用')).toBeVisible()
  const writeText = vi.fn().mockResolvedValue(undefined)
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {writeText} })
  try {
    fireEvent.click(screen.getByRole('button', {name:'复制邀请码'}))
    expect(await screen.findByText('已复制')).toBeVisible()
    expect(writeText).toHaveBeenCalledExactlyOnceWith('001234')
  } finally {
    if (original) Object.defineProperty(navigator, 'clipboard', original)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
})

it('clears credentials, prevents repeat submits and never renders rejected input', async () => {
  const signIn = vi.fn().mockRejectedValue({status:401, message:'fixture-code'})
  const back = vi.fn()
  render(<AdminTestLogin signIn={signIn} back={back} />)
  const input = screen.getByLabelText('内测码')
  expect(input).toHaveAttribute('type', 'password')
  const submit = screen.getByRole('button', {name:'登录测试账户'})
  expect(submit).toBeDisabled()
  fireEvent.change(input, {target:{value:'fixture-code'}})
  fireEvent.click(submit)
  fireEvent.click(submit)
  expect(await screen.findByRole('alert')).toHaveTextContent('内测码无效或已过期')
  expect(signIn).toHaveBeenCalledExactlyOnceWith('fixture-code', false)
  expect(input).toHaveValue('')
  expect(screen.queryByText('fixture-code')).toBeNull()
  fireEvent.click(screen.getByRole('button', {name:'返回普通登录'}))
  expect(back).toHaveBeenCalledOnce()
})

it('uses the web session transport for code-only login and keeps invitations in registration', async () => {
  const session = {user:{id:'test', role:'tester', displayName:'管理员内测'}, token:'', remembered:true}
  const onSession = vi.fn()
  const post = vi.fn()
  vi.stubGlobal('fetch', async (path:string, options:RequestInit) => {
    if (options.method === 'POST') post(path, JSON.parse(String(options.body)), options)
    return Response.json(path === '/v1/auth/admin-test-login' ? session : {enabled:false})
  })
  try {
    render(<AccountGate onSession={onSession} />)
    fireEvent.click(screen.getByRole('button', {name:'管理员内测'}))
    expect(screen.queryByLabelText('邮箱')).toBeNull()
    expect(screen.queryByText('邀请码（选填）')).toBeNull()
    fireEvent.change(screen.getByLabelText('内测码'), {target:{value:'fixture-code'}})
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', {name:'登录测试账户'}))
    await waitFor(() => expect(onSession).toHaveBeenCalledWith(session))
    expect(post).toHaveBeenCalledExactlyOnceWith('/v1/auth/admin-test-login',
      {code:'fixture-code', rememberMe:true}, expect.objectContaining({credentials:'same-origin'}))
    expect(post.mock.calls[0]?.[2].headers.get('X-ZSVerse-Web-Session')).toBe('1')
    expect(JSON.stringify(localStorage)).not.toContain('fixture-code')
  } finally {
    setSessionToken('')
    vi.unstubAllGlobals()
  }
})

it('reconciles the original order when payment wins a cancellation race', async () => {
  const id = crypto.randomUUID()
  const offer = {sku:'pack', skuVersion:'v1', amountMinor:100, credits:50}
  const overview = async () => ({enabled:true, catalog:[offer], orders:[{id, offer, createdAt:'', status:'waiting'}]})
  const cancel = vi.fn().mockRejectedValue(new Error('conflict'))
  const create = vi.fn()
  const refresh = vi.fn().mockResolvedValueOnce({id, status:'waiting', balance:0})
    .mockResolvedValue({id, status:'payment_observed', balance:50})
  const celebrate = vi.fn()
  window.addEventListener('zsverse-celebration', celebrate)
  try {
    paymentResult('race', id, 'payment_observed', false, {balance:50, grantStatus:'not_posted'})
    expect(celebrate).not.toHaveBeenCalled()
    render(<NowPay scope="race" overview={overview} create={create} refresh={refresh} cancel={cancel} fallback={null} />)
    const button = await screen.findByRole('button', {name:'取消订单'})
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    await waitFor(() => expect(celebrate).toHaveBeenCalledTimes(1))
    expect(cancel).toHaveBeenCalledExactlyOnceWith(id)
    expect(refresh).toHaveBeenLastCalledWith(id)
    expect(create).not.toHaveBeenCalled()
    paymentResult('race', id, 'payment_observed', false, {balance:50})
    expect(celebrate).toHaveBeenCalledTimes(1)
  } finally {
    window.removeEventListener('zsverse-celebration', celebrate)
  }
})
