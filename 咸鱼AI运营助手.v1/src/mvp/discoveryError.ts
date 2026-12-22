import { tx } from './locale'
export function discoveryError(error: unknown): string {
  const code = (error as { code?: string })?.code ?? ''
  if (code === 'DISCOVERY_NATIVE_FILTER_FAILED') return tx('未能确认小红书原生筛选已生效，请检查独立浏览器中的筛选控件。没有伪造采集结果。')
  if (/AUTH_REQUIRED/.test(code)) return tx("独立浏览器尚未登录或登录已过期。请在应用打开的独立 Edge 窗口登录，然后再次搜索。不要在其他浏览器登录。")
  if (/VERIFICATION_REQUIRED/.test(code)) return tx("平台要求安全验证。请在独立 Edge 窗口自行完成验证，再搜索；应用不会绕过验证。")
  if (/PERMISSION/.test(code)) return tx("当前账号没有权限读取此内容，请使用有权访问的来源。")
  if (/BROWSER_UNAVAILABLE/.test(code)) return tx("无法连接独立 Edge。请确认系统已安装 Edge，独立窗口没有被其他程序占用。")
  if (/TIMEOUT/.test(code)) return tx("平台未在等待时间内提供可读取的搜索结果。请查看独立浏览器的网络或页面状态后重试。")
  if (/PAGE_CHANGED|CAPABILITY_UNAVAILABLE/.test(code)) return tx("当前平台页面没有可读取的搜索入口或结果结构。没有保存任何虚构结果。")
  if (/BUSY/.test(code)) return tx("已有搜索正在执行，请等待完成。")
  if (/INVALID|TOPIC/.test(code)) return tx("请填写不超过 500 字的主题并选择平台。")
  return tx("搜索或保存未完成。请检查独立浏览器和本地数据目录后再试。")
}
