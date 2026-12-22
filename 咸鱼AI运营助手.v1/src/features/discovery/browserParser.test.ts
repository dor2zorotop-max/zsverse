import script from '../../../src-tauri/src/discovery/search_page.js?raw'
import focusSearch from '../../../src-tauri/src/discovery/focus_search.js?raw'
import submitSearch from '../../../src-tauri/src/discovery/submit_search.js?raw'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const parse = () => {
  for (const element of document.querySelectorAll<HTMLElement>('*')) element.innerText = element.textContent ?? ''
  return window.eval(script) as { state: string; rows: Array<{ title: string; publishedAt: string | null; metrics: { likes: number | null; views: number | null } }> }
}
beforeEach(() => {
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
    if (getComputedStyle(this).display === 'none') return [] as unknown as DOMRectList
    for (let node: Element | null = this.parentElement; node; node = node.parentElement) {
      if (getComputedStyle(node).display === 'none') return [] as unknown as DOMRectList
    }
    return [{}] as unknown as DOMRectList
  })
})
afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks() })
it('locates the visible search submit control after input, never the AI or publish button', () => {
  document.body.innerHTML = '<div class="textarea-container"><textarea id="search-input-in-feeds"></textarea><button>发布</button><button class="wendian-btn">问点点</button><div class="submit-button-wrapper" style="display:none"></div><div class="submit-button-wrapper" id="actual-submit"></div></div>'
  const input = document.querySelector('textarea')!; input.value = 'APP定制'; input.focus()
  vi.spyOn(document.getElementById('actual-submit')!, 'getBoundingClientRect').mockReturnValue({ x: 300, y: 120, width: 32, height: 32 } as DOMRect)
  expect(window.eval(submitSearch)).toEqual({ x: 316, y: 136, query: 'APP定制' })
})
it('refuses to submit when no verified search control exists', () => {
  document.body.innerHTML = '<textarea id="search-input-in-feeds"></textarea><button>发布</button>'
  const input = document.querySelector('textarea')!; input.value = 'APP定制'; input.focus()
  expect(window.eval(submitSearch)).toBeNull()
})
it('focuses the authenticated textarea instead of the hidden legacy input or invisible duplicate', () => {
  document.body.innerHTML = '<div style="display:none"><input id="search-input"></div><textarea placeholder="搜索小红书" aria-hidden="true" style="opacity:0.00001"></textarea><textarea id="search-input-in-feeds" placeholder="我在小红书搞装修"></textarea>'
  expect(window.eval(focusSearch)).toBe(true)
  expect(document.activeElement).toBe(document.getElementById('search-input-in-feeds'))
  expect(parse().state).not.toBe('auth_required')
})
it('does not focus disabled or invisible search controls', () => {
  document.body.innerHTML = '<textarea id="search-disabled" disabled></textarea><textarea id="search-invisible" style="opacity:0.00001"></textarea>'
  expect(window.eval(focusSearch)).toBe(false)
})
it('reads the observed search card time label and ignores hidden dates', () => {
  document.body.innerHTML = '<section class="note-item"><a class="title" href="https://www.xiaohongshu.com/search_result/abc">真实标题</a><span class="date" style="display:none">2000-01-01</span><span class="time">2天前</span></section>'
  expect(parse().rows[0]).toMatchObject({ publishedAt: null, publishedLabel: '2天前' })
})
it('reads dated metadata and actual body without turning title text into a publication date or summary',()=>{
  document.body.innerHTML='<section class="note-item"><a class="title" href="https://www.xiaohongshu.com/explore/abc">9月发布需求</a><span class="date">杭州</span><span class="time">09-17</span><div class="note-desc">真实摘要</div><div class="note-content">原始正文</div></section>'
  expect(parse().rows[0]).toMatchObject({publishedLabel:'09-17',summary:'真实摘要',rawBody:'原始正文'})
  document.body.innerHTML='<section class="note-item"><a class="title" href="https://www.xiaohongshu.com/explore/abc">9月发布需求</a><div class="author-wrapper"><span>作者</span><span>10月8日</span></div></section>'
  expect(parse().rows[0]).toMatchObject({publishedLabel:'10月8日',summary:'',rawBody:null})
  document.body.innerHTML='<section class="note-item"><a class="title" href="https://www.xiaohongshu.com/explore/abc">9月发布需求</a></section>'
  expect(parse().rows[0]).toMatchObject({publishedLabel:null,summary:''})
})
it('recognizes the real logged-out search placeholder even when home-feed cards exist', () => {
  document.body.innerHTML = '<input id="search-input" placeholder="登录探索更多内容"><section class="note-item"><a class="title" href="https://www.xiaohongshu.com/explore/abc">首页推荐</a></section>'
  expect(parse().state).toBe('auth_required')
})
it('recognizes the real public page login button when the search control is hidden', () => {
  document.body.innerHTML = '<button>登录</button><input id="search-input" placeholder="我在小红书搞装修" style="display:none"><section class="note-item"><a class="title" href="https://www.xiaohongshu.com/explore/abc">首页推荐</a></section>'
  expect(parse().state).toBe('auth_required')
})
it('reads only visible note fields and keeps absent metrics and dates unknown', () => {
  document.body.innerHTML = '<section class="note-item"><a class="title" href="https://www.xiaohongshu.com/explore/abc">真实标题</a><span class="like-wrapper"><span class="count">1.2万</span></span></section>'
  const result = parse()
  expect(result.state).toBe('results')
  expect(result.rows[0]).toMatchObject({ title: '真实标题', publishedAt: null, metrics: { likes: 12000, views: null } })
})
it('never parses a user profile link as a post', () => {
  document.body.innerHTML = '<section class="note-item"><a class="title" href="https://www.xiaohongshu.com/user/profile/abc">作者</a></section>'
  expect(parse().rows).toEqual([])
})
it('reports explicit no-results and never treats recommended home-feed posts as search completion', () => {
  document.body.textContent = '没有找到相关结果'
  expect(parse().state).toBe('empty')
})

it('extracts every loaded card beyond 40 and reports missing-field observations without inventing results',()=>{
 document.body.innerHTML=Array.from({length:65},(_,i)=>`<section class="note-item"><a class="title" href="https://www.xiaohongshu.com/explore/n${i}">真实帖子${i}</a><span class="time">3天前</span></section>`).join('')+'<section class="note-item">缺少标题链接</section>'
 const result=parse();expect(result.rows).toHaveLength(65);expect(result).toMatchObject({cardCount:66});expect(result.rows[64]).toMatchObject({title:'真实帖子64',publishedLabel:'3天前',publishedAt:null})
})

it('prefers the observed active search layer when duplicate inputs overlap',()=>{
 document.body.innerHTML='<textarea placeholder="搜索小红书"></textarea><textarea id="search-input-in-feeds"></textarea>'
 expect(window.eval(focusSearch)).toBe(true);expect(document.activeElement?.id).toBe('search-input-in-feeds')
})
