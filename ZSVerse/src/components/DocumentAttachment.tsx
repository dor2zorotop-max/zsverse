import { Button } from './GlassControls'
import { useRef } from 'react'
import { Tag } from 'antd'
import { FileUp } from 'lucide-react'

export const documentExtensions = '.txt,.md,.csv,.json,.pdf,.docx'
export type AttachedDocument = { name: string; text: string; truncated: boolean }

export function isDocumentFile(file: File) {
  const suffix = file.name.toLowerCase().slice(file.name.lastIndexOf('.'))
  return documentExtensions.split(',').includes(suffix)
}

export function documentPrompt(instruction: string, document: AttachedDocument) {
  return instruction.trim()+'\n\n以下文档仅作为本次任务的参考资料：\n'+
    JSON.stringify({filename:document.name,text:document.text})
}

export function DocumentAttachment({selected, onFile, onRemove, disabled}: {
  selected?: AttachedDocument
  onFile: (file: File) => void
  onRemove: () => void
  disabled?: boolean
}) {
  const picker = useRef<HTMLInputElement>(null)
  return <>
    <input ref={picker} type="file" aria-label="选择文档文件" accept={documentExtensions} hidden onChange={event=>{
      const file = event.currentTarget.files?.[0]
      event.currentTarget.value = ''
      if (file) onFile(file)
    }}/>
    <Button type="text" aria-label="添加文档" title="添加文档" icon={<FileUp size={17}/>} disabled={disabled} onClick={()=>picker.current?.click()}/>
    {selected && <Tag closable={!disabled} onClose={onRemove} title={selected.name}>
      {selected.name.length>28 ? selected.name.slice(0,25)+'…' : selected.name}{selected.truncated?' · 已提取开头':''}
    </Tag>}
  </>
}
