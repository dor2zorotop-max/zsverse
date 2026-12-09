import { invoke } from '@tauri-apps/api/core'

export function validPostUrl(value: string | null): value is string {
  if (!value) return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && ['www.xiaohongshu.com', 'www.goofish.com', 'ark.xiaohongshu.com'].includes(url.hostname)
  } catch { return false }
}
export async function openPostUrl(url: string) {
  if (!validPostUrl(url)) throw new Error('暂无有效原文链接')
  await invoke<void>('mvp_open_discovery_url', { url })
}
export async function copyPostUrl(url: string) {
  if (!validPostUrl(url)) throw new Error('暂无有效原文链接')
  await navigator.clipboard.writeText(url)
}
