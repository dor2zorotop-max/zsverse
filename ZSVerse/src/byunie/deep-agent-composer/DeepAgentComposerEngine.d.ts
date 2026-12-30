import type { MotionOptions, MotionController } from "../motion-runtime";
export type DeepAgentComposerOptions = MotionOptions & {
  text: string
  placeholder: string
  maxLength: number
  sendDisabled: boolean
  busy: boolean
  models: string[]
  selectedModel: string
  efforts: { id: string; label: string }[]
  value: string
  onValueChange: (value: string) => void
  onModelChange: (model: string) => void
  onTextChange: (text: string) => void
  onSubmit: () => void
  onStop?: () => void
  onFiles: (files: FileList) => void
  pickFile?: () => void
}
export function mountDeepAgentComposer(target: HTMLElement, options?: DeepAgentComposerOptions): Omit<MotionController, "update"> & { update(options: DeepAgentComposerOptions): void };
