export type AppMode = 'development' | 'compatibility' | 'acceptance' | 'release-candidate' | 'production'
export function resolveAppMode(value: unknown, development: boolean): AppMode {
 if (value === 'development' && development) return 'development'
 if (value === 'compatibility' || value === 'acceptance' || value === 'production') return value
 return value == null && development ? 'development' : 'release-candidate'
}
export const APP_MODE = resolveAppMode(import.meta.env.VITE_APP_MODE, import.meta.env.DEV)
export const PERSONAL_API = APP_MODE === 'development' || APP_MODE === 'compatibility'
export const MODE_LABEL = {development:'开发模式', compatibility:'个人兼容模式', acceptance:'本地验收 · 测试模式', 'release-candidate':'发行候选', production:'生产模式'}[APP_MODE]
export const APP_VERSION = import.meta.env.VITE_APP_VERSION || 'v1.14.1-precloud-release'
