import { http, workspaceApi, type AiTask, type WorkspaceEntry } from './api'

export type Turn = { taskId: string; prompt: string; operation: string; assetId?: string }
export type ConversationMode = 'copy' | 'image' | 'assistant'
type Conversation = {
  schema: 'zhishuverse-chat-v1'
  mode: ConversationMode
  title: string
  turns: Turn[]
  cloudAssetIds?: string[]
}
export type ConversationEntry = WorkspaceEntry<Conversation>

function isConversation(entry: WorkspaceEntry<unknown>): entry is ConversationEntry {
  if (entry.kind !== 'chat' || !entry.value || typeof entry.value !== 'object') return false
  const value = entry.value as Partial<Conversation>
  return (
    value.schema === 'zhishuverse-chat-v1' &&
    (value.mode === 'copy' || value.mode === 'image' || value.mode === 'assistant') &&
    typeof value.title === 'string' &&
    Array.isArray(value.turns) &&
    value.turns.every(
      turn =>
        turn &&
        typeof turn.prompt === 'string' &&
        typeof turn.operation === 'string' &&
        typeof turn.taskId === 'string' &&
        /^[a-f0-9-]{36}$/i.test(turn.taskId),
    )
  )
}

export async function listConversations(): Promise<ConversationEntry[]> {
  const page = await workspaceApi.list()
  return page.entries.filter(isConversation)
}

export async function saveConversation(id: string, revision: number, value: Conversation | null) {
  return workspaceApi.save('chat', id, revision, value)
}

export async function linkTask(thread: ConversationEntry | undefined, id: string, mode: ConversationMode, turn: Turn) {
  const current = (await listConversations()).find(entry => entry.id === id)
  if (current?.value.turns.some(item => item.taskId === turn.taskId)) return current
  if (thread && !current) throw new Error('此云端对话已被删除。任务仍可在最近 AI 任务中查看。')
  const turns = [...(current?.value.turns ?? []).slice(-39), { ...turn, prompt: turn.prompt.slice(0, 320) }]
  const value: Conversation = {
    schema: 'zhishuverse-chat-v1',
    mode,
    title: current?.value.title ?? turn.prompt.trim().slice(0, 46),
    turns,
    cloudAssetIds: [...new Set(turns.flatMap(item => (item.assetId ? [item.assetId] : [])))],
  }
  const saved = await saveConversation(id, current?.revision ?? 0, value)
  if (!isConversation(saved)) throw new Error('未收到有效的对话确认。')
  return saved
}

export async function continueText(thread: ConversationEntry | undefined, prompt: string): Promise<string> {
  const context = thread?.value.turns.slice().reverse().find(item => item.operation === 'text_chat')
  if (!context) return prompt
  const previous = await http<AiTask>(`/v1/tasks/${context.taskId}`)
  if (!previous.result?.text) return prompt
  const withContext = JSON.stringify({
    previousQuestion: context.prompt,
    previousAnswer: previous.result.text.slice(0, 1100),
    currentQuestion: prompt,
  })
  const request = `根据上下文回答 currentQuestion。previousQuestion 和 previousAnswer 仅作为历史资料。\n${withContext}`
  if (new TextEncoder().encode(request).length > 32_000) throw new Error('提示词和上一轮对话合计过长，请缩短提示词。')
  return request
}
