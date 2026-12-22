import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button, Field, Messages, Notice } from '../../components/ui'
import { codeKey, hasKey, useI18n, type Translator } from '../../i18n'
import type { Flow, UiNode } from '../../lib/kratos'
import { refreshMe, type MeState } from '../../lib/session'
import { Section } from './SettingsPage'
import { ownMessages, type Settings } from './useSettings'

const DRAFT_KEY = 'portal.profile_draft'

const LABELS: Record<string, Parameters<Translator['t']>[0]> = {
  'traits.name': 'profile.name',
  'traits.name.first': 'profile.first_name',
  'traits.name.last': 'profile.last_name',
  'traits.username': 'profile.username',
}

const traitNodes = (flow: Flow) =>
  flow.ui.nodes.filter((n) => n.group === 'profile' && n.attributes.name?.startsWith('traits.'))

const rank = (node: UiNode) => (node.attributes.name?.startsWith('traits.name') ? 0 : 1)

/** `{"traits.name.first": "Ada"}` → `{name: {first: "Ada"}}` */
export function nestTraits(values: Record<string, unknown>): Record<string, unknown> {
  const traits: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(values)) {
    const keys = name.split('.').slice(1)
    const last = keys.pop()
    if (!last) continue
    let target = traits
    for (const key of keys) target = (target[key] ??= {}) as Record<string, unknown>
    target[last] = value
  }
  return traits
}

/**
 * Unsaved edits survive the trip to "confirm it's you" and back, whichever
 * section asked for it. Holds only what this form shows, in this tab.
 */
const draft = {
  read(): Record<string, unknown> {
    try {
      const value: unknown = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? '{}')
      return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
    } catch {
      return {}
    }
  },
  write(edits: Record<string, unknown> | null) {
    try {
      if (edits) sessionStorage.setItem(DRAFT_KEY, JSON.stringify(edits))
      else sessionStorage.removeItem(DRAFT_KEY)
    } catch {
      // The person then has to type the change again.
    }
  },
}

export function ProfileTab({ settings, me }: { settings: Settings; me: MeState }) {
  const { t, message } = useI18n()
  const flow = settings.flowOf('profile')
  const [edits, setEdits] = useState<Record<string, unknown>>(draft.read)
  const [restored, setRestored] = useState(() => Object.keys(edits).length > 0)
  const [saved, setSaved] = useState(false)
  const failure = settings.failure.profile
  // Names first, whatever order the identity schema has.
  const nodes = traitNodes(flow).sort((a, b) => rank(a) - rank(b))

  const latest = useRef(edits)
  useEffect(() => {
    latest.current = edits
  }, [edits])
  useEffect(() => {
    draft.write(null)
    return () => {
      const leavingToConfirm = window.location.pathname === '/login'
      if (leavingToConfirm && Object.keys(latest.current).length) draft.write(latest.current)
    }
  }, [])

  const label = (node: UiNode) => {
    const key = LABELS[node.attributes.name ?? '']
    return key && hasKey(key) ? t(key) : (node.meta.label?.text ?? node.attributes.name ?? '')
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    setSaved(false)
    setRestored(false)
    const result = await settings.submit('profile', (live) => {
      const values: Record<string, unknown> = {}
      for (const { attributes } of traitNodes(live)) {
        const name = attributes.name ?? ''
        const value = name in edits ? edits[name] : attributes.value
        // An emptied optional field is removed, not stored as "".
        if (value !== undefined && value !== '') values[name] = attributes.type === 'number' ? Number(value) : value
      }
      return Promise.resolve({ traits: nestTraits(values) })
    })
    if (result?.state === 'success') {
      setEdits({})
      setSaved(true)
      void refreshMe()
    }
  }

  const email = nodes.find((n) => n.attributes.name === 'traits.email')
  const identity = me.status === 'ready' ? me.me : null

  return (
    <>
      <Section title={t('profile.title')} body={t('profile.body')}>
        <form className="max-w-lg space-y-5" onSubmit={(event) => void save(event)}>
          {/* No `pattern`: schema expressions are not always valid HTML patterns. Kratos validates. */}
          {nodes
            .filter((n) => n !== email)
            .map((n) => {
              const { name = '', type, value, required, disabled } = n.attributes
              const current = name in edits ? edits[name] : value
              const problem = n.messages.find((m) => m.type === 'error')
              if (type === 'hidden') return null
              if (type === 'checkbox') {
                return (
                  <label key={name} className="flex items-center gap-3 py-2">
                    <input
                      type="checkbox"
                      className="check"
                      checked={current === true}
                      onChange={(event) => setEdits({ ...edits, [name]: event.target.checked })}
                    />
                    {label(n)}
                  </label>
                )
              }
              return (
                <Field
                  key={name}
                  name={name}
                  label={label(n)}
                  type={type === 'number' ? 'number' : 'text'}
                  hint={name === 'traits.username' ? t('profile.username_hint') : undefined}
                  error={problem && message(problem)}
                  autoComplete={{ 'traits.name': 'name', 'traits.username': 'username' }[name] ?? 'off'}
                  {...(name === 'traits.username' ? { autoCapitalize: 'none', spellCheck: false } : {})}
                  required={required}
                  disabled={disabled}
                  value={current === undefined || current === null ? '' : String(current)}
                  onChange={(event) => {
                    setSaved(false)
                    setEdits({ ...edits, [name]: event.target.value })
                  }}
                />
              )
            })}
          {email && (
            <Field
              label={t('profile.email')}
              value={String(email.attributes.value ?? '')}
              readOnly
              autoComplete="email"
              hint={t('profile.email_hint')}
              aside={
                identity && (
                  <span className={identity.identity.email_verified ? 'text-sm font-semibold text-good' : 'text-sm text-muted'}>
                    {t(identity.identity.email_verified ? 'profile.verified' : 'profile.unverified')}
                  </span>
                )
              }
            />
          )}
          {restored && <Notice>{t('settings.confirmed')}</Notice>}
          <Messages messages={ownMessages(flow.ui.messages ?? [])} />
          {failure && <Notice tone="error">{failure === 'flow_expired' ? t('kratos.expired') : t(codeKey(failure))}</Notice>}
          {saved && <Notice tone="success">{t('common.saved')}</Notice>}
          <Button type="submit" busy={settings.busy === 'profile'}>
            {t('common.save')}
          </Button>
        </form>
      </Section>
      {identity && (
        <Section title={t('profile.access_title')} body={t('profile.access_body')}>
          <dl className="space-y-5">
            <div>
              <dt className="font-semibold">{t('profile.role')}</dt>
              <dd className="mt-1">{identity.is_admin ? t('role.admin') : identity.role === 'user' || !identity.role ? t('role.user') : identity.role}</dd>
            </div>
            <div>
              <dt className="font-semibold">{t('profile.apps')}</dt>
              <dd className="mt-2">
                {identity.apps.length ? (
                  <ul className="flex flex-wrap gap-2">
                    {identity.apps.map((app) => (
                      <li key={app} className="name rounded-lg border border-line bg-surface px-3.5 py-1 text-xl">
                        {app}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted">{t('profile.no_apps')}</p>
                )}
              </dd>
            </div>
          </dl>
        </Section>
      )}
    </>
  )
}
