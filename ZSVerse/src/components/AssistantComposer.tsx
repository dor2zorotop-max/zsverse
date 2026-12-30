import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUp, FileText, Image as ImageIcon, Paperclip, Plus, Square, X } from 'lucide-react'
import type { useTaskModel } from '../features/billing/TaskModel'
import { useSiteLanguage } from '../web/siteLocale'
import { UploadTray } from '../byunie/upload-tile/UploadTray'
import './assistant-composer.css'

export type ComposerAttachment = {
  id: string
  name: string
  kind: 'image' | 'document' | 'file'
  previewUrl?: string
  sizeBytes?: number
}

export type AssistantMode = 'auto' | 'chat' | 'text' | 'vision' | 'edit'

type Props = {
  mode?: AssistantMode
  onModeChange?: (mode: AssistantMode) => void
  hasImage?: boolean
  model: ReturnType<typeof useTaskModel>['composerModel']
  text: string
  placeholder: string
  inputAriaLabel?: string
  submitLabel?: string
  submitType?: 'button' | 'submit'
  attachLabel?: string
  maxLength: number
  sendDisabled: boolean
  busy: boolean
  onTextChange: (text: string) => void
  onSubmit: () => void
  onStop?: () => void
  onFiles: (files: FileList | File[]) => void
  pickFile?: () => void
  attachments?: ComposerAttachment[]
  maxAttachments?: number
  onRemoveAttachment?: (id: string) => void
  accept?: string
  multiple?: boolean
  extraTools?: ReactNode
  chat?: boolean
}

// Keep exported helper for callers/tests; native React composer is always supported without Shadow DOM IME issues.
export function supportsComposer() {
  return true
}

export function AssistantComposer({
  mode,
  onModeChange,
  hasImage,
  model,
  text,
  placeholder,
  inputAriaLabel,
  submitLabel,
  submitType = 'button',
  attachLabel: customAttachLabel,
  maxLength,
  sendDisabled,
  busy,
  onTextChange,
  onSubmit,
  onStop,
  onFiles,
  pickFile,
  attachments,
  maxAttachments = 15,
  onRemoveAttachment,
  accept,
  multiple = true,
  extraTools,
  chat = false,
}: Props) {
  const { copy } = useSiteLanguage()
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const isComposingRef = useRef(false)
  const onTextChangeRef = useRef(onTextChange)
  onTextChangeRef.current = onTextChange
  const onSubmitRef = useRef(onSubmit)
  onSubmitRef.current = onSubmit
  const onFilesRef = useRef(onFiles)
  onFilesRef.current = onFiles

  const [localText, setLocalText] = useState(text)
  const [syncedText, setSyncedText] = useState(text)
  const [dragOver, setDragOver] = useState(false)

  // Synchronously reconcile external text resets (e.g. chat switch / post-send clear) without ever interrupting active IME composition.
  if (!isComposingRef.current && text !== syncedText) {
    setSyncedText(text)
    setLocalText(text)
  }

  // Smooth auto-height without triggering scrollbars unless exceeding max-height.
  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    const nextHeight = Math.min(220, Math.max(54, el.scrollHeight))
    el.style.height = `${nextHeight}px`
  }, [localText])

  const send = () => {
    if (isComposingRef.current) return
    if (!busy && !sendDisabled) onSubmitRef.current()
  }

  const attachmentList = attachments ?? []
  const atLimit = attachmentList.length >= maxAttachments
  const attachLabel = customAttachLabel ?? (pickFile ? copy(['上传参考图', 'Upload reference']) : copy(['添加附件', 'Attach files']))
  const sendLabel = onStop ? copy(['停止', 'Stop']) : (submitLabel ?? copy(['发送', 'Send']))

  return (
    <div
      className={`zs-native-composer chat-composer${dragOver ? ' is-drag-over' : ''}`}
      onDragOver={event => {
        if (event.dataTransfer?.types?.includes('Files')) {
          event.preventDefault()
          if (!dragOver) setDragOver(true)
        }
      }}
      onDragLeave={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDragOver(false)
        }
      }}
      onDrop={event => {
        setDragOver(false)
        const files = event.dataTransfer?.files
        if (files && files.length > 0) {
          event.preventDefault()
          if (!busy) onFilesRef.current(files)
        }
      }}
    >
      {attachmentList.length > 0 && (
        <div className="zs-composer-attachments" role="list" aria-label={copy(['已添加附件', 'Attached files'])}>
          {onRemoveAttachment && typeof CanvasRenderingContext2D !== 'undefined' ? (
            <div className="zs-chat-tray" inert={busy}>
              <UploadTray
                locale={copy(['zh', 'en']) as 'zh' | 'en'}
                size={62}
                files={attachmentList.map(item => ({
                  id: item.id, name: item.name, uri: item.previewUrl, size: item.sizeBytes ?? 0,
                }))}
                upload={async (file, progress, signal) => {
                  if (file.uri) {
                    const image = new Image()
                    image.src = file.uri
                    await image.decode()
                  }
                  if (!signal.aborted) progress(1)
                }}
                onRemove={file => { if (file.id) onRemoveAttachment?.(file.id) }}
              />
            </div>
          ) : attachmentList.map(item => (
            <div key={item.id} className="zs-composer-attachment-chip" role="listitem" title={item.name}>
              {item.previewUrl ? (
                <img className="zs-composer-attachment-thumb" src={item.previewUrl} alt={item.name} />
              ) : (
                <span className="zs-composer-attachment-icon" aria-hidden="true">
                  {item.kind === 'image' ? <ImageIcon size={12} /> : <FileText size={12} />}
                </span>
              )}
              <span className="zs-composer-attachment-name">{item.name}</span>
              {onRemoveAttachment && (
                <button
                  type="button"
                  className="zs-composer-attachment-remove"
                  disabled={busy}
                  aria-label={chat && item.kind === 'image'
                    ? copy([`移除参考图 ${item.name}`, `Remove reference ${item.name}`])
                    : copy([`移除 ${item.name}`, `Remove ${item.name}`])}
                  onClick={() => onRemoveAttachment(item.id)}
                >
                  <X size={12} />
                </button>
              )}
            </div>
          ))}
          {maxAttachments > 1 && <span className="zs-composer-attachment-count">{attachmentList.length}/{maxAttachments}</span>}
        </div>
      )}

      <textarea
        ref={textareaRef}
        className="zs-native-composer-input"
        rows={2}
        aria-label={inputAriaLabel ?? placeholder}
        placeholder={placeholder}
        value={localText}
        maxLength={maxLength}
        onCompositionStart={() => {
          isComposingRef.current = true
        }}
        onCompositionEnd={event => {
          isComposingRef.current = false
          const next = event.currentTarget.value.slice(0, maxLength)
          setLocalText(next)
          setSyncedText(next)
          onTextChangeRef.current(next)
        }}
        onChange={event => {
          const raw = event.currentTarget.value
          const composing = isComposingRef.current || Boolean((event.nativeEvent as InputEvent | undefined)?.isComposing)
          if (composing) {
            setLocalText(raw)
            return
          }
          const next = raw.slice(0, maxLength)
          setLocalText(next)
          setSyncedText(next)
          onTextChangeRef.current(next)
        }}
        onPaste={event => {
          const files = event.clipboardData?.files
          if (files && files.length > 0 && !busy) {
            event.preventDefault()
            onFilesRef.current(files)
          }
        }}
        onKeyDown={event => {
          if (isComposingRef.current || event.nativeEvent.isComposing || event.keyCode === 229) return
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            send()
          }
        }}
      />

      <div className="zs-native-composer-bar">
        <div className="zs-native-composer-left">
          {!pickFile && (
            <input
              ref={fileInputRef}
              type="file"
              multiple={multiple}
              accept={accept}
              style={{ display: 'none' }}
              onChange={event => {
                if (event.target.files && event.target.files.length > 0) {
                  onFilesRef.current(event.target.files)
                }
                event.currentTarget.value = ''
              }}
            />
          )}
          <button
            type="button"
            className="zs-composer-icon-btn"
            disabled={busy || atLimit}
            aria-label={attachLabel}
            title={atLimit ? copy([`最多可添加 ${maxAttachments} 个文件`, `Up to ${maxAttachments} files`]) : attachLabel}
            onClick={() => {
              if (pickFile) pickFile()
              else fileInputRef.current?.click()
            }}
          >
            {chat ? <Plus size={18} aria-hidden="true" /> : <>
              <Paperclip size={15} aria-hidden="true" />
              <span>{copy(['上传', 'Attach'])}</span>
            </>}
          </button>

          {onModeChange && (
            <select
              className="zs-composer-select"
              aria-label={copy(['助手模式', 'Assistant mode'])}
              value={mode ?? 'auto'}
              disabled={busy}
              onChange={event => onModeChange(event.target.value as AssistantMode)}
            >
              <option value="auto">{copy(['自动', 'Auto'])}</option>
              <option value="chat">{copy(['对话', 'Chat'])}</option>
              <option value="text">{copy(['生图', 'Generate'])}</option>
              {hasImage && <option value="vision">{copy(['识图', 'Analyze'])}</option>}
              {hasImage && <option value="edit">{copy(['改图', 'Edit image'])}</option>}
            </select>
          )}
          {model.models.length > 0 && (
            <select
              className="zs-composer-select"
              aria-label={copy(['模型', 'Model'])}
              value={model.selectedModel}
              disabled={busy || model.models.length === 1}
              onChange={event => model.onModelChange(event.target.value)}
            >
              {model.models.map(name => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          )}

          {model.efforts.length > 1 && (
            <select
              className="zs-composer-select"
              aria-label={copy(['推理强度', 'Reasoning effort'])}
              value={model.value}
              disabled={busy}
              onChange={event => model.onValueChange(event.target.value)}
            >
              {model.efforts.map(option => (
                <option key={option.id} value={option.id}>{option.label}</option>
              ))}
            </select>
          )}

          {extraTools}
        </div>

        <div className="zs-native-composer-right">
          <button
            type={!onStop && submitType === 'submit' ? 'submit' : 'button'}
            className={`zs-composer-send-btn${onStop ? ' is-stop' : ''}`}
            aria-label={sendLabel}
            title={sendLabel}
            disabled={!onStop && (busy || sendDisabled)}
            onClick={() => {
              if (onStop) onStop()
              else if (submitType !== 'submit') send()
            }}
          >
            {onStop ? <Square size={14} aria-hidden="true" /> : <ArrowUp size={16} aria-hidden="true" />}
            {!chat && <span>{sendLabel}</span>}
          </button>
        </div>
      </div>
    </div>
  )
}
