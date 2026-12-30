import { useEffect, useRef, useState } from 'react'
import { UploadTray } from '../byunie/upload-tile/UploadTray'
import { useSiteLanguage } from '../web/siteLocale'
import { X } from 'lucide-react'
export type UploadTileProps = {
  accept?: string
  label: string
  hint?: string
  selectedName?: string | null
  selectedFile?: File | null
  disabled?: boolean
  compact?: boolean
  ariaLabel?: string
  onFile: (file: File) => void
  onClear?: () => void
}

export function UploadTile({
  accept,
  label,
  hint,
  selectedName,
  selectedFile,
  disabled = false,
  compact = false,
  ariaLabel,
  onFile,
  onClear,
}: UploadTileProps) {
  const { copy } = useSiteLanguage()
  const inputRef = useRef<HTMLInputElement>(null)
  const [chosen, setChosen] = useState<File>()
  const selected = selectedFile ?? (chosen?.name === selectedName ? chosen : undefined)
  const [preview, setPreview] = useState<{ file: File; uri: string }>()
  useEffect(() => {
    if (!selected || !selected.type.startsWith('image/') || !URL.createObjectURL) return
    const uri = URL.createObjectURL(selected)
    setPreview({ file: selected, uri })
    return () => URL.revokeObjectURL(uri)
  }, [selected])
  function pick(file?: File) {
    if (!file || disabled) return
    setChosen(file)
    onFile(file)
  }

  return <div inert={disabled} aria-label={ariaLabel || label} role="group"
    onDragOver={event => event.preventDefault()}
    onDrop={event => {
      event.preventDefault()
      event.stopPropagation()
      pick(event.dataTransfer.files[0])
    }}>
    <input ref={inputRef} type="file" hidden accept={accept} disabled={disabled}
      aria-label={ariaLabel || label} onChange={event => {
        pick(event.currentTarget.files?.[0])
        event.currentTarget.value = ''
      }} />
    {typeof CanvasRenderingContext2D !== 'undefined' ? <UploadTray size={compact ? 48 : 72} locale={copy(['zh','en']) as 'zh' | 'en'}
      files={selectedName ? [{
        id: preview && preview.file === selected ? preview.uri : selectedName,
        name: selectedName, size: selected?.size ?? 0,
        uri: preview && preview.file === selected ? preview.uri : undefined,
      }] : []}
      onAdd={() => inputRef.current?.click()}
      upload={async (_, progress, signal) => {
        if (!selected?.size) return
        const reader = selected.stream().getReader()
        let bytes = 0
        try {
          while (!signal.aborted) {
            const chunk = await reader.read()
            if (chunk.done) break
            bytes += chunk.value.byteLength
            progress(bytes / selected.size)
          }
        } finally {
          if (signal.aborted) await reader.cancel()
          reader.releaseLock()
        }
      }}
      onRemove={() => onClear?.()} /> :
      <button type="button" aria-label={ariaLabel || label} onClick={() => inputRef.current?.click()}>+</button>}
    <span>{selectedName || label}</span>
    {!compact && hint && <small>{hint}</small>}
    {selectedName && onClear && <button type="button" onClick={onClear}
      aria-label={copy(['移除文件', 'Remove file'])}><X size={14}/></button>}
  </div>
}
