import {label as uiLabel} from '../web/siteLocale'
import { useTranslation } from 'react-i18next'
import { asAppError } from '../services/ipc'

export function UserFacingError({ error }: { error: unknown }) {
  const { t } = useTranslation()
  const raw = typeof error === 'object' && error !== null ? error as Record<string, unknown> : null
  const parsed = raw && typeof raw.messageKey === 'string' && typeof raw.code !== 'string'
    ? raw as { code?: string; httpStatus?: number; requestId?: string; messageKey: string; detail?: string }
    : asAppError(error)
  const translated = t(parsed.messageKey)
  const message = translated === parsed.messageKey
    ? t('errors.unknown')
    : translated
  return <div className="user-facing-error" role="alert"><p>{message}</p><details><summary>{uiLabel("技术详情")}</summary><dl><div><dt>error_code</dt><dd>{parsed.code ?? 'UNKNOWN'}</dd></div>{parsed.httpStatus != null ? <div><dt>HTTP status</dt><dd>{parsed.httpStatus}</dd></div> : null}{parsed.requestId ? <div><dt>request_id</dt><dd>{parsed.requestId}</dd></div> : null}{parsed.detail ? <div><dt>detail</dt><dd>{parsed.detail}</dd></div> : null}</dl></details></div>
}
