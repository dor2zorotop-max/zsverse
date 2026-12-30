import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { originalBlob, useSamples } from './samples'

const item = {
  id: 'fixture',
  category: 'beauty',
  thumbPath: 'thumbs/fixture.12345678.webp',
  originalPath: 'originals/beauty/fixture.abcdef01.jpg',
  ratio: '9:16',
  displayPromptZh: '展示词',
  displayPromptEn: 'Public prompt',
  prompt: ['旧词', 'Old prompt'],
}

afterEach(() => {
  vi.unstubAllGlobals()
})

it.each([false, true])('loads unique public thumbnails and fetches originals only on demand, desktop=%s', async native => {
  if (native) vi.stubGlobal('__TAURI_INTERNALS__', {})
  const base = native ? 'https://zhishuverse.cn/samples/' : '/samples/'
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ items: [
    item, item, { ...item, id: 'xiaohongshu-009-zs-coffee-morning-pour-poster' },
    { ...item, id: 'external', thumbPath: 'https://example.invalid/thumb.webp' },
  ] })).mockResolvedValueOnce(new Response('data', { headers: { 'Content-Type': 'image/jpeg' } }))
  vi.stubGlobal('fetch', fetcher)
  const { result } = renderHook(useSamples)
  await waitFor(() => expect(result.current).toHaveLength(7))
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(base + 'manifest.json', { credentials: 'omit', cache: 'no-store' })
  const sample = result.current[0]
  if (!sample) throw new Error("Expected a public sample")
  expect(sample).toMatchObject({ src: base + item.thumbPath, size: '864x1536', prompt: ['展示词', 'Public prompt'] })
  await originalBlob(sample)
  expect(fetcher).toHaveBeenLastCalledWith(base + item.originalPath, { credentials: 'omit' })
})

it('keeps all six local images when the manifest is unavailable', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  const { result } = renderHook(useSamples)
  await act(async () => {})
  expect(result.current).toHaveLength(6)
  expect(result.current.every(sample => sample.src.startsWith('/samples/sample-'))).toBe(true)
})
