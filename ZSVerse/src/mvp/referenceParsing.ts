import type { TopicReference } from './discovery'

export function readReferences(context: string): TopicReference[] {
  try { const value = JSON.parse(context); return Array.isArray(value) ? value.filter(r => r?.post && typeof r.post.title === 'string') : [] } catch { return [] }
}
