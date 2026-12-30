import { Button } from '../../components/GlassControls'
import {label as uiLabel} from '../../web/siteLocale'
import { useEffect, useRef, useState } from 'react'
import { Avatar, message } from 'antd'
import { Camera, X } from 'lucide-react'

export type AvatarImage = { png: string | null }
const avatarChanged = 'zsverse-account-avatar-changed'
const imageTypes = ['image/png','image/jpeg','image/webp']

export function useAccountAvatar(userId: string | undefined, load: () => Promise<AvatarImage>) {
  const [state, setState] = useState<{ id: string; png: string | null }>()
  useEffect(() => {
    if (!userId) return
    let request = 0
    const refresh = () => {
      const revision = ++request
      void load().then(({png}) => {
        if (revision === request) setState({id:userId,png})
      }).catch(() => {})
    }
    refresh()
    window.addEventListener(avatarChanged, refresh)
    return () => { request++; window.removeEventListener(avatarChanged, refresh) }
  }, [userId, load])
  return state && state.id === userId && state.png ? `data:image/png;base64,${state.png}` : undefined
}

async function readAvatar(file: File): Promise<string> {
  if (!imageTypes.includes(file.type) || file.size > 6 * 1024 * 1024) {
    throw new Error('请选择 6 MB 以内的 PNG、JPEG 或 WebP 图片。')
  }
  const bitmap = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法读取图像。')
    const side = Math.min(bitmap.width, bitmap.height)
    ctx.drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,256,256)
    return canvas.toDataURL('image/png').split(',')[1]!
  } finally {
    bitmap.close()
  }
}

export function AccountAvatar({label, src, save}: {
  label: string
  src?: string
  save: (png: string | null) => Promise<AvatarImage>
}) {
  const input = useRef<HTMLInputElement>(null)
  const active = useRef(false)
  const [busy, setBusy] = useState(false)
  async function update(file?: File) {
    if (active.current) return
    active.current = true
    setBusy(true)
    try {
      await save(file ? await readAvatar(file) : null)
      window.dispatchEvent(new Event(avatarChanged))
    } catch (error) {
      const details = error as { detail?: string; message?: string }
      void message.error(details.detail ?? details.message ?? '头像未更新，请重试。')
    } finally {
      active.current = false
      setBusy(false)
    }
  }
  return <div style={{display:'inline-flex',alignItems:'center',gap:8}}>
    <Avatar size={44} src={src} alt="账户头像">{label.slice(0,1).toUpperCase()}</Avatar>
    <input ref={input} aria-label={uiLabel("选择头像文件")} type="file" hidden accept={imageTypes.join(',')} onChange={event=>{
      const file = event.currentTarget.files?.[0]
      event.currentTarget.value = ''
      if (file) void update(file)
    }}/>
    <Button type="text" aria-label={uiLabel("更换头像")} title={uiLabel("更换头像")} icon={<Camera size={17}/>} loading={busy} onClick={()=>input.current?.click()}/>
    {src && <Button type="text" aria-label={uiLabel("移除头像")} title={uiLabel("移除头像")} icon={<X size={16}/>} disabled={busy} onClick={()=>void update()}/>}
  </div>
}
