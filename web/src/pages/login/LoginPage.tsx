import { useEffect, useRef, useState, type FormEvent } from 'react'
import { usePageTitle } from '../../components/Shell'
import { Stage } from '../../components/Stage'
import { Button, Field, Loading, Messages, Notice, PasswordField, TabPanel, Tabs } from '../../components/ui'
import { useI18n, type Key } from '../../i18n'
import { messagesFor, node, nodeValue, type Flow, type UiMessage } from '../../lib/kratos'
import { Link, useRoute } from '../../lib/router'
import { useConfig } from '../../lib/session'
import { readLoginParams, useLogin, type Fatal, type Login } from './useLogin'

const FATAL: Record<Fatal, { title: Key; body: Key }> = {
  challenge: { title: 'login.fatal_challenge_title', body: 'login.fatal_challenge' },
  second: { title: 'login.fatal_second_title', body: 'login.fatal_second' },
  loop: { title: 'login.fatal_loop_title', body: 'login.fatal_loop' },
  upstream: { title: 'login.fatal_upstream_title', body: 'login.fatal_upstream' },
}

export function LoginPage() {
  const { t, rich } = useI18n()
  const { query } = useRoute()
  const { brand_name: brand } = useConfig()
  // The URL is read once: finishing the flow must not restart it.
  const [params] = useState(() => readLoginParams(query))
  const login = useLogin(params)
  const { flow, client, fatal, done } = login
  const second = flow?.requested_aal === 'aal2'
  const refresh = Boolean(flow?.refresh)

  const cardTitle = t(second ? 'login.card_second' : refresh ? 'login.card_refresh' : 'login.card')
  usePageTitle(cardTitle)

  // Moves focus to the new form when the second step replaces the first.
  const heading = useRef<HTMLHeadingElement>(null)
  const seenSecond = useRef(second)
  useEffect(() => {
    if (second !== seenSecond.current && !flow?.ui.messages?.some((m) => m.type === 'error')) heading.current?.focus()
    seenSecond.current = second
  }, [second, flow])

  const title = done
    ? t('login.title_done')
    : second && !fatal
      ? t('login.title_second')
      : refresh
        ? t('login.title_refresh')
        : client
          ? rich('login.title_app', { app: <em className="name">{client.name}</em> })
          : t('login.title')
  const lead = second
    ? t('login.lead_second')
    : refresh && !params.challenge
      ? t('login.lead_refresh')
      : client
        ? t('login.lead_app', { brand })
        : t('login.lead', { brand })

  return (
    <Stage title={title} lead={lead} scene={login.scene}>
      {fatal ? (
        <FatalCard kind={fatal} login={login} />
      ) : (
        <>
          <h2 ref={heading} tabIndex={-1} className="text-3xl leading-tight">
            {cardTitle}
          </h2>
          {!flow ? (
            <Loading />
          ) : second ? (
            <SecondStep key="second" flow={flow} login={login} />
          ) : (
            <FirstStep key="first" flow={flow} login={login} />
          )}
        </>
      )}
      <p role="status" className="sr-only">
        {login.scene === 'waiting' && t('login.passkey_waiting')}
        {login.scene === 'verifying' && t('login.verifying')}
        {done && t('login.title_done')}
      </p>
    </Stage>
  )
}

function FatalCard({ kind, login }: { kind: Fatal; login: Login }) {
  const { t } = useI18n()
  const { title, body } = FATAL[kind]
  return (
    <div role="alert">
      <h2 className="text-3xl leading-tight">{t(title)}</h2>
      <p className="mt-3 text-muted">{t(body)}</p>
      <div className="mt-6 flex flex-wrap items-center gap-4">
        {kind === 'upstream' && <Button onClick={login.retry}>{t('common.retry')}</Button>}
        {kind === 'second' && (
          <Link to="/settings/security" className="button button-primary">
            {t('login.to_security')}
          </Link>
        )}
        {kind === 'loop' && (
          <Link to="/settings" className="button button-primary">
            {t('login.to_account')}
          </Link>
        )}
        {(kind === 'second' || kind === 'loop') && (
          <Button tone="quiet" busy={login.busy === 'switch'} onClick={() => void login.switchAccount()}>
            {t('login.other_account')}
          </Button>
        )}
      </div>
    </div>
  )
}

/** What went wrong or changed, inside the card and next to the form. */
function Feedback({ login, messages }: { login: Login; messages: UiMessage[] }) {
  const { t, failure } = useI18n()
  // The heading already says why this flow exists. Without an answer, the
  // messages of the flow belong to an earlier attempt.
  const relevant = login.offline ? [] : messages.filter((m) => m.id !== 1010003 && m.id !== 1010004)
  if (!login.notice && !login.passkeyError && !login.offline && !relevant.length) return null
  return (
    <div className="space-y-3">
      {login.notice && <Notice>{t(`login.${login.notice}`)}</Notice>}
      {login.passkeyError && <Notice tone="error">{t(`passkey.${login.passkeyError}`)}</Notice>}
      {login.offline && <Notice tone="error">{failure(login.offline)}</Notice>}
      <Messages messages={relevant} />
    </div>
  )
}

type FirstTab = 'passkey' | 'password'

function FirstStep({ flow, login }: { flow: Flow; login: Login }) {
  const { t } = useI18n()
  const offersPasskey = Boolean(nodeValue(flow, 'passkey_challenge'))
  const offersPassword = Boolean(node(flow, 'password'))
  const knownIdentifier = flow.refresh ? nodeValue(flow, 'identifier') : ''

  const [chosen, setChosen] = useState<FirstTab | null>(null)
  const [typed, setTyped] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const passwordInput = useRef<HTMLInputElement>(null)

  const preferred: FirstTab = offersPasskey && (login.canUsePasskey || !offersPassword) ? 'passkey' : 'password'
  const wanted = chosen ?? preferred
  const tab: FirstTab = wanted === 'passkey' ? (offersPasskey ? 'passkey' : 'password') : offersPassword ? 'password' : 'passkey'
  const identifier = typed ?? nodeValue(flow, 'identifier')

  const { startAutofill, busy } = login
  const autofillWanted = tab === 'password' && offersPasskey && !flow.refresh && busy === null
  useEffect(() => (autofillWanted ? startAutofill() : undefined), [autofillWanted, startAutofill])

  if (!offersPasskey && !offersPassword) {
    return (
      <div className="mt-5">
        <Notice tone="error">{t('login.no_methods')}</Notice>
      </div>
    )
  }

  const feedback = (
    <Feedback login={login} messages={messagesFor(flow, 'identifier', 'password', 'passkey_login')} />
  )

  async function submit(event: FormEvent) {
    event.preventDefault()
    const accepted = await login.signInWithPassword(knownIdentifier || identifier.trim(), password)
    if (!accepted) {
      setPassword('')
      passwordInput.current?.focus()
    }
  }

  const passkeyPanel = (
    <div className="space-y-5">
      <p className="text-muted">{t(login.canUsePasskey ? 'login.passkey_body' : 'login.passkey_unsupported')}</p>
      {feedback}
      <Button
        className="w-full"
        disabled={!login.canUsePasskey || busy !== null}
        busy={busy === 'passkey'}
        onClick={() => void login.signInWithPasskey()}
      >
        {t(login.scene === 'waiting' ? 'login.passkey_waiting' : busy === 'passkey' ? 'login.verifying' : 'login.passkey_button')}
      </Button>
    </div>
  )

  const passwordPanel = (
    <form className="space-y-5" onSubmit={(event) => void submit(event)}>
      {knownIdentifier ? (
        // Lets a password manager pick the right entry.
        <input className="sr-only" type="text" autoComplete="username" value={knownIdentifier} readOnly tabIndex={-1} aria-hidden="true" />
      ) : (
        <Field
          label={t('login.identifier')}
          name="identifier"
          autoComplete="username webauthn"
          autoCapitalize="none"
          spellCheck={false}
          required
          value={identifier}
          onChange={(event) => setTyped(event.target.value)}
        />
      )}
      <PasswordField
        ref={passwordInput}
        label={t('login.password')}
        name="password"
        autoComplete="current-password"
        required
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        aside={
          !flow.refresh && (
            <Link to="/recovery" className="link -my-3 inline-flex min-h-11 items-center text-sm">
              {t('login.forgot')}
            </Link>
          )
        }
      />
      {feedback}
      <Button type="submit" className="w-full" busy={busy === 'password'} disabled={busy !== null}>
        {t(busy === 'password' ? 'login.verifying' : flow.refresh ? 'login.confirm_button' : 'login.password_button')}
      </Button>
    </form>
  )

  return (
    <div className="mt-4">
      {knownIdentifier && (
        <p className="mb-4 text-muted [overflow-wrap:anywhere]">{t('login.signed_in_as', { name: knownIdentifier })}</p>
      )}
      {offersPasskey && offersPassword ? (
        <>
          <Tabs<FirstTab>
            idBase="login"
            label={t('login.methods')}
            items={[
              { id: 'passkey', label: t('login.tab_passkey') },
              { id: 'password', label: t('login.tab_password') },
            ]}
            current={tab}
            onChange={setChosen}
            disabled={busy !== null}
          />
          <TabPanel idBase="login" id={tab} className="pt-6">
            {tab === 'passkey' ? passkeyPanel : passwordPanel}
          </TabPanel>
        </>
      ) : offersPasskey ? (
        passkeyPanel
      ) : (
        passwordPanel
      )}
      {flow.refresh && <OtherAccount login={login} />}
    </div>
  )
}

function OtherAccount({ login }: { login: Login }) {
  const { t } = useI18n()
  return (
    <button
      type="button"
      className="link mt-4 min-h-11 text-sm"
      disabled={login.busy !== null}
      onClick={() => void login.switchAccount()}
    >
      {t('login.other_account')}
    </button>
  )
}

type SecondTab = 'totp' | 'lookup_secret'

function SecondStep({ flow, login }: { flow: Flow; login: Login }) {
  const { t } = useI18n()
  const tabs = [
    ...(node(flow, 'totp_code') ? [{ id: 'totp' as const, label: t('login.tab_totp') }] : []),
    ...(node(flow, 'lookup_secret') ? [{ id: 'lookup_secret' as const, label: t('login.tab_lookup') }] : []),
  ]
  const [chosen, setChosen] = useState<SecondTab | null>(null)
  const [code, setCode] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const tab = tabs.find((item) => item.id === chosen)?.id ?? tabs[0]?.id ?? 'totp'
  const totp = tab === 'totp'

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!(await login.verifySecondStep(tab, code))) {
      setCode('')
      input.current?.focus()
    }
  }

  const form = (
    <form className="space-y-5" onSubmit={(event) => void submit(event)}>
      <Field
        key={tab}
        ref={input}
        label={t(totp ? 'login.totp' : 'login.lookup')}
        hint={t(totp ? 'login.totp_hint' : 'login.lookup_hint')}
        name={totp ? 'totp_code' : 'lookup_secret'}
        autoComplete={totp ? 'one-time-code' : 'off'}
        inputMode={totp ? 'numeric' : 'text'}
        autoCapitalize="none"
        spellCheck={false}
        required
        mono
        value={code}
        onChange={(event) => setCode(event.target.value)}
      />
      <Feedback login={login} messages={messagesFor(flow, totp ? 'totp_code' : 'lookup_secret')} />
      <Button type="submit" className="w-full" busy={login.busy === 'second'} disabled={login.busy !== null}>
        {t(login.busy === 'second' ? 'login.verifying' : 'login.second_button')}
      </Button>
    </form>
  )

  return (
    <div className="mt-4">
      {tabs.length > 1 ? (
        <>
          <Tabs
            idBase="second"
            label={t('login.second_methods')}
            items={tabs}
            current={tab}
            onChange={(id) => {
              setChosen(id)
              setCode('')
            }}
            disabled={login.busy !== null}
          />
          <TabPanel idBase="second" id={tab} className="pt-6">
            {form}
          </TabPanel>
        </>
      ) : (
        form
      )}
      <OtherAccount login={login} />
    </div>
  )
}
