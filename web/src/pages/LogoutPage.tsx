import { useEffect, useState } from 'react'
import { QuietPage, Shell, usePageTitle } from '../components/Shell'
import { Stage } from '../components/Stage'
import { Button, Loading, Notice } from '../components/ui'
import { codeKey, useI18n } from '../i18n'
import { api, ApiError, type LogoutRequest } from '../lib/api'
import { browser, leaveTo } from '../lib/nav'
import { Link, useRoute } from '../lib/router'
import { useConfig } from '../lib/session'

const GONE = ['challenge_expired', 'invalid_challenge', 'invalid_request']
const codeOf = (error: unknown) => (error instanceof ApiError ? error.code : 'upstream_error')

/** Asks before a sign-out that no connected app of this person vouched for. */
export function LogoutPage() {
  const { t } = useI18n()
  const { brand_name: brand } = useConfig()
  const { query } = useRoute()
  const [challenge] = useState(() => query.get('logout_challenge') ?? '')
  const [request, setRequest] = useState<LogoutRequest | null>(null)
  const [fatal, setFatal] = useState<string | null>(challenge ? null : 'invalid_challenge')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  usePageTitle(t('logout.title'))

  useEffect(() => {
    if (!challenge) return
    let alive = true
    api.logout(challenge).then(
      (data) => alive && setRequest(data),
      (failure: unknown) => alive && setFatal(codeOf(failure)),
    )
    return () => {
      alive = false
    }
  }, [challenge])

  async function confirm() {
    setBusy(true)
    setError(null)
    try {
      const { redirect_to } = await api.confirmLogout(challenge)
      if (leaveTo(redirect_to)) return
      setError('upstream_error')
    } catch (failure) {
      const code = codeOf(failure)
      if (GONE.includes(code)) setFatal(code)
      else setError(code)
    }
    setBusy(false)
  }

  if (fatal) {
    const gone = GONE.includes(fatal)
    return (
      <Shell>
        <QuietPage
          title={t(gone ? 'error.challenge_title' : 'error.title')}
          actions={
            gone ? (
              <Link to="/settings" className="button button-primary">
                {t('error.page_home')}
              </Link>
            ) : (
              <Button onClick={() => browser.reload()}>{t('common.retry')}</Button>
            )
          }
        >
          <p>{t(gone ? 'logout.expired' : codeKey(fatal))}</p>
        </QuietPage>
      </Shell>
    )
  }

  if (!request) {
    return (
      <Shell>
        <Loading />
      </Shell>
    )
  }

  const { identity } = request
  return (
    <Stage
      // Signing out shuts the aperture.
      scene={busy || error ? 'error' : 'attentive'}
      title={t('logout.title')}
      lead={t('logout.lead', { brand })}
    >
      {identity && (
        <div className="mb-5">
          <h2 className="text-2xl">{t('logout.account')}</h2>
          <p className="mt-1 font-semibold [overflow-wrap:anywhere]">{identity.name || identity.username || identity.email}</p>
          <p className="text-sm text-muted [overflow-wrap:anywhere]">{identity.email}</p>
        </div>
      )}
      <p>{t('logout.effect')}</p>
      {error && (
        <div className="mt-3">
          <Notice tone="error">{t(codeKey(error))}</Notice>
        </div>
      )}
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <Link to="/" className="button button-quiet">
          {t('logout.cancel')}
        </Link>
        <Button busy={busy} onClick={() => void confirm()}>
          {t('logout.confirm')}
        </Button>
      </div>
    </Stage>
  )
}
