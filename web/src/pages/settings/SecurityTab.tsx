import { useState, type FormEvent } from 'react'
import { Button, ConfirmDialog, CopyButton, CopyValue, Field, Messages, Notice, PasswordField } from '../../components/ui'
import { codeKey, useI18n } from '../../i18n'
import { messagesFor, node, nodeValue, type Flow, type UiMessage } from '../../lib/kratos'
import { useConfig, useMe } from '../../lib/session'
import { createPasskey, passkeyFailure, passkeysSupported, type PasskeyFailure } from '../../lib/webauthn'
import { Section } from './SettingsPage'
import { ownMessages, type Method, type Settings } from './useSettings'

interface Props {
  settings: Settings
}

export function SecurityTab({ settings }: Props) {
  // A new factor changes what the other sections offer, so they look at the newest flow.
  return (
    <>
      <Passkeys settings={settings} />
      <Totp settings={settings} />
      <Lookup settings={settings} />
      <Password settings={settings} />
    </>
  )
}

function Outcome({ settings, method, success, fields }: Props & { method: Method; success?: string | null; fields: string[] }) {
  const { t } = useI18n()
  const failure = settings.failure[method]
  return (
    <>
      <Messages messages={ownMessages(messagesFor(settings.flowOf(method), ...fields))} />
      {failure && <Notice tone="error">{failure === 'flow_expired' ? t('kratos.expired') : t(codeKey(failure))}</Notice>}
      {success && <Notice tone="success">{success}</Notice>}
    </>
  )
}

interface Passkey {
  id: string
  name: string
  addedAt: string
}

export function listPasskeys(flow: Flow): Passkey[] {
  return flow.ui.nodes
    .filter((n) => n.attributes.name === 'passkey_remove')
    .map((n) => {
      const context = n.meta.label?.context ?? {}
      return {
        id: String(n.attributes.value ?? ''),
        name: typeof context.display_name === 'string' ? context.display_name : '',
        addedAt: typeof context.added_at === 'string' ? context.added_at : '',
      }
    })
}

function Passkeys({ settings }: Props) {
  const { t, dateTime, rich } = useI18n()
  const flow = settings.flowOf('passkey')
  const [removing, setRemoving] = useState<Passkey | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [problem, setProblem] = useState<PasskeyFailure | null>(null)
  const [waiting, setWaiting] = useState(false)
  const keys = listPasskeys(flow)
  if (!node(flow, 'passkey_create_data') && !keys.length) return null

  // Kratos calls a passkey "unnamed" when it does not know the authenticator.
  const keyName = (key: Passkey) => (key.name && key.name !== 'unnamed' ? key.name : t('passkeys.unnamed'))

  async function add() {
    setSuccess(null)
    setProblem(null)
    setWaiting(true)
    try {
      // Always a fresh challenge: the page may have been open for a while.
      const result = await settings.submit('passkey', async (live) => ({
        passkey_settings_register: await createPasskey(nodeValue(live, 'passkey_create_data')),
      }))
      if (result?.state === 'success') setSuccess(t('passkeys.added'))
    } catch (error) {
      setProblem(passkeyFailure(error))
    } finally {
      setWaiting(false)
    }
  }

  async function remove(key: Passkey) {
    setSuccess(null)
    setProblem(null)
    const result = await settings.submit('passkey', { passkey_remove: key.id })
    setRemoving(null)
    if (result?.state === 'success') setSuccess(t('passkeys.removed'))
  }

  return (
    <Section title={t('passkeys.title')} body={t('passkeys.body')} status={keys.length > 0}>
      {keys.length ? (
        <ul className="panel divide-y divide-line">
          {keys.map((key) => (
            <li key={key.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 sm:px-5">
              <div className="min-w-0">
                <p className="font-semibold [overflow-wrap:anywhere]">{keyName(key)}</p>
                {key.addedAt && <p className="text-sm text-muted">{t('passkeys.added_on', { date: dateTime(key.addedAt) })}</p>}
              </div>
              <Button tone="danger" disabled={settings.busy !== null} onClick={() => setRemoving(key)}>
                <span>
                  {t('common.remove')} <span className="sr-only">{keyName(key)}</span>
                </span>
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p>{t('passkeys.empty')}</p>
      )}
      <Outcome settings={settings} method="passkey" success={success} fields={['passkey_settings_register', 'passkey_remove']} />
      {problem && <Notice tone="error">{t(`passkey.${problem}`)}</Notice>}
      {passkeysSupported() ? (
        <Button busy={settings.busy === 'passkey'} disabled={settings.busy !== null} onClick={() => void add()}>
          {t(waiting ? 'passkeys.adding' : 'passkeys.add')}
        </Button>
      ) : (
        <Notice>{t('passkey.unsupported')}</Notice>
      )}
      {removing && (
        <ConfirmDialog
          title={t('passkeys.remove_title')}
          body={rich('passkeys.remove_body', { name: <strong>{keyName(removing)}</strong> })}
          action={t('common.remove')}
          onClose={() => setRemoving(null)}
          onConfirm={() => remove(removing)}
        />
      )}
    </Section>
  )
}

function Totp({ settings }: Props) {
  const { t } = useI18n()
  const flow = settings.flowOf('totp')
  const [setup, setSetup] = useState(false)
  const [code, setCode] = useState('')
  const [asking, setAsking] = useState(false)
  const [success, setSuccess] = useState<string | null>(null)
  const active = Boolean(node(flow, 'totp_unlink'))
  const secret = node(flow, 'totp_secret_key')?.attributes.text?.text ?? ''
  const qr = node(flow, 'totp_qr')?.attributes.src ?? ''
  if (!active && !secret) return null

  async function begin() {
    setSuccess(null)
    // The key on screen has to belong to the flow that will verify it.
    if (await settings.open('totp')) setSetup(true)
  }

  async function verify(event: FormEvent) {
    event.preventDefault()
    const result = await settings.submit('totp', { totp_code: code.replace(/\s/g, '') })
    setCode('')
    if (result?.state === 'success') {
      setSetup(false)
      setSuccess(t('totp.enabled'))
    }
  }

  async function turnOff() {
    const result = await settings.submit('totp', { totp_unlink: true })
    setAsking(false)
    if (result?.state === 'success') setSuccess(t('totp.removed'))
  }

  return (
    <Section title={t('totp.title')} body={t('totp.body')} status={active}>
      {active ? (
        <>
          <p>{t('totp.on')}</p>
          <Outcome settings={settings} method="totp" success={success} fields={['totp_code']} />
          <Button tone="danger" disabled={settings.busy !== null} onClick={() => setAsking(true)}>
            {t('totp.remove')}
          </Button>
        </>
      ) : setup ? (
        <div className="panel grid gap-6 p-5 sm:grid-cols-[auto_minmax(0,1fr)] sm:p-6">
          <div className="self-start justify-self-center rounded-lg bg-white p-2 sm:justify-self-start">
            {qr.startsWith('data:image/png;base64,') && (
              <img src={qr} width={184} height={184} alt={t('totp.qr_alt')} className="size-46 [image-rendering:pixelated]" />
            )}
          </div>
          <form className="min-w-0 space-y-5" onSubmit={(event) => void verify(event)}>
            <p>{t('totp.scan')}</p>
            <CopyValue label={t('totp.manual')} value={secret.replace(/(.{4})(?=.)/g, '$1 ')} />
            <Field
              label={t('totp.code')}
              name="totp_code"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              mono
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
            <Outcome settings={settings} method="totp" fields={['totp_code']} />
            <div className="flex flex-wrap gap-3">
              <Button type="submit" busy={settings.busy === 'totp'} disabled={settings.busy !== null}>
                {t('totp.verify')}
              </Button>
              <Button tone="quiet" onClick={() => setSetup(false)}>
                {t('common.cancel')}
              </Button>
            </div>
          </form>
        </div>
      ) : (
        <>
          <p>{t('totp.off')}</p>
          <Outcome settings={settings} method="totp" success={success} fields={[]} />
          <Button tone="quiet" onClick={() => void begin()}>
            {t('totp.setup')}
          </Button>
        </>
      )}
      {asking && (
        <ConfirmDialog
          title={t('totp.remove_title')}
          body={t('totp.remove_body')}
          action={t('totp.remove')}
          onClose={() => setAsking(false)}
          onConfirm={turnOff}
        />
      )}
    </Section>
  )
}

const USED = 1050014

export interface RecoveryCode {
  text: string
  used: boolean
}

export function readCodes(flow: Flow): RecoveryCode[] {
  const secrets = node(flow, 'lookup_secret_codes')?.attributes.text?.context?.secrets
  if (!Array.isArray(secrets)) return []
  return (secrets as UiMessage[]).map((s) => ({
    used: s.id === USED,
    text: s.id === USED ? '' : typeof s.context?.secret === 'string' ? s.context.secret : s.text,
  }))
}

function Lookup({ settings }: Props) {
  const { t } = useI18n()
  const { brand_name: brand } = useConfig()
  const flow = settings.flowOf('lookup_secret')
  const [hidden, setHidden] = useState(false)
  const [asking, setAsking] = useState<'disable' | 'regenerate' | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const pending = Boolean(node(flow, 'lookup_secret_confirm'))
  const active = Boolean(node(flow, 'lookup_secret_disable') ?? node(flow, 'lookup_secret_reveal'))
  const codes = hidden ? [] : readCodes(flow)
  if (!pending && !active && !node(flow, 'lookup_secret_regenerate')) return null
  const busy = settings.busy !== null

  async function act(field: string, done?: string) {
    setSuccess(null)
    const result = await settings.submit('lookup_secret', { [field]: true })
    setAsking(null)
    if (!result) return
    setHidden(false)
    if (done) {
      setSuccess(done)
      setHidden(true)
    }
  }

  async function regenerate() {
    // Kratos offers "regenerate" only after "reveal", so ask for both in turn.
    if (!node(settings.flowOf('lookup_secret'), 'lookup_secret_regenerate')) {
      if (!(await settings.submit('lookup_secret', { lookup_secret_reveal: true }))) return setAsking(null)
    }
    await act('lookup_secret_regenerate')
  }

  function download() {
    const lines = [t('lookup.file_header', { brand }), '', ...codes.filter((c) => !c.used).map((c) => c.text), '']
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'recovery-codes.txt'
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <Section title={t('lookup.title')} body={t('lookup.body')} status={active}>
      <p>{t(pending ? 'lookup.pending' : active ? 'lookup.on' : 'lookup.off')}</p>
      {codes.length > 0 && (
        <div className="panel p-4 sm:p-5">
          <ol className="grid grid-cols-2 gap-x-6 gap-y-2.5 font-mono text-base sm:grid-cols-3" aria-label={t('lookup.title')}>
            {codes.map((code, i) => (
              <li key={i} className={code.used ? 'text-muted' : 'select-all'}>
                {code.used ? t('lookup.used') : code.text}
              </li>
            ))}
          </ol>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            {pending && (
              <Button busy={busy} onClick={() => void act('lookup_secret_confirm', t('lookup.confirmed'))}>
                {t('lookup.confirm')}
              </Button>
            )}
            <CopyButton text={codes.filter((c) => !c.used).map((c) => c.text).join('\n')} />
            <Button tone="quiet" onClick={download}>
              {t('lookup.download')}
            </Button>
          </div>
        </div>
      )}
      <Outcome settings={settings} method="lookup_secret" success={success} fields={[]} />
      {!pending && (
        <div className="flex flex-wrap gap-3">
          {!active && (
            <Button tone="quiet" busy={settings.busy === 'lookup_secret'} disabled={busy} onClick={() => void act('lookup_secret_regenerate')}>
              {t('lookup.generate')}
            </Button>
          )}
          {active && (
            <>
              {codes.length ? (
                <Button tone="quiet" onClick={() => setHidden(true)}>
                  {t('lookup.hide')}
                </Button>
              ) : (
                <Button tone="quiet" disabled={busy} onClick={() => void act('lookup_secret_reveal')}>
                  {t('lookup.reveal')}
                </Button>
              )}
              <Button tone="quiet" disabled={busy} onClick={() => setAsking('regenerate')}>
                {t('lookup.regenerate')}
              </Button>
              <Button tone="danger" disabled={busy} onClick={() => setAsking('disable')}>
                {t('lookup.disable')}
              </Button>
            </>
          )}
        </div>
      )}
      {asking && (
        <ConfirmDialog
          title={t(`lookup.${asking}_title`)}
          body={t(`lookup.${asking}_body`)}
          action={t(`lookup.${asking}`)}
          onClose={() => setAsking(null)}
          onConfirm={() => (asking === 'disable' ? act('lookup_secret_disable', t('lookup.disabled')) : regenerate())}
        />
      )}
    </Section>
  )
}

function Password({ settings }: Props) {
  const { t, message } = useI18n()
  const me = useMe()
  const [password, setPassword] = useState('')
  const [success, setSuccess] = useState<string | null>(null)
  const flow = settings.flowOf('password')
  const field = node(flow, 'password')
  if (!field) return null
  const problem = field.messages.find((m) => m.type === 'error')
  const identity = me.status === 'ready' ? me.me.identity : null

  async function save(event: FormEvent) {
    event.preventDefault()
    setSuccess(null)
    const result = await settings.submit('password', { password })
    if (result?.state === 'success') {
      setPassword('')
      setSuccess(t('password.saved'))
    }
  }

  return (
    <Section title={t('password.title')} body={t('password.body')}>
      <form className="max-w-lg space-y-5" onSubmit={(event) => void save(event)}>
        <input
          className="sr-only"
          type="text"
          autoComplete="username"
          value={identity?.username || identity?.email || ''}
          readOnly
          tabIndex={-1}
          aria-hidden="true"
        />
        <PasswordField
          label={t('password.new')}
          name="password"
          autoComplete="new-password"
          required
          value={password}
          error={problem && message(problem)}
          onChange={(event) => setPassword(event.target.value)}
        />
        <Outcome settings={settings} method="password" success={success} fields={[]} />
        <Button type="submit" busy={settings.busy === 'password'} disabled={settings.busy !== null}>
          {t('password.save')}
        </Button>
      </form>
    </Section>
  )
}
