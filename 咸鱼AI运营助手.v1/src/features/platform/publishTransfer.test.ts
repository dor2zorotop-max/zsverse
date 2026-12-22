import { afterEach, expect, it, vi } from 'vitest'
import { prepareTransfer } from './publishTransfer'
import { createPublishStorage } from '../../web/publishStorage'

afterEach(() => { vi.restoreAllMocks() })

it('preserves the selected cover, original images and final text for manual sharing', async () => {
  const preview = vi.fn(async (id: string) =>
    id === 'cover' ? 'data:image/png;base64,YQ==' : 'data:image/jpeg;base64,Yg==')
  const transfer = await prepareTransfer('Title', 'Body\n#tag', ['cover', 'second'], preview)
  expect(preview.mock.calls).toEqual([['cover', false], ['second', false]])
  expect(transfer.files.map(file => file.name)).toEqual(['01.png', '02.jpg'])
  expect(transfer.text).toBe('Body\n#tag')
  expect(transfer.title).toBe('Title')
})

it('rejects external image references instead of forwarding them', async () => {
  await expect(prepareTransfer('Title', 'Body', ['image'], async () => 'https://example.org/image'))
    .rejects.toThrow('Unsupported image format')
})

it.each([
  ['xianyu', 'https://www.goofish.com/publish'],
  ['douyin', 'https://creator.douyin.com/creator-micro/content/upload'],
  ['xiaohongshu', 'https://creator.xiaohongshu.com/publish/publish?target=image'],
] as const)('opens the official %s editor without draft or account data', async (platform, url) => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  await createPublishStorage().images.openPlatform(platform)
  expect(open).toHaveBeenCalledWith(url, '_blank', 'noopener,noreferrer')
})
