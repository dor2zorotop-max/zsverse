import type { RawMetrics } from '../../types'
export const socialMetricFields = ['impressions', 'views', 'likes', 'favorites', 'comments', 'inquiries', 'orders', 'revenue'] as const
export const blankMetrics: RawMetrics = { impressions: null, views: null, wants: null, likes: null, favorites: null, comments: null, inquiries: null, orders: null, revenue: null }
