import { useTranslation } from 'react-i18next'
import type { ProviderChannel } from '../types'

export function ChannelRuntimeStatus({ channel }: { channel: ProviderChannel }) {
  const { t, i18n } = useTranslation()
  if (channel.runtimeStatus.length === 0) return <div className="runtime-status"><strong>{t('m3e.runtime.title')}</strong><span>{t('m3e.runtime.noRequests')}</span></div>
  return <div className="runtime-status"><strong>{t('m3e.runtime.title')}</strong>{channel.runtimeStatus.map((status) => <dl key={status.route}><div><dt>{['direct', 'hosted'].includes(status.route) ? t(`m3e.route.${status.route}`) : t(`fresh.${status.route}Status`)}</dt><dd>{status.lastErrorCode ? (status.lastErrorCode === 'UPSTREAM_ACCESS_FORBIDDEN' || status.lastErrorCode === 'UPSTREAM_UNAVAILABLE' ? t('m3e.runtime.upstreamUnavailable') : t('m3e.runtime.failed')) : status.lastHttpStatus ?? '—'}</dd></div><div><dt>{t('m3e.runtime.lastSuccess')}</dt><dd>{formatRuntimeDate(status.lastSuccessAt, i18n.language)}</dd></div><div><dt>{t('m3e.runtime.lastFailure')}</dt><dd>{formatRuntimeDate(status.lastFailureAt, i18n.language)}</dd></div><div><dt>{t('m3e.runtime.failures')}</dt><dd>{status.consecutiveFailures}</dd></div>{status.lastRequestId ? <div><dt>{t('m3e.runtime.requestId')}</dt><dd>{status.lastRequestId}</dd></div> : null}{status.lastErrorCode ? <div><dt>{t('m3e.runtime.technical')}</dt><dd><details><summary>{t('m3e.runtime.showTechnical')}</summary><code>{status.lastErrorCode}</code></details></dd></div> : null}</dl>)}</div>
}

function formatRuntimeDate(value: string | null, locale: string) {
  if (!value) return '—'
  return new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))
}
