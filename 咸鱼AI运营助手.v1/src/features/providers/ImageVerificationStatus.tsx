import { useTranslation } from 'react-i18next'
import type { CredentialStatus, ProviderChannel } from '../../types'

export function ImageVerificationStatus({ channel, credential }: { channel: ProviderChannel; credential: CredentialStatus }) {
  const { t, i18n } = useTranslation()
  const capabilities = channel.capabilities
  const status = capabilities.lastTestStatus === 'verified' || capabilities.lastTestStatus === 'success'
    ? 'verified'
    : capabilities.lastTestStatus === 'failed'
      ? 'failed'
      : 'notReverified'
  const route = status === 'notReverified' ? null : 'direct'
  const upstreamFailure = capabilities.lastErrorCode === 'UPSTREAM_ACCESS_FORBIDDEN' || capabilities.lastErrorCode === 'UPSTREAM_UNAVAILABLE'
  return <div className="image-verification-status" aria-label={t('m3.providers.imageVerification.recent')}>
    <dl>
      <div><dt>{t('m3.providers.imageVerification.configuration')}</dt><dd>{credential.configured ? t('m3.providers.imageVerification.configured') : t('m3.providers.imageVerification.notConfigured')}</dd></div>
      <div><dt>{t('m3.providers.imageVerification.recent')}</dt><dd>{t(`m3.providers.imageVerification.${status}`)}</dd></div>
      <div><dt>{t('m3.providers.imageVerification.verifiedAt')}</dt><dd>{capabilities.lastVerifiedAt ? formatDate(capabilities.lastVerifiedAt, i18n.language) : '—'}</dd></div>
      <div><dt>{t('m3.providers.imageVerification.route')}</dt><dd>{route ? t(`m3.providers.imageVerification.${route}`) : t('m3.providers.imageVerification.notReverified')}</dd></div>
      {status === 'failed' ? <div><dt>{t('m3.providers.imageVerification.reason')}</dt><dd>{upstreamFailure ? t('m3.providers.imageVerification.upstreamUnavailable') : capabilities.lastErrorCode ?? '—'}</dd></div> : null}
    </dl>
    <div className="image-verification-route-note"><span>{t('m3.providers.imageVerification.hosted')}</span><strong>{t('m3.providers.imageVerification.notReverified')}</strong></div>
    {status === 'failed' && (capabilities.lastHttpStatus || capabilities.lastErrorCode || capabilities.requestId) ? <details>
      <summary>{t('m3.providers.imageVerification.technical')}</summary>
      <dl><div><dt>{t('m3.providers.imageVerification.http')}</dt><dd>{capabilities.lastHttpStatus ?? '—'}</dd></div><div><dt>{t('m3.providers.imageVerification.errorCode')}</dt><dd>{capabilities.lastErrorCode ?? '—'}</dd></div><div><dt>{t('m3.providers.imageVerification.requestId')}</dt><dd>{capabilities.requestId ?? '—'}</dd></div></dl>
    </details> : null}
  </div>
}

function formatDate(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))
}
