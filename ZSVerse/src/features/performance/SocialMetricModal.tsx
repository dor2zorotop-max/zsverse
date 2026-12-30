import { ActionButton } from '../../components/GlassControls'
import { blankMetrics, socialMetricFields } from './socialMetrics'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from '../../components/Modal'
import { api, asAppError } from '../../services/ipc'
import type { SubjectSnapshot } from '../../types'

export function SocialMetricModal({ id, title, onClose, onSaved }: { id: string; title: string; onClose: () => void; onSaved?: () => Promise<void> }) {
  const { t } = useTranslation()
  const [values, setValues] = useState<Record<string, string>>({})
  const now = new Date()
  const [time, setTime] = useState(new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19))
  const [notes, setNotes] = useState('')
  const [history, setHistory] = useState<SubjectSnapshot[]>([])
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [error, setError] = useState('')
  useEffect(() => { let active = true; void api.listSocialMetricSnapshots(id).then(rows => { if (active) setHistory(rows) }).catch(e => { if (active) setError(t(asAppError(e).messageKey)) }); return () => { active = false } }, [id, t])
  const save = async () => {
    if (lock.current) return
    lock.current = true; setBusy(true); setError('')
    try {
      const metrics = { ...blankMetrics }
      for (const key of socialMetricFields) metrics[key] = values[key]?.trim() ? Number(values[key]) : null
      await api.createSocialMetricSnapshot({ socialPostId: id, capturedAt: new Date(time).toISOString(), metrics, notes: notes.trim() || null })
      setHistory(await api.listSocialMetricSnapshots(id)); await onSaved?.(); setValues({}); setNotes('')
    } catch (e) { setError(t(asAppError(e).messageKey)) } finally { lock.current = false; setBusy(false) }
  }
  return <Modal title={`${t('d1.enterMetrics')} · ${title}`} onClose={() => { if (!busy) onClose() }}>
    <p>{t('d1.manualHint')}</p>{error ? <p role="alert">{error}</p> : null}
    <form className="metric-entry-grid" onSubmit={e => { e.preventDefault(); void save() }}>
      <label>{t('d1.capturedAt')}<input required type="datetime-local" step="1" value={time} onChange={e => setTime(e.target.value)} /></label>
      {socialMetricFields.map(key => <label key={key}>{t('d1.metrics.' + key)}<input type="number" min="0" max="1000000000000" step={key === 'revenue' ? '0.01' : '1'} value={values[key] ?? ''} onChange={e => setValues({ ...values, [key]: e.target.value })} /></label>)}
      <label>{t('d1.notes')}<input maxLength={2000} value={notes} onChange={e => setNotes(e.target.value)} /></label>
      <ActionButton className="button button-primary" disabled={busy || !time}>{t('d1.saveSnapshot')}</ActionButton>
    </form>
    <SnapshotHistory rows={history} />
  </Modal>
}
export function SnapshotHistory({ rows }: { rows: SubjectSnapshot[] }) {
  const { t } = useTranslation()
  return <section className="metric-history"><h3>{t('d1.history')}</h3>{!rows.length ? <p>{t('d1.noData')}</p> : <div className="table-wrap"><table><thead><tr><th>{t('d1.capturedAt')}</th>{socialMetricFields.map(key => <th key={key}>{t('d1.metrics.' + key)}</th>)}</tr></thead><tbody>{rows.map(row => <tr key={row.id}><td>{new Date(row.capturedAt).toLocaleString()}</td>{socialMetricFields.map(key => <td key={key}>{row.metrics[key] ?? t('m6.unknown')}</td>)}</tr>)}</tbody></table></div>}</section>
}
