export const AI_CHANNELS_CHANGED = 'ai-channels-changed'

// Refresh even after a failed test: its failure state was persisted by the backend.
export async function channelMutation<T>(operation: Promise<T>): Promise<T> {
  try { return await operation }
  finally { window.dispatchEvent(new Event(AI_CHANNELS_CHANGED)) }
}
