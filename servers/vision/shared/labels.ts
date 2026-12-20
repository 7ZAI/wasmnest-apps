import type { Translate } from './i18n'
import type { TagTone } from './ui'
import type { FormError } from './form'

export function providerLabel(t: Translate, id: string): string {
  switch (id) {
    case 'zhipu':
      return t('providerZhipu')
    case 'doubao':
      return t('providerDoubao')
    case 'hunyuan':
      return t('providerHunyuan')
    case 'local':
      return t('local')
    default:
      return t('providerQwen')
  }
}

export function readinessLabelKey(readiness: string): string {
  switch (readiness) {
    case 'ready':
      return 'readinessReady'
    case 'missing-credentials':
      return 'readinessMissingCredentials'
    case 'credential-unreadable':
      return 'readinessCredentialUnreadable'
    case 'not-configured':
      return 'readinessNotConfigured'
    case 'unsupported-on-mobile':
      return 'readinessLocalUnsupported'
    default:
      return 'readinessNotEnabled'
  }
}

export function readinessTone(readiness: string): TagTone {
  switch (readiness) {
    case 'ready':
      return 'ok'
    case 'missing-credentials':
    case 'credential-unreadable':
    case 'not-configured':
      return 'warn'
    default:
      return 'muted'
  }
}

export function formErrorKey(error: FormError | null): string | null {
  switch (error) {
    case 'endpointRequired':
      return 'formEndpointRequired'
    case 'endpointSchemeInvalid':
      return 'formEndpointSchemeInvalid'
    case 'modelRequired':
      return 'formModelRequired'
    case 'maxTokensInvalid':
      return 'formMaxTokensInvalid'
    case 'apiKeyRequired':
      return 'formApiKeyRequired'
    default:
      return null
  }
}
