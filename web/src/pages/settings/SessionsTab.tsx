import { useCallback, useEffect, useState } from 'react'
import { Button, Loading, Notice } from '../../components/ui'
import { codeKey, useI18n } from '../../i18n'
import { describeDevice, plainAddress } from '../../lib/device'
import { kratos, type KratosSession, type Outcome } from '../../lib/kratos'
import { navigate } from '../../lib/router'
import { loginPath, signOut, useConfig } from '../../lib/session'
import { Section } from './SettingsPage'

const HERE = '/settings/sessions'

export function SessionsTab() {
  const { t, dateTime } = useI18n()
  const config = useConfig()
  const base = config.kratos_public_url
  const [current, setCurrent] = useState<KratosSession | null>(null)
  const [others, setOthers] = useState<KratosSession[] | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const problem = useCallback((result: Outcome<unknown>) => {
    const code = result.type === 'error' ? result.id : 'upstream_error'
    if (code === 'session_inactive') navigate(loginPath('login', HERE), { replace: true })
    else if (code === 'session_aal2_required') navigate(loginPath('aal2', HERE), { replace: true })
    else setError(code)
  }, [])

  useEffect(() => {
    let alive = true
    void Promise.all([kratos.currentSession(base), kratos.otherSessions(base)]).then(([mine, rest]) => {
      if (!alive) return
      if (mine.type !== 'ok') return problem(mine)
      if (rest.type !== 'ok') return problem(rest)
      setCurrent(mine.data)
      setOthers(rest.data)
    })
    return () => {
      alive = false
    }
  }, [base, problem])

  const deviceName = (session: KratosSession) => {
    const device = describeDevice(session.devices?.[0]?.user_agent)
    return device ? t('sessions.device', device) : t('sessions.unknown_device')
  }

  async function revoke(id: string | null) {
    setBusy(id ?? 'all')
    setError(null)
    setNotice(null)
    const result = await (id ? kratos.revokeSession(base, id) : kratos.revokeOtherSessions(base))
    setBusy('')
    if (result.type !== 'ok') return problem(result)
    setOthers((list) => (id ? (list ?? []).filter((s) => s.id !== id) : []))
    setNotice(t(id ? 'sessions.revoked' : 'sessions.revoked_all'))
  }

  async function leave() {
    setBusy('leave')
    if (await signOut(config)) return
    setBusy('')
    setError('upstream_error')
  }

  const details = (session: KratosSession) => {
    const { ip_address, location } = session.devices?.[0] ?? {}
    return (
      <div className="min-w-0">
        <p className="font-semibold [overflow-wrap:anywhere]">{deviceName(session)}</p>
        <p className="text-sm text-muted">{t('sessions.since', { date: dateTime(session.authenticated_at) })}</p>
        <p className="text-sm text-muted [overflow-wrap:anywhere]">
          {[location, plainAddress(ip_address)].filter(Boolean).join(', ')}
        </p>
      </div>
    )
  }

  return (
    <>
      <Section title={t('sessions.title')} body={t('sessions.body')}>
        {error && <Notice tone="error">{t(codeKey(error))}</Notice>}
        {notice && <Notice tone="success">{notice}</Notice>}
        {!current || !others ? (
          !error && <Loading />
        ) : (
          <>
            <h3 className="text-xl">{t('sessions.current')}</h3>
            <div className="panel px-4 py-3 sm:px-5">{details(current)}</div>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-3">
              <h3 className="text-xl">{t('sessions.others')}</h3>
              {others.length > 0 && (
                <Button tone="danger" busy={busy === 'all'} disabled={busy !== ''} onClick={() => void revoke(null)}>
                  {t('sessions.revoke_all')}
                </Button>
              )}
            </div>
            {others.length ? (
              <ul className="panel divide-y divide-line">
                {others.map((session) => (
                  <li key={session.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3 sm:px-5">
                    {details(session)}
                    <Button
                      tone="quiet"
                      busy={busy === session.id}
                      disabled={busy !== ''}
                      onClick={() => void revoke(session.id)}
                    >
                      <span>
                        {t('sessions.revoke')} <span className="sr-only">{deviceName(session)}</span>
                      </span>
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted">{t('sessions.none')}</p>
            )}
          </>
        )}
      </Section>
      <Section title={t('sessions.leave_title')} body={t('sessions.leave_body')}>
        <Button tone="quiet" busy={busy === 'leave'} disabled={busy !== ''} onClick={() => void leave()}>
          {t('nav.sign_out')}
        </Button>
      </Section>
    </>
  )
}
