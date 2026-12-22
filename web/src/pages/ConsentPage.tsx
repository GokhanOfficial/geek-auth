import { useEffect, useState } from 'react'
import { Preferences, Brand, QuietPage, usePageTitle } from '../components/Shell'
import { Stage } from '../components/Stage'
import { Button, Check, Loading, Notice } from '../components/ui'
import { codeKey, hasKey, useI18n } from '../i18n'
import { api, ApiError, type ConsentRequest } from '../lib/api'
import { browser, leaveTo, parseHttpUrl } from '../lib/nav'
import { useRoute } from '../lib/router'
import { useConfig } from '../lib/session'

const codeOf = (error: unknown) => (error instanceof ApiError ? error.code : 'upstream_error')

export function ConsentPage() {
  const { t, rich } = useI18n()
  const { brand_name: brand } = useConfig()
  const { query } = useRoute()
  const [challenge] = useState(() => query.get('consent_challenge') ?? '')
  const [request, setRequest] = useState<ConsentRequest | null>(null)
  const [fatal, setFatal] = useState<string | null>(challenge ? null : 'invalid_challenge')
  const [error, setError] = useState<string | null>(null)
  const [remember, setRemember] = useState(false)
  const [busy, setBusy] = useState<'accept' | 'reject' | null>(null)
  usePageTitle(t('consent.shares'))

  useEffect(() => {
    if (!challenge) return
    let alive = true
    api.consent(challenge).then(
      (data) => alive && setRequest(data),
      (failure: unknown) => alive && setFatal(codeOf(failure)),
    )
    return () => {
      alive = false
    }
  }, [challenge])

  async function answer(action: 'accept' | 'reject') {
    setBusy(action)
    setError(null)
    try {
      const { redirect_to } = await api.answerConsent(challenge, action, action === 'accept' && remember)
      if (leaveTo(redirect_to)) return
      setError('upstream_error')
    } catch (failure) {
      const code = codeOf(failure)
      if (['challenge_expired', 'invalid_challenge', 'subject_mismatch', 'unauthenticated'].includes(code)) setFatal(code)
      else setError(code)
    }
    setBusy(null)
  }

  const frame = 'mx-auto flex min-h-dvh max-w-[70rem] flex-col px-4 sm:px-8'
  const header = (
    <header className="flex items-center justify-between gap-3 py-3 lg:py-6">
      <Brand />
      <Preferences />
    </header>
  )

  if (fatal) {
    const mismatch = fatal === 'subject_mismatch'
    const gone = ['challenge_expired', 'invalid_challenge', 'unauthenticated', 'invalid_request'].includes(fatal)
    return (
      <div className={frame}>
        {header}
        <main id="main">
          <QuietPage
            title={t(mismatch ? 'consent.mismatch_title' : gone ? 'consent.expired_title' : 'error.title')}
            actions={!mismatch && !gone && <Button onClick={() => browser.reload()}>{t('common.retry')}</Button>}
          >
            <p>{t(mismatch ? 'consent.mismatch' : gone ? 'consent.expired' : codeKey(fatal))}</p>
          </QuietPage>
        </main>
      </div>
    )
  }

  if (!request) {
    return (
      <div className={frame}>
        {header}
        <main id="main">
          <Loading />
        </main>
      </div>
    )
  }

  const { client, identity, scopes } = request
  const home = parseHttpUrl(client.uri)
  const links = [
    { href: parseHttpUrl(client.policy_uri)?.href, label: t('consent.policy') },
    { href: parseHttpUrl(client.tos_uri)?.href, label: t('consent.terms') },
  ].filter((link) => link.href)

  return (
    <Stage
      // Allowing opens the aperture, denying shuts it.
      scene={busy === 'accept' ? 'success' : busy === 'reject' || error ? 'error' : 'attentive'}
      title={rich('consent.title', { app: <em className="name">{client.name}</em> })}
      lead={
        <>
          {t('consent.lead', { brand })}
          {home && <span className="mt-3 block font-mono text-sm break-all">{home.host}</span>}
        </>
      }
    >
      <h2 className="text-2xl">{t('consent.account')}</h2>
      <p className="mt-1 font-semibold [overflow-wrap:anywhere]">{identity.name || identity.username || identity.email}</p>
      <p className="text-sm text-muted [overflow-wrap:anywhere]">{identity.email}</p>

      <h2 className="mt-7 text-2xl">{t('consent.shares')}</h2>
      <ul className="mt-2 divide-y divide-line">
        {scopes.map((scope) => {
          const key = `consent.scope_${scope}`
          const known = scope !== 'other' && scope !== 'role' && hasKey(key)
          return (
            <li key={scope} className="py-3">
              {known ? t(key) : t('consent.scope_other')}
              {!known && <code className="mt-1 block font-mono text-sm break-all text-muted">{scope}</code>}
            </li>
          )
        })}
        <li className="py-3">{t('consent.scope_role')}</li>
      </ul>

      <div className="mt-2 border-t border-line pt-3">
        <Check label={t('consent.remember')} checked={remember} onChange={(event) => setRemember(event.target.checked)} />
      </div>
      {error && (
        <div className="mt-3">
          <Notice tone="error">{t(codeKey(error))}</Notice>
        </div>
      )}
      <div className="mt-5 grid grid-cols-2 gap-3">
        <Button tone="quiet" busy={busy === 'reject'} disabled={busy !== null} onClick={() => void answer('reject')}>
          {t('consent.deny')}
        </Button>
        <Button busy={busy === 'accept'} disabled={busy !== null} onClick={() => void answer('accept')}>
          {t('consent.allow')}
        </Button>
      </div>
      {links.length > 0 && (
        <p className="mt-5 flex flex-wrap gap-x-5 text-sm">
          {links.map((link) => (
            <a key={link.label} href={link.href} target="_blank" rel="noreferrer noopener" className="link">
              {link.label}
            </a>
          ))}
        </p>
      )}
    </Stage>
  )
}
