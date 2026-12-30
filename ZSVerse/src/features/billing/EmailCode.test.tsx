import {fireEvent, render, screen, waitFor} from '@testing-library/react'
import {afterEach, expect, it, vi} from 'vitest'
import {dismissToast} from '../../mvp/toast'
import {EmailCode, EmailGate} from './EmailCode'

afterEach(() => {
  localStorage.removeItem('studio-language')
  dismissToast()
})

it.each([
  ['zh-CN', '通过邮箱找回密码', '请求过于频繁，请稍后重试。', '邮箱验证码', '新密码', '确认', '密码已更新，请重新登录。'],
  ['en-US', 'Reset password by email', 'Too many requests. Try again later.', 'Email verification code', 'New password', 'Confirm', 'Password updated. Sign in again.'],
])('recovers from rate limiting and completes a single reset in %s', async (language, reset, limited, code, password, confirm, done) => {
  localStorage.setItem('studio-language', language)
  const start = vi.fn().mockRejectedValueOnce({status:429}).mockResolvedValue({challengeId:'fixture-reset'})
  const finish = vi.fn().mockResolvedValue({ok:true})
  render(<EmailCode reset start={start} finish={finish}/>)
  fireEvent.click(screen.getByText(reset))
  await screen.findByText(limited)
  expect(screen.queryByLabelText(code)).toBeNull()
  fireEvent.click(screen.getByText(reset))
  const field = await screen.findByLabelText(code)
  fireEvent.change(field, {target:{value:'123456'}})
  const submit = screen.getByRole('button', {name:language === 'zh-CN' ? /^确\s*认$/ : confirm})
  expect(submit).toBeDisabled()
  fireEvent.change(screen.getByLabelText(password), {target:{value:'FixtureOnly-Long-Input'}})
  fireEvent.click(submit)
  await screen.findByText(done)
  expect(finish).toHaveBeenCalledTimes(1)
  expect(finish).toHaveBeenCalledWith('fixture-reset','123456','FixtureOnly-Long-Input')
  await waitFor(()=>expect(screen.queryByLabelText(password)).toBeNull())
})

it('keeps an unavailable mail service distinct from a sent request', async () => {
  localStorage.setItem('studio-language','en-US')
  const finish = vi.fn()
  render(<EmailCode start={async()=>{throw {httpStatus:503}}} finish={finish}/>)
  fireEvent.click(screen.getByText('Verify email'))
  await screen.findByText('Email delivery is unavailable for this address.')
  expect(screen.queryByLabelText('Email verification code')).toBeNull()
  expect(finish).not.toHaveBeenCalled()
})


it.each([
  ['zh-CN','邮件服务状态加载失败，点击重试','通过邮箱找回密码'],
  ['en-US','Email status unavailable. Retry','Reset password by email'],
])('retries email capability without requesting a code in %s',async(language,retry,reset)=>{
  localStorage.setItem('studio-language',language)
  const load=vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({enabled:true,zh:true,en:true})
  const start=vi.fn()
  render(<EmailGate load={load}><EmailCode reset start={start} finish={vi.fn()}/></EmailGate>)
  fireEvent.click(await screen.findByText(retry))
  await screen.findByText(reset)
  expect(load).toHaveBeenCalledTimes(2)
  expect(start).not.toHaveBeenCalled()
})

it('keeps email capability disabled when the current language is unavailable after retry',async()=>{
  localStorage.setItem('studio-language','en-US')
  const load=vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({enabled:true,zh:true,en:false})
  render(<EmailGate load={load}>unavailable action</EmailGate>)
  fireEvent.click(await screen.findByText('Email status unavailable. Retry'))
  await waitFor(()=>expect(load).toHaveBeenCalledTimes(2))
  expect(screen.queryByText('unavailable action')).toBeNull()
})
