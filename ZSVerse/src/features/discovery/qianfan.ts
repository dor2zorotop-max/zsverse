export const QIANFAN_LOGIN_URL = 'https://customer.xiaohongshu.com/login?service=https://ark.xiaohongshu.com/ark?from=xhsbusiness'
export const QIANFAN_APP_ORIGIN = 'https://ark.xiaohongshu.com/'
export const QIANFAN_LOGIN_HOST = 'customer.xiaohongshu.com'
export const QIANFAN_APP_HOST = 'ark.xiaohongshu.com'

export type QianfanAuthState = 'redirecting' | 'auth_required' | 'authenticated' | 'login_cancelled' | 'permission_insufficient' | 'invalid_host'
export type QianfanCapabilityStatus = 'VERIFIED_BROWSER_READONLY' | 'FEATURE_UNAVAILABLE' | 'CONTRACT_UNKNOWN'
export type QianfanCapability = { key: string; status: QianfanCapabilityStatus; surface: string; observedFields: string[] }

/** Fields observed in the authenticated Qianfan UI; this is not an API contract. */
export const QIANFAN_OBSERVED_CAPABILITIES: QianfanCapability[] = [
  { key: 'insights', status: 'VERIFIED_BROWSER_READONLY', surface: '买点洞察', observedFields: ['站内买点', '需求人数', '具体场景', '人群画像', '关联卖点'] },
  { key: 'trend_and_hot_words', status: 'VERIFIED_BROWSER_READONLY', surface: '商品机会 / 热搜词', observedFields: ['热门趋势', '热门搜索榜', '热搜词', '蓝海词', '飙升词'] },
  { key: 'keyword_trends', status: 'VERIFIED_BROWSER_READONLY', surface: '热搜词', observedFields: ['搜索热度', '成交指数', '搜索曝光', '近7日新发笔记', '近7日曝光笔记'] },
  { key: 'post_list', status: 'VERIFIED_BROWSER_READONLY', surface: '笔记管理', observedFields: ['笔记标题', '发布时间', '笔记阅读数', '笔记支付金额', '笔记支付订单数', '发布状态'] },
  { key: 'account_and_work_data', status: 'VERIFIED_BROWSER_READONLY', surface: '首页工作台 / 笔记管理', observedFields: ['店铺名称', '店铺分', '已发布笔记', '分页列表'] },
  { key: 'exposure_and_browse_metrics', status: 'VERIFIED_BROWSER_READONLY', surface: '首页工作台 / 笔记管理', observedFields: ['商品访问量', '店铺页访问量', '笔记阅读数', '近7日笔记搜索曝光'] },
  { key: 'time_filter', status: 'VERIFIED_BROWSER_READONLY', surface: '首页工作台 / 笔记管理', observedFields: ['实时', '近1日', '近7日', '近30日', '发布时间开始/结束'] },
  { key: 'industry_category_filter', status: 'VERIFIED_BROWSER_READONLY', surface: '商品机会 / 热搜词', observedFields: ['商品类目', '搜索人群', '搜索词类型', '关联店内商品'] },
  { key: 'related_post_search', status: 'FEATURE_UNAVAILABLE', surface: '商品机会 / 热搜词', observedFields: [] },
  { key: 'like_save_comment_metrics', status: 'FEATURE_UNAVAILABLE', surface: '笔记管理', observedFields: [] },
  { key: 'stable_api', status: 'CONTRACT_UNKNOWN', surface: '当前页面未提供可验证的公开契约', observedFields: [] },
]

export function classifyQianfanPage(input: { url: string; authenticatedMarker?: boolean; loginCancelled?: boolean; permissionDenied?: boolean }): QianfanAuthState {
  let parsed: URL
  try { parsed = new URL(input.url) } catch { return 'invalid_host' }
  if (![QIANFAN_LOGIN_HOST, QIANFAN_APP_HOST].includes(parsed.hostname.toLowerCase())) return 'invalid_host'
  if (input.loginCancelled) return 'login_cancelled'
  if (input.permissionDenied) return 'permission_insufficient'
  if (parsed.hostname.toLowerCase() === QIANFAN_APP_HOST && input.authenticatedMarker) return 'authenticated'
  return parsed.hostname.toLowerCase() === QIANFAN_LOGIN_HOST ? 'redirecting' : 'auth_required'
}

