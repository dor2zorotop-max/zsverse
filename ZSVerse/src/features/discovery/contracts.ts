import type { ResearchTimeWindow, TargetPlatform } from '../../types'
export interface DiscoverySearchInput {
  source: 'auto' | 'xiaohongshu-qianfan' | 'xiaohongshu-public' | 'xianyu-public'
  topic: string
  platform: TargetPlatform
  timeWindow: ResearchTimeWindow
  category: string
}
export interface DiscoverySearchPost {
  title: string
  summary: string
  url: string | null
  source: string
  platform: TargetPlatform
  publishedAt: string | null
  retrievedAt: string
  metrics: { views: number | null; likes: number | null; comments: number | null; saves: number | null }
}
export interface DiscoverySearchOutput {
  posts: DiscoverySearchPost[]
  notices: string[]
  selectedSource: DiscoverySearchInput['source']
  researchFallback: boolean
  sourceError: unknown
  excludedUnknownTime: number
}
