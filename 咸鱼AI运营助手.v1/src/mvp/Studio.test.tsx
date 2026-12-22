import {act, fireEvent, render, screen, waitFor} from '@testing-library/react'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import i18n from '../i18n'
import MvpApp from './MvpApp'
import {AntdProvider} from '../components/AntdProvider'
import {selectOption} from '../test/selectOption'
import {mvpApi} from './api'
import {libraryApi} from './libraryApi'
import {dismissToast} from './toast'
import {tx} from './locale'
import en from '../locales/studio-en.json'
vi.mock('@tauri-apps/api/event',()=>({listen:vi.fn(async()=>()=>{})}))
vi.mock('./imageChat',async()=>{const actual=await vi.importActual('./imageChat');return {...actual,chatApi:{list:vi.fn(async()=>[]),visionCapability:vi.fn(async()=>({available:false,model:'gpt-5.5',configToken:''}))}}})
vi.mock('./api',()=>({mvpApi:{status:vi.fn(),list:vi.fn(),listDiscoverySelections:vi.fn(),generate:vi.fn()}}))
vi.mock('./libraryApi',()=>({libraryApi:{templates:vi.fn(),images:vi.fn(),imageCapability:vi.fn(async()=>({available:false,channelId:"",message:""}))},libraryError:()=> 'error'}))
beforeEach(async()=>{
  vi.clearAllMocks(); dismissToast(); localStorage.clear(); await i18n.changeLanguage('zh-CN')
  vi.mocked(mvpApi.status).mockResolvedValue({name:'Channel',baseUrl:'https://example.invalid',model:'model',family:'compatible',protocol:'chat_completions',configured:true,lastTest:null})
  vi.mocked(mvpApi.list).mockResolvedValue([]); vi.mocked(mvpApi.listDiscoverySelections).mockResolvedValue([])
  vi.mocked(libraryApi.templates).mockResolvedValue([]);vi.mocked(libraryApi.images).mockResolvedValue([])
})
afterEach(async()=>{await i18n.changeLanguage('zh-CN');localStorage.clear()})
function noChineseCopy(){
  const main=screen.getByRole('main')
  const visibleText=(main.innerText ?? main.textContent ?? '')
  // hidden discovery stays mounted to retain a search; inspect only displayed children.
  for(const child of main.querySelectorAll('.mvp-route > *')){if(!(child instanceof HTMLElement)||child.hidden)continue;expect(child.textContent).not.toMatch(/[\u4e00-\u9fff]/)}
  return visibleText
}
describe('v1.4 studio presentation',()=>{
  it('switches all five pages to English without sending an AI request and persists the language',async()=>{
    render(<AntdProvider><MvpApp/></AntdProvider>);await screen.findByText('Channel · model')
    expect(screen.queryByLabelText('界面语言')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button',{name:'账户设置'}))
    await selectOption(screen.getByLabelText('界面语言'),'English')
    expect(localStorage.getItem('studio-language')).toBe('en-US')
    expect(document.documentElement.lang).toBe('en-US');noChineseCopy()
    for(const label of ['选题采集','草稿库','智枢 AI 助手','设置']){
      const group = label === '选题采集' ? 'Market research' : null
      const navName = label === '设置' ? 'Account settings' : label === '草稿库' ? 'Content library' : group ?? tx(label)
      fireEvent.click(screen.getByRole('button',{name:navName}))
      if (group) fireEvent.click(screen.getByRole('radio',{name:tx(label)}))
      await waitFor(()=>expect(screen.getByRole('heading',{level:1})).toHaveTextContent(tx(label)));noChineseCopy()
    }
    expect(mvpApi.generate).not.toHaveBeenCalled()
    expect(screen.getByLabelText(tx('API 密钥'))).toHaveAttribute('type','password')
    await selectOption(screen.getByLabelText(tx('界面语言')),'简体中文')
    expect(screen.getByRole('heading',{level:1})).toHaveTextContent('设置')
  }, 15_000)
  it('uses shared light/dark tokens without changing content or channel configuration',async()=>{
    render(<AntdProvider><MvpApp/></AntdProvider>);await screen.findByText('Channel · model')
    fireEvent.change(screen.getByLabelText('创作主题'),{target:{value:'保留输入'}})
    fireEvent.click(screen.getByRole('button',{name:'账户设置'}))
    await selectOption(screen.getByLabelText('界面主题'),'深色')
    expect(document.documentElement.style.getPropertyValue('--studio-bg')).toBe('#192330')
    expect(localStorage.getItem('studio-theme')).toBe('dark')
    await selectOption(screen.getByLabelText('界面主题'),'浅色')
    expect(document.documentElement.style.getPropertyValue('--studio-bg')).toBe('#FFFFFF')
    fireEvent.click(screen.getByRole('button',{name:'内容创作'}))
    expect(screen.getByLabelText('创作主题')).toHaveValue('保留输入')
    expect(mvpApi.generate).not.toHaveBeenCalled()
  })
  it('keeps every registered UI translation nonempty and free of Chinese fallback',async()=>{
    await act(async()=>{await i18n.changeLanguage('en-US')})
    for(const [key,value] of Object.entries(en)){expect(value.trim(),key).not.toBe('');expect(tx(key),key).not.toMatch(/[\u4e00-\u9fff]/)}
  })
})
