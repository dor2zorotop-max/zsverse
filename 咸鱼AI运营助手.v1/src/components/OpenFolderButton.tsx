import { ActionButton } from './GlassControls'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FolderOpen } from 'lucide-react'
import { api, asAppError } from '../services/ipc'
import { UserFacingError } from './UserFacingError'

export function OpenFolderButton({ path, label }: { path: string; label?: string }) {
  const { t } = useTranslation()
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const open = async (create = false) => {
    setBusy(true); setError(null)
    try { await api.openLocalFolder(path, create) } catch (cause) { setError(cause) } finally { setBusy(false) }
  }
  return <div><ActionButton type="button" className="button button-secondary" disabled={busy} onClick={() => void open()}><FolderOpen size={16} />{label ?? t('common.openFolder')}</ActionButton>{error ? <><UserFacingError error={error} />{asAppError(error).code === 'FOLDER_NOT_FOUND' ? <ActionButton className="button button-secondary" disabled={busy} onClick={() => void open(true)}>{t('folders.createAndOpen')}</ActionButton> : null}</> : null}</div>
}
