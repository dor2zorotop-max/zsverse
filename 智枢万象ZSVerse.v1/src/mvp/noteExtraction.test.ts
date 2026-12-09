import { afterEach, describe, expect, it, vi } from 'vitest'
import script from '../../src-tauri/src/discovery/note_page.js?raw'
const originalInnerText = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'innerText')
function read(html: string) {
  document.body.innerHTML = html
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
  Object.defineProperty(HTMLElement.prototype, 'innerText', { configurable: true, get() { return this.textContent } })
  return window.eval(script)
}
afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; if (originalInnerText) Object.defineProperty(HTMLElement.prototype, 'innerText', originalInnerText); else Reflect.deleteProperty(HTMLElement.prototype, 'innerText') })
describe('visible note extraction', () => {
  it('reads visible body, original title, tags and date without hidden body', () => {
    const result = read('<div class="note-container"><h1 id="detail-title">真实标题</h1><div style="display:none"><div id="detail-desc">隐藏正文</div></div><div id="detail-desc">实际可见内容<span class="tag">#APP定制</span></div><span class="date">2026-10-12</span></div>')
    expect(result).toMatchObject({state:'visible',title:'真实标题',body:'实际可见内容#APP定制',tags:['#APP定制'],publishedLabel:'2026-10-12'})
    expect(result.body).not.toContain('隐藏')
  })
  it('never invents a body for title-only or unreadable pages', () => {
    expect(read('<div class="note-container"><h1 id="detail-title">只有标题</h1></div>')).toMatchObject({state:'visible',title:'只有标题',body:''})
    expect(read('<div>未找到笔记</div>')).toMatchObject({state:'unreadable'})
  })
  it('stops at login, verification and permission boundaries', () => {
    expect(read('<div class="login-modal">扫码登录</div>').state).toBe('auth_required')
    expect(read('<div>请完成验证</div>').state).toBe('verification_required')
    expect(read('<div>权限不足</div>').state).toBe('permission_insufficient')
  })
})
