import { ActionButton } from '../../components/GlassControls'
import {label as uiLabel} from '../../web/siteLocale'
import { useState } from 'react'

export function AccountVerification({ profile }: { profile: () => Promise<{ id: string }> }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)

  async function verify() {
    setBusy(true)
    setCode('')
    try {
      const { id } = await profile()
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) throw new Error('Invalid account UUID')
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id.toLowerCase()))
      const fingerprint = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
      setCode(`${id.slice(0, 8)}…${id.slice(-4)} / ${fingerprint}`)
    } catch {
      setCode('账户核对码暂时无法获取。')
    } finally {
      setBusy(false)
    }
  }

  return <div>
    <ActionButton type="button" disabled={busy} onClick={() => void verify()}>{uiLabel("获取账户核对码")}</ActionButton>
    {code && <p role="status" style={{ overflowWrap: 'anywhere' }}>{code}</p>}
  </div>
}
