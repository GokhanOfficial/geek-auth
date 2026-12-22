import { useEffect, useState } from 'react'
import { QuietPage, Shell, usePageTitle } from '../components/Shell'
import { hasKey, useI18n, type Key } from '../i18n'
import { kratos } from '../lib/kratos'
import { Link, useRoute } from '../lib/router'
import { useConfig } from '../lib/session'

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** Ids of Kratos errors that have a better explanation than the generic one. */
const KRATOS_ERRORS: Record<string, Key> = {
  self_service_flow_return_to_forbidden: 'login.return_ignored',
  self_service_flow_expired: 'kratos.expired',
  security_csrf_violation: 'kratos.expired',
}

/** Shows only texts from the dictionary. Nothing from the address is printed. */
export function ErrorPage() {
  const { t } = useI18n()
  const base = useConfig().kratos_public_url
  const { query } = useRoute()
  const code = query.get('code') ?? ''
  const id = query.get('id') ?? ''
  const [fromKratos, setFromKratos] = useState<Key | null>(null)
  const validId = UUID.test(id)

  useEffect(() => {
    if (!validId) return
    let alive = true
    void kratos.error(base, id).then((result) => {
      const kind = result.type === 'ok' ? (result.data.error?.id ?? '') : ''
      if (alive) setFromKratos(KRATOS_ERRORS[kind] ?? null)
    })
    return () => {
      alive = false
    }
  }, [base, id, validId])

  const codeText = `code.${code}`
  const body = hasKey(codeText) ? codeText : (fromKratos ?? 'error.generic')
  const title = t(code === 'challenge_expired' ? 'error.challenge_title' : 'error.title')
  usePageTitle(title)

  return (
    <Shell>
      <QuietPage
        title={title}
        actions={
          <Link to="/settings" className="button button-primary">
            {t('error.page_home')}
          </Link>
        }
      >
        <p>{t(body)}</p>
        {validId && (
          <p className="mt-4 text-sm">
            {t('error.reference')} <code className="font-mono break-all">{id}</code>
          </p>
        )}
      </QuietPage>
    </Shell>
  )
}

export function NotFoundPage() {
  const { t } = useI18n()
  usePageTitle(t('notfound.title'))
  return (
    <Shell>
      <QuietPage
        title={t('notfound.title')}
        actions={
          <Link to="/" className="button button-primary">
            {t('error.page_home')}
          </Link>
        }
      >
        <p>{t('notfound.body')}</p>
      </QuietPage>
    </Shell>
  )
}

export function NoAccessPage() {
  const { t } = useI18n()
  usePageTitle(t('admin.no_access_title'))
  return (
    <QuietPage
      title={t('admin.no_access_title')}
      actions={
        <Link to="/settings" className="button button-primary">
          {t('error.page_home')}
        </Link>
      }
    >
      <p>{t('admin.no_access')}</p>
    </QuietPage>
  )
}
