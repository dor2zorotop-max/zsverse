import type { Draft } from '../mvp/api'
import { AssistantView } from './AssistantView'
import { CopywritingView } from './CopywritingView'
import { ImageStudioView } from './ImageStudioView'

export function Studio({
  mode,
  platform,
  onUseDraft,
  naturalChat = false,
  initialTopic = '',
  displayName,
}: {
  initialTopic?: string
  mode: 'copy' | 'image'
  naturalChat?: boolean
  platform?: Draft['platform']
  onUseDraft: (value: Draft) => void
  displayName?: string
}) {
  if (naturalChat) return <AssistantView displayName={displayName} />
  if (mode === 'image') return <ImageStudioView />
  return <CopywritingView platform={platform} initialTopic={initialTopic} onUseDraft={onUseDraft} />
}
