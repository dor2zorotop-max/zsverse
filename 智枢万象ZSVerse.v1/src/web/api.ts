import type { Draft } from '../mvp/api'
import type { Template } from '../mvp/libraryApi'
import type { Snapshot, Task } from '../features/billing/wallet'
import type { AvatarImage } from '../features/billing/AccountAvatar'
import type { PhoneAction, PhoneChallenge, PhoneProof } from '../features/billing/PhoneCodeForm'
import { readLanguage, type LanguageService, type Translation } from './siteLocale'

export interface Account {
  id: string
  email: string
  displayName: string
  role: string
  mustChangePassword: boolean
}

export interface Session {
  token: string
  user: Account
  remembered?: boolean
}

export interface Asset {
  id: string
  name: string
  contentType: string
  sizeBytes: number
  createdAt: string
}

export type WorkspaceKind = 'draft' | 'template' | 'image' | 'chat' | 'analytics'
export interface WorkspaceEntry<T> {
  kind: WorkspaceKind
  id: string
  revision: number
  value: T
  updatedAt: string
}

type Post = Pick<Draft, 'title' | 'body' | 'tags' | 'sellingPoints' | 'imageSuggestion' | 'titleOptions'>
type TaskImage = { format: string; base64: string }
export type AiTask = Omit<Task, 'result'> & {
  result?: NonNullable<Task['result']> & { posts?: Post[]; images?: TaskImage[] }
}

const explanations: Record<string, Translation> = {
  unauthorized: ['邮箱、密码或登录状态无效。','Check your email and password or sign in again.'],
  forbidden: ['当前账户没有此操作的权限。','Your account cannot perform this action.'],
  password_change_required: ['请先在账户设置中修改临时密码。','Change your temporary password in account settings first.'],
  conflict: ['记录已变化，或使用了相同的请求编号。请刷新后核对。','Refresh and check the record before trying again.'],
  invalid_request: ['提交内容不符合服务要求，请检查字段。','Check the information you entered and try again.'],
  not_found: ['记录不存在或你没有查看权限。','The record is missing or you do not have access to it.'],
  temporarily_unavailable: ['服务暂不可用，请稍后刷新。','The service is temporarily unavailable. Try again later.'],
  rate_limited: ['请求过于频繁，请稍后再试。','Too many requests. Try again later.'],
  provider_unavailable: ['当前 AI 服务不可用，请查看任务记录。','AI service is unavailable. Check the task history.'],
  insufficient_credits: ['可用 Credits 不足，请先查看钱包。','You are low on credits. Check your wallet.'],
  budget_exceeded: ['当前用量已达到服务上限。','You have reached the usage limit.'],
  invalid_transition: ['该记录的状态已变化，请刷新。','The record status changed. Refresh to see the current status.'],
}
const copy = ([zh,en]: Translation) => readLanguage()==='zh-CN' ? zh : en

const sessionKey = 'zsverse-web-session'
const rememberedAccountKey = 'zsverse-remembered-account'
const rememberedSessionKey = 'zsverse-remembered-session'
let currentToken = sessionStorage.getItem(sessionKey) ?? ''
let identityRevision = 0
export const hasWebSession = () => Boolean(currentToken || localStorage.getItem(rememberedSessionKey))
export const rememberedEmail = () => localStorage.getItem(rememberedAccountKey) ?? ''
export function setRememberedEmail(email: string) {
  if (email) localStorage.setItem(rememberedAccountKey, email)
  else localStorage.removeItem(rememberedAccountKey)
}
type WorkspaceValue = Draft | Template | Record<string, unknown> | null
type WorkspacePage = { entries: WorkspaceEntry<WorkspaceValue>[] }
type WorkspaceChanges = WorkspacePage & { cursor: string; hasMore: boolean }
let workspaceCache = { cursor: '0', entries: new Map<string, WorkspaceEntry<WorkspaceValue>>() }
let workspaceRequest: Promise<{entries: WorkspaceEntry<WorkspaceValue>[]; incompatibleCount: number}> | undefined

export function setSessionToken(token: string, remembered = false) {
  identityRevision++
  workspaceCache = { cursor: '0', entries: new Map() }
  workspaceRequest = undefined
  currentToken = token
  if (token) sessionStorage.setItem(sessionKey, token)
  else sessionStorage.removeItem(sessionKey)
  if (remembered) localStorage.setItem(rememberedSessionKey, crypto.randomUUID())
  else localStorage.removeItem(rememberedSessionKey)
}

window.addEventListener('storage', event => {
  if (event.key === rememberedSessionKey && !currentToken) {
    identityRevision++
    location.reload()
  }
})

async function send(path: string, options?: RequestInit): Promise<Response> {
  if (!path.startsWith('/v1/')) throw new Error(copy(['不支持的请求路径。','This request path is unsupported.']))
  const headers = new Headers(options?.headers)
  headers.set('X-ZSVerse-Web-Session', '1')
  const token = currentToken
  const revision = identityRevision
  if (token) headers.set('Authorization', `Bearer ${token}`)
  let response: Response
  try {
    response = await fetch(path, { ...options, headers, credentials: 'same-origin', cache: 'no-store', redirect: 'error' })
  } catch {
    throw new Error(copy(['连接未完成。提交操作请先检查记录再重试。','The connection failed. Check the record before trying again.']))
  }
  if (revision !== identityRevision) throw new Error(copy(['账户已切换，请重新操作。','The account changed. Try again.']))
  if (!response.ok) {
    const body = await response.json().catch(() => null) as {code?: string} | null
    const explanation = body?.code ? explanations[body.code] : undefined
    const message = copy(explanation ?? [`操作未完成（HTTP ${response.status}），请查看记录或重试查询。`, `The request failed (HTTP ${response.status}). Check the record or refresh.`])
    throw new WebApiError(message, response.status)
  }
  return response
}

export class WebApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export async function http<T>(path: string, options?: RequestInit): Promise<T> {
  try {
    const response = await send(path, options)
    return await response.json() as T
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error(copy(['未收到有效的服务响应。','The service returned an invalid response.']))
    throw error
  }
}
export function post<T>(path: string, body: unknown): Promise<T> {
  return http(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
}

function sortJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJson)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, entry]) => [key, sortJson(entry)]))
  }
  return value
}

export async function createTask(operation: string, payload: Record<string, unknown>, idempotencyKey: string) {
  const serialized = JSON.stringify(sortJson(payload))
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serialized))
  const payloadSha256 = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
  return post<AiTask>('/v1/tasks', {operation, idempotencyKey, payloadSha256, payload})
}

export const webLanguageService: LanguageService = {
  load: () => http('/v1/account/language'),
  save: (accountId,language) => http('/v1/account/language', {method:'PUT',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({accountId,language})}),
}

export const accountApi = {
  login: (email: string, password: string, rememberMe: boolean) => post<Session>('/v1/auth/login', {email, password, rememberMe}),
  register: (email: string, password: string, captcha?:{ticket:string;randstr:string}) => post<Account>('/v1/auth/register', {email, password,captcha}),
  logout: () => post<{ok: boolean}>('/v1/auth/logout', {}),
  profile: () => http<Account>('/v1/me'),
  avatar: () => http<AvatarImage>('/v1/account/avatar'),
  emailStatus: async () => {
    try { return await http<{enabled:boolean;zh?:boolean;en?:boolean}>('/v1/auth/email/status') }
    catch (error) {
      if (error instanceof WebApiError && error.status===404) return {enabled:false}
      throw error
    }
  },
  requestEmailVerification: (language:string) => post<{accepted:boolean;challengeId:string}>('/v1/auth/email/verify/start',{language}),
  requestEmailReset: (email:string,language:string) => post<{accepted:boolean;challengeId:string}>('/v1/auth/email/reset/start',{email,language}),
  finishEmailVerification: (token:string) => post<{ok:boolean}>('/v1/auth/email/verify/finish',{token}),
  finishEmailReset: (token:string,password:string) => post<{ok:boolean}>('/v1/auth/email/reset/finish',{token,password}),
  phoneStatus: async () => {
    try { return await http<{enabled:boolean}>('/v1/auth/phone/status') }
    catch (error) {
      if (error instanceof WebApiError && error.status===404) return {enabled:false}
      throw error
    }
  },
  phone: () => http<{phone:string|null}>('/v1/account/phone'),
  startPhone: (phone:string, action:PhoneAction|'bind'='login') => post<PhoneChallenge>(
    action==='bind'?'/v1/account/phone/start':action==='login'?'/v1/auth/phone/start':'/v1/auth/phone/'+action+'/start',{phone},
  ),
  verifyPhone: (proof:PhoneProof, rememberMe:boolean) => post<Session>('/v1/auth/phone/finish',{...proof,rememberMe}),
  registerPhone: (proof:PhoneProof, rememberMe:boolean) => post<Session>('/v1/auth/phone/register/finish',{...proof,rememberMe}),
  resetPhone: (proof:PhoneProof) => post<{ok:boolean}>('/v1/auth/phone/reset/finish',proof),
  bindPhone: (proof:PhoneProof) => post<{phone:string}>('/v1/account/phone/finish',proof),
  updateAvatar: (png: string | null) => http<AvatarImage>('/v1/account/avatar', {
    method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({png}),
  }),
  wallet: () => http<Omit<Snapshot, 'status' | 'testMode' | 'requestScope'> & {userId:string}>('/v1/account/wallet'),
  displayName: (displayName: string) => post('/v1/account/profile', {displayName}),
  changePassword: (currentPassword: string, newPassword: string) => post('/v1/account/password', {currentPassword, newPassword}),
}

function knownWorkspaceShape(entry: WorkspaceEntry<unknown>): boolean {
  if (!entry || typeof entry.id !== 'string' || !Number.isSafeInteger(entry.revision) || entry.revision < 1) return false
  if (entry.value === null) return true
  if (entry.kind !== 'draft' && entry.kind !== 'template') return true
  const value = entry.value as Record<string, unknown> | null
  if (!value || typeof value !== 'object' || value.id !== entry.id ||
      (value.platform !== 'xianyu' && value.platform !== 'xiaohongshu')) return false
  const fields = ['title', 'body', 'tags', 'imageSuggestion']
  if (entry.kind === 'template') fields.push('name', 'category')
  else fields.push('topic', 'sellingPoints', 'createdAt', 'updatedAt')
  if (!fields.every(key => typeof value[key] === 'string')) return false
  if (value.referenceContext !== undefined && typeof value.referenceContext !== 'string') return false
  if (value.cloudAssetIds !== undefined && (!Array.isArray(value.cloudAssetIds) ||
      !value.cloudAssetIds.every(id=>typeof id==='string'))) return false
  if (value.titleOptions !== undefined && (!Array.isArray(value.titleOptions) ||
      !value.titleOptions.every(option => typeof option === 'string'))) return false
  return value.referenceImages === undefined || (Array.isArray(value.referenceImages) &&
    value.referenceImages.every(image => image && typeof image.id === 'string' &&
      ['product','service','reference'].includes(image.purpose)))
}

function workspaceListResult(page: WorkspacePage) {
  if (!Array.isArray(page.entries)) throw new Error('云端工作区返回格式不受支持。')
  const entries = page.entries.filter(knownWorkspaceShape)
  return {entries, incompatibleCount:page.entries.length-entries.length}
}

async function pullWorkspace(cache: typeof workspaceCache) {
  const entries = new Map(cache.entries)
  let cursor = cache.cursor
  try {
    for (let pages = 0; pages < 30; pages++) {
      const page = await http<WorkspaceChanges>(`/v1/workspace/changes?after=${cursor}`)
      if (!Array.isArray(page.entries) || !/^\d+$/.test(page.cursor) ||
          BigInt(page.cursor) < BigInt(cursor) || (page.hasMore && page.cursor === cursor)) {
        throw new Error('云端工作区返回了无效的同步游标。')
      }
      for (const row of page.entries) entries.set(`${row.kind}:${row.id}`, row)
      cursor = page.cursor
      if (!page.hasMore) {
        cache.cursor = cursor
        cache.entries = entries
        return workspaceListResult({entries:[...entries.values()].sort((l,r)=>r.updatedAt.localeCompare(l.updatedAt))})
      }
    }
    throw new Error('同步中有新的云端变更，请刷新。')
  } catch (error) {
    if (!(error instanceof WebApiError) || ![404,405].includes(error.status)) throw error
    return workspaceListResult(await http<WorkspacePage>('/v1/workspace'))
  }
}

export const workspaceApi = {
  list: () => {
    if (workspaceRequest) return workspaceRequest
    const request = pullWorkspace(workspaceCache).finally(()=>{
      if (workspaceRequest === request) workspaceRequest = undefined
    })
    workspaceRequest = request
    return request
  },
  saveBatch: async (entries: {kind: WorkspaceKind; id: string; baseRevision: number; value: WorkspaceValue}[]) => {
    const saved = await post<WorkspacePage>('/v1/workspace/batch', {entries})
    await workspaceRequest?.catch(()=>undefined)
    return saved
  },
  save: async <T>(kind: WorkspaceKind, id: string, baseRevision: number, value: T) => {
    const saved = await http<WorkspaceEntry<T>>(`/v1/workspace/${kind}/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({baseRevision, value}),
    })
    await workspaceRequest?.catch(()=>undefined)
    return saved
  },
}

export const assetsApi = {
  list: async () => {
    const {entries} = await http<{entries: Asset[]}>('/v1/assets')
    return {entries:entries.map(displayAssetName)}
  },
  read: async (id: string, signal?: AbortSignal) => (await send(`/v1/assets/${encodeURIComponent(id)}`, {signal})).blob(),
  upload: async (data: Blob, name: string) => displayAssetName(await http<Asset>('/v1/assets', {
    method: 'POST',
    headers: {'Content-Type': data.type, 'X-Asset-Name': encodeURIComponent(name)},
    body: data,
  })),
  remove: async (id: string) => { await send(`/v1/assets/${encodeURIComponent(id)}`, {method: 'DELETE'}) },
}

function displayAssetName(asset: Asset): Asset {
  try { return {...asset,name:decodeURIComponent(asset.name)} } catch { return asset }
}

export function openPlatformUrl(input: string): Promise<void> {
  const url = new URL(input)
  const allowed = ['xiaohongshu.com', 'goofish.com', 'xhslink.com']
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !allowed.some(domain => url.hostname === domain || url.hostname.endsWith(`.${domain}`))) {
    throw new Error('只允许打开闲鱼或小红书官方 HTTPS 链接。')
  }
  window.open(url.href, '_blank', 'noopener,noreferrer')
  return Promise.resolve()
}

export function downloadFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name.replace(/[\\/:*?"<>|]/g, '_')
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
