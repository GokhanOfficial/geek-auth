import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { usePageTitle } from '../components/Shell'
import { Stage } from '../components/Stage'
import { Button, Field, Loading, Messages, Notice } from '../components/ui'
import { useI18n } from '../i18n'
import { hasErrors, kratos, messagesFor, node, type Failure, type Flow, type Outcome } from '../lib/kratos'
import { leaveToTrusted } from '../lib/nav'
import { Link, useRoute } from '../lib/router'
import { forgetMe, useConfig } from '../lib/session'
import type { SceneState } from '../components/Aperture'

export function RecoveryPage() {
  const { t, failure } = useI18n()
  const base = useConfig().kratos_public_url
  const { query } = useRoute()
  const [givenFlow] = useState(() => query.get('flow') ?? '')
  const [flow, setFlow] = useState<Flow | null>(null)
  const [email, setEmail] = useState('')
  const [sentTo, setSentTo] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [scene, setScene] = useState<SceneState>('idle')
  const [notice, setNotice] = useState<'expired' | 'resent' | null>(null)
  const [error, setError] = useState<Failure | null>(null)
  const [signedIn, setSignedIn] = useState(false)
  const codeInput = useRef<HTMLInputElement>(null)
  usePageTitle(t('recovery.card'))

  const receive = useCallback((result: Outcome) => {
    if (result.type === 'flow') setFlow(result.flow)
    else if (result.type === 'error' && result.id === 'session_already_available') setSignedIn(true)
    else setError(result.type === 'error' ? result : { id: 'upstream_error' })
  }, [])

  const restart = useCallback(async () => {
    setCode('')
    setSentTo('')
    setError(null)
    receive(await kratos.start(base, 'recovery'))
  }, [base, receive])

  useEffect(() => {
    let alive = true
    queueMicrotask(async () => {
      if (!alive) return
      if (givenFlow) {
        const result = await kratos.flow(base, 'recovery', givenFlow)
        if (!alive) return
        if (result.type !== 'expired') return receive(result)
        setNotice('expired')
      }
      if (alive) receive(await kratos.start(base, 'recovery'))
    })
    return () => {
      alive = false
    }
  }, [base, givenFlow, receive])

  const askingCode = Boolean(node(flow, 'code'))
  useEffect(() => {
    if (askingCode) codeInput.current?.focus()
  }, [askingCode])

  async function send(payload: Record<string, unknown>): Promise<boolean> {
    if (!flow || busy) return false
    setBusy(true)
    setNotice(null)
    setError(null)
    setScene('verifying')
    const result = await kratos.submit(base, 'recovery', flow, { method: 'code', ...payload })
    setBusy(false)
    if (result.type === 'redirect') {
      // Recovery ends with a session; Kratos sends it to the settings page.
      forgetMe()
      setScene('success')
      if (leaveToTrusted(result.url, base)) return true
      setScene('error')
      setError({ id: 'upstream_error' })
      return false
    }
    if (result.type === 'expired') {
      setScene('idle')
      setNotice('expired')
      await restart()
      return false
    }
    receive(result)
    const ok = result.type === 'flow' && !hasErrors(result.flow)
    setScene(ok ? 'idle' : 'error')
    return ok
  }

  async function sendEmail(event: FormEvent) {
    event.preventDefault()
    if (await send({ email: email.trim() })) setSentTo(email.trim())
  }

  async function sendCode(event: FormEvent) {
    event.preventDefault()
    if (!(await send({ code: code.replace(/\s/g, '') }))) {
      setCode('')
      codeInput.current?.focus()
    }
  }

  // Without an answer, the messages of the flow belong to an earlier attempt.
  const messages = error ? [] : messagesFor(flow, 'email', 'code').filter((m) => m.type === 'error')
  const feedback = (
    <>
      {notice && <Notice>{t(`recovery.${notice}`)}</Notice>}
      <Messages messages={messages} />
      {error && <Notice tone="error">{failure(error)}</Notice>}
    </>
  )

  return (
    <Stage title={t('recovery.title')} lead={t('recovery.lead')} scene={scene}>
      <h2 className="text-3xl leading-tight">{t(signedIn ? 'recovery.signed_in_title' : 'recovery.card')}</h2>
      {signedIn ? (
        <div className="mt-3 space-y-6">
          <p className="text-muted">{t('recovery.signed_in')}</p>
          <Link to="/settings/security" className="button button-primary w-full">
            {t('login.to_security')}
          </Link>
        </div>
      ) : !flow ? (
        <div className="mt-4">{error ? feedback : <Loading />}</div>
      ) : askingCode ? (
        <form className="mt-4 space-y-5" onSubmit={(event) => void sendCode(event)}>
          <p className="text-muted [overflow-wrap:anywhere]">
            {sentTo ? t('recovery.sent', { email: sentTo }) : t('recovery.enter')}
          </p>
          <Field
            ref={codeInput}
            label={t('recovery.code')}
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            mono
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          {feedback}
          <Button type="submit" className="w-full" busy={busy}>
            {t('recovery.verify')}
          </Button>
          {sentTo ? (
            <button
              type="button"
              className="link min-h-11 text-sm"
              disabled={busy}
              onClick={() => void send({ email: sentTo }).then((ok) => ok && setNotice('resent'))}
            >
              {t('recovery.resend')}
            </button>
          ) : (
            <button type="button" className="link min-h-11 text-sm" disabled={busy} onClick={() => void restart()}>
              {t('recovery.restart')}
            </button>
          )}
        </form>
      ) : (
        <form className="mt-4 space-y-5" onSubmit={(event) => void sendEmail(event)}>
          <Field
            label={t('recovery.email')}
            name="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          {feedback}
          <Button type="submit" className="w-full" busy={busy}>
            {t('recovery.send')}
          </Button>
        </form>
      )}
      {!signedIn && (
        <p className="mt-3">
          <Link to="/login" className="link inline-flex min-h-11 items-center text-sm">
            {t('recovery.to_login')}
          </Link>
        </p>
      )}
    </Stage>
  )
}
