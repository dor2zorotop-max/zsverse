import { strFromU8, unzipSync } from 'fflate'
import { afterEach, expect, it, vi } from 'vitest'
import { extensionArchive } from './creatorHandoff'
import script from './creatorFill.js?raw'

const draft = { title: '夏天', text: '第一行\n第二行', price: '32', images: ['data:image/png;base64,YQ==', 'data:image/jpeg;base64,Yg=='] }
function run(url: string, origin?: string) {
  const fill = new Function('location', script + '\nreturn fillCreatorDraft')(new URL(url))
  return fill(draft, origin)
}
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  document.body.replaceChildren()
})

it.each(['https://www.goofish.com/publish', 'https://creator.douyin.com/creator-micro/content/upload',
  'https://creator.xiaohongshu.com/publish/publish?target=image'])('fills empty fields and files in order without publishing on %s', async url => {
  vi.useFakeTimers()
  document.body.innerHTML = '<input name="title"><textarea name="description"></textarea><input name="price"><input type="file" accept="image/*" multiple><button>发布</button>'
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([new DOMRect()] as unknown as DOMRectList)
  const files: File[] = []
  vi.stubGlobal('DataTransfer', class { files = files; items = { add: (file: File) => files.push(file) } })
  Object.defineProperty(document.querySelector('[type=file]'), 'files', { value: [], writable: true })
  const click = vi.fn()
  document.querySelector('button')!.onclick = click
  expect(await run(url)).toBe(true)
  expect(document.querySelector('input')!.value).toBe(draft.title)
  expect(document.querySelector('textarea')!.value).toBe(draft.text)
  expect(files.map(file => file.type)).toEqual(['image/png', 'image/jpeg'])
  expect(click).not.toHaveBeenCalled()
  const second = run(url)
  await vi.advanceTimersByTimeAsync(31000)
  expect(await second).toBe(false)
  expect(files).toHaveLength(2)
})

it('rejects redirects, unrelated pages and a different creator origin', async () => {
  expect(await run('https://www.goofish.com/login')).toBeNull()
  expect(await run('https://www.goofish.com.evil.test/publish')).toBeNull()
  expect(await run('https://www.goofish.com/publish', 'https://creator.douyin.com')).toBeNull()
})

it('packages the extension with local scripts and creator-only access', () => {
  const contents = unzipSync(extensionArchive())
  const manifest = JSON.parse(strFromU8(contents['manifest.json']!))
  expect(manifest.permissions).toEqual(['scripting'])
  expect(manifest.host_permissions).toHaveLength(3)
  expect(manifest.content_scripts[0].matches).toEqual(['https://zhishuverse.cn/app/*'])
  expect(() => new Function(strFromU8(contents['worker.js']!))).not.toThrow()
  expect(() => new Function(strFromU8(contents['bridge.js']!))).not.toThrow()
})
