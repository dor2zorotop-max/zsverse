import { useEffect, useState } from 'react'
import { Button, Checkbox, Input, Modal, Segmented, Tag } from 'antd'
import { ArrowRightLeft, Trash2, UserPlus } from 'lucide-react'
import { useSiteLanguage } from '../web/siteLocale'
import type { SavedAccountEntry } from '../web/api'
import { notify } from '../mvp/toast'

export function AccountSwitcherModal({
  open,
  onClose,
  loadAccounts,
  switchWithEmail,
  switchWithCode,
  removeAccount,
}: {
  open: boolean
  onClose: () => void
  loadAccounts: () => Promise<SavedAccountEntry[]>
  switchWithEmail: (email: string, password: string, rememberMe: boolean) => Promise<void>
  switchWithCode: (code: string, rememberMe: boolean) => Promise<void>
  removeAccount: (id: string) => Promise<void>
}) {
  const { copy } = useSiteLanguage()
  const [entries, setEntries] = useState<SavedAccountEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [mode, setMode] = useState<'email' | 'admin-test'>('email')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [rememberMe, setRememberMe] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    let active = true
    setLoading(true)
    setError('')
    void loadAccounts()
      .then(list => { if (active) setEntries(list) })
      .catch(() => { if (active) setEntries([]) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [open, loadAccounts])

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (mode === 'admin-test') {
        await switchWithCode(code.trim(), rememberMe)
        setCode('')
      } else {
        await switchWithEmail(email.trim(), password, rememberMe)
        setPassword('')
      }
      notify(copy(['已切换账号。', 'Switched account.']), 'success')
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : copy(['切换账号失败，请检查凭据后重试。', 'Could not switch account. Check credentials and try again.']))
    } finally {
      setBusy(false)
    }
  }

  async function handleRemove(id: string) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await removeAccount(id)
      setEntries(prev => prev.filter(item => item.id !== id))
      notify(copy(['已移除该账号记录。', 'Removed saved account.']), 'info')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : copy(['移除账号失败。', 'Could not remove account.']))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      centered
      open={open}
      title={copy(['多账号切换', 'Switch Account'])}
      footer={null}
      onCancel={() => { if (!busy) onClose() }}
      width={440}
    >
      <div className="zv-stack" style={{ gap: 14 }}>
        <div>
          <strong style={{ display: 'block', marginBottom: 8, fontSize: 13 }}>
            {copy(['已关联账号', 'Linked accounts'])}
          </strong>
          {loading ? (
            <p className="zv-muted" role="status">{copy(['正在加载账号列表…', 'Loading accounts…'])}</p>
          ) : entries.length > 0 ? (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
              {entries.map(item => (
                <li
                  key={item.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '8px 12px',
                    borderRadius: 12,
                    background: item.current ? 'var(--zv-accent-soft, rgba(22,119,255,0.1))' : 'var(--zv-bg-subtle, rgba(15,23,42,0.04))',
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <strong style={{ fontSize: 13.5 }}>{item.displayName || item.email || item.id.slice(0, 8)}</strong>
                      <Tag>{item.role}</Tag>
                      {item.current && <Tag color="blue">{copy(['当前', 'Active'])}</Tag>}
                    </div>
                    {item.email && <small className="zv-muted">{item.email}</small>}
                  </div>
                  {!item.current && (
                    <div style={{ display: 'flex', gap: 4 }}>
                      {item.email && (
                        <Button
                          size="small"
                          icon={<ArrowRightLeft size={13} />}
                          disabled={busy}
                          onClick={() => {
                            setMode('email')
                            setEmail(item.email || '')
                            setPassword('')
                          }}
                        >
                          {copy(['填入切换', 'Select'])}
                        </Button>
                      )}
                      <Button
                        size="small"
                        type="text"
                        danger
                        aria-label={copy(['移除账号', 'Remove account'])}
                        icon={<Trash2 size={13} />}
                        disabled={busy}
                        onClick={() => void handleRemove(item.id)}
                      />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="zv-muted" style={{ margin: 0, fontSize: 12.5 }}>
              {copy(['首次切换目标账号后将自动加入多账号列表。', 'Switch to another account below to add it to your list.'])}
            </p>
          )}
        </div>

        <form className="zv-stack" onSubmit={event => void handleSubmit(event)} style={{ gap: 10 }}>
          <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            <UserPlus size={14} /> {copy(['切换或添加账号', 'Switch or add account'])}
          </strong>
          <Segmented
            block
            value={mode}
            onChange={v => { setMode(v as 'email' | 'admin-test'); setError('') }}
            options={[
              { value: 'email', label: copy(['邮箱账号', 'Email account']) },
              { value: 'admin-test', label: copy(['管理员内测', 'Admin testing']) },
            ]}
          />
          {mode === 'email' ? (
            <>
              <Input
                type="email"
                required
                placeholder={copy(['目标账号邮箱', 'Target email'])}
                value={email}
                onChange={e => setEmail(e.target.value)}
                disabled={busy}
              />
              <Input.Password
                required
                placeholder={copy(['密码', 'Password'])}
                value={password}
                onChange={e => setPassword(e.target.value)}
                disabled={busy}
              />
            </>
          ) : (
            <Input.Password
              required
              minLength={6}
              maxLength={128}
              placeholder={copy(['输入内测码', 'Enter test code'])}
              value={code}
              onChange={e => setCode(e.target.value)}
              disabled={busy}
            />
          )}
          <Checkbox checked={rememberMe} onChange={e => setRememberMe(e.target.checked)} disabled={busy}>
            {copy(['7 天免登录', 'Stay signed in for 7 days'])}
          </Checkbox>
          {error && <p role="alert" style={{ margin: 0, color: 'var(--zv-danger, #dc2626)' }}>{error}</p>}
          <Button
            block
            type="primary"
            htmlType="submit"
            loading={busy}
            disabled={mode === 'email' ? (!email.trim() || !password) : code.trim().length < 6}
          >
            {copy(['立即切换', 'Switch now'])}
          </Button>
        </form>
      </div>
    </Modal>
  )
}
