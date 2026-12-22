import type { Platform } from './api'
export type DiscoveryTimeWindow = 1 | 3 | 7 | 15 | 30 | "2m" | "3m" | "4m" | "6m"
export type DiscoverySource = 'auto' | 'xiaohongshu-public' | 'xianyu-public'
export interface TopicReference { runId: string; postIndex: number; selectionId: string | null; post: DiscoveryPost }
export interface SavedDiscoveryPost { id: string; runId: string; postIndex?: number; topic?: string; post: DiscoveryPost; createdAt: string }
export interface DiscoveryRequest { source: DiscoverySource; topic: string; platform: Platform; timeWindow: `last_${number}_days` | `last_${number}_months` | 'last_24_hours'; category: string }
export interface DiscoveryPost { sourceSorts?: string[]; visibleTags?: string[]; title: string; summary: string; rawBody?: string | null; timeStatus?: 'within' | 'outside' | 'unknown' | null; url: string | null; source: string; platform: Platform; publishedAt: string | null; retrievedAt: string; publishedLabel?: string | null; metrics: { views: number | null; likes: number | null; comments: number | null; saves: number | null } }
export interface DiscoveryOutput { diagnostics?: {browser?:{rounds?:{sort:string;status:string;error?:string}[]}}; posts: DiscoveryPost[]; notices: string[]; selectedSource: string; researchFallback: boolean; sourceError?: { code: string; messageKey: string } | null; excludedUnknownTime: number }
