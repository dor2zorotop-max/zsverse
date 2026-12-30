import { strToU8, zipSync } from 'fflate'
import { invoke } from '@tauri-apps/api/core'
import type { Platform } from './api'
import { imageData, type PublishTransfer } from './publishTransfer'
import bridge from './creatorBridge.js?raw'
import fill from './creatorFill.js?raw'
import worker from './creatorWorker.js?raw'

export function extensionArchive() {
  const manifest = {
    manifest_version: 3,
    name: 'ZSVerse 图文预填',
    version: '1.0.1',
    permissions: ['scripting'],
    host_permissions: ['https://creator.xiaohongshu.com/*', 'https://creator.douyin.com/*', 'https://www.goofish.com/*'],
    background: { service_worker: 'worker.js' },
    content_scripts: [{ matches: ['https://zhishuverse.cn/app/*'], js: ['bridge.js'], run_at: 'document_end' }],
  }
  return zipSync({
    'manifest.json': new Uint8Array(strToU8(JSON.stringify(manifest, null, 2))),
    'bridge.js': new Uint8Array(strToU8(bridge)),
    'worker.js': new Uint8Array(strToU8(fill + '\n' + worker)),
  })
}

export function downloadCreatorExtension() {
  const bytes = new Uint8Array(extensionArchive())
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'ZSVerse-creator-1.0.1.zip'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

export async function prefillCreator(platform: Platform, transfer: PublishTransfer, price: string, desktop: boolean) {
  const { title, text, files } = transfer
  // Leave room for base64 expansion, JSON and field data in the 64 MiB message.
  if (files.reduce((bytes, file) => bytes + file.size, 0) > 47 * 1024 * 1024) {
    throw new Error('预填图片合计超过 47 MiB，请从发布包手动上传。')
  }
  const draft = {
    title,
    text: desktop && text.startsWith(title + '\n\n') ? text.slice(title.length + 2) : text,
    price: platform === 'xianyu' ? price.trim() : '',
    images: await Promise.all(files.map(imageData)),
  }
  if (desktop) {
    await invoke('prefill_publish_platform', { platform, draft })
    return
  }
  const id = crypto.randomUUID()
  return new Promise<boolean>(resolve => {
    const timeout = setTimeout(() => finish(false), 95000)
    function finish(success: boolean) {
      clearTimeout(timeout)
      window.removeEventListener('message', receive)
      resolve(success)
    }
    function receive(event: MessageEvent) {
      if (event.source === window && event.origin === location.origin &&
          event.data?.type === 'zsverse:result' && event.data.id === id) finish(event.data.result === true)
    }
    window.addEventListener('message', receive)
    window.postMessage({ type: 'zsverse:prefill', id, platform, draft }, location.origin)
  })
}
