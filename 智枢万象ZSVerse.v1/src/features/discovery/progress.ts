export const workflowStages = ['understanding', 'query', 'searching', 'discovering', 'deduping', 'analysing', 'done'] as const
export type WorkflowStage = typeof workflowStages[number]
export type StepState = 'pending' | 'running' | 'completed' | 'failed'
export type Progress = Record<WorkflowStage, StepState>
export interface ResearchProgressEvent { workflowId?: string; sessionId?: string; stage: string }
export const initialProgress = (): Progress => Object.fromEntries(workflowStages.map(stage => [stage, 'pending'])) as Progress
const eventStages: Record<string, WorkflowStage> = { understanding_topic: 'understanding', planning_queries: 'query', searching: 'searching', collecting_sources: 'discovering', deduplicating: 'deduping', analysing: 'analysing', completed: 'done' }
export function advanceProgress(current: Progress, event: string): Progress {
  if (Object.values(current).includes('failed') || current.done === 'completed') return current
  const next = { ...current }
  if (event === 'failed' || event === 'cancelled') {
    for (const stage of workflowStages) if (next[stage] === 'running') next[stage] = event === 'failed' ? 'failed' : 'pending'
    return next
  }
  const stage = eventStages[event]
  if (!stage || next[stage] === 'completed' || next[stage] === 'running') return current
  // Only an actually started step can complete. Skipped steps remain pending.
  for (const item of workflowStages) if (next[item] === 'running') next[item] = 'completed'
  next[stage] = stage === 'done' ? 'completed' : 'running'
  return next
}
