// Non-secret request IDs only. This storage is never authority for identity, balance or prices.
function storageKey(scope: string, operation: string) {
 if (!/^[a-f0-9]{64}$/.test(scope)) throw new Error('测试会话标识无效，请重新连接。')
 return `billing-test-pending-v1:${scope}:${encodeURIComponent(operation)}`
}
export function pendingRequestKey(scope: string, operation: string): string {
 const name = storageKey(scope, operation)
 try {
  const old = localStorage.getItem(name)
  if (old && /^[a-f0-9-]{36}$/.test(old)) return old
  if (old) throw new Error('invalid pending record')
  const key = crypto.randomUUID()
  localStorage.setItem(name, key)
  return key
 } catch {
  throw new Error('无法保存待确认请求编号，本次未提交。请先检查原订单或任务记录。')
 }
}
export function confirmPendingRequest(scope: string, operation: string) {
 localStorage.removeItem(storageKey(scope, operation))
}
