import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button, Check, ConfirmDialog, CopyValue, Dialog, Field, Loading, Notice, SelectField, TagField, TextArea } from '../../components/ui'
import { codeKey, useI18n } from '../../i18n'
import { api, ApiError, type AuthMethod, type ClientInput, type OidcClient } from '../../lib/api'
import { isRedirectUri } from '../../lib/redirects'
import { FeedbackLine, Warnings, type Feedback } from './AdminPage'
import { changes, useAction } from './useAction'
import { Cell, Th } from './UsersTab'

const GRANTS = ['authorization_code', 'refresh_token', 'client_credentials'] as const
const AUTH: AuthMethod[] = ['client_secret_basic', 'client_secret_post', 'none']

const nameOf = (client: OidcClient) => client.client_name || client.client_id

interface Secret {
  client: OidcClient
  value: string
}

export function ClientsTab() {
  const { t, date } = useI18n()
  const [clients, setClients] = useState<OidcClient[] | null>(null)
  const [next, setNext] = useState('')
  const [version, setVersion] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<OidcClient | null>(null)
  const [secret, setSecret] = useState<Secret | null>(null)
  const [feedback, setFeedback] = useState<Feedback>(null)
  const [warnings, setWarnings] = useState<string[]>([])

  // Which load the list belongs to; a late page of an older one is dropped.
  const current = useRef(0)

  useEffect(() => {
    current.current += 1
    let alive = true
    api.clients().then(
      (page) => {
        if (!alive) return
        setError(null)
        setClients(page.clients)
        setNext(page.next_page_token)
      },
      (failure: unknown) => {
        if (alive) setError(failure instanceof ApiError ? failure.code : 'upstream_error')
      },
    )
    return () => {
      alive = false
    }
  }, [version])

  async function loadMore() {
    const asked = current.current
    setMore(true)
    try {
      const page = await api.clients(next)
      if (asked !== current.current) return
      setClients((old) => [...(old ?? []), ...page.clients])
      setNext(page.next_page_token)
    } catch (failure) {
      if (asked === current.current) setError(failure instanceof ApiError ? failure.code : 'upstream_error')
    } finally {
      setMore(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <Button className="w-full sm:w-auto" onClick={() => setCreating(true)}>
          {t('clients.new')}
        </Button>
      </div>
      <FeedbackLine feedback={feedback} />
      <Warnings codes={warnings} />
      {error && <Notice tone="error">{t(codeKey(error))}</Notice>}

      {!clients ? (
        !error && <Loading />
      ) : clients.length === 0 ? (
        <p className="max-w-md py-10 font-serif text-2xl text-muted">{t('clients.empty')}</p>
      ) : (
        <div className="panel overflow-hidden">
          <table className="block w-full text-left md:table md:table-fixed">
            <caption className="sr-only">{t('clients.table')}</caption>
            <thead className="sr-only md:not-sr-only md:table-header-group">
              <tr className="border-b border-line text-sm text-muted">
                <Th className="w-[26%] pl-5">{t('clients.name')}</Th>
                <Th className="w-[30%]">{t('clients.id')}</Th>
                <Th className="w-[20%]">{t('clients.type')}</Th>
                <Th className="w-[12%]">{t('clients.consent')}</Th>
                <Th className="w-[12%]">{t('clients.created')}</Th>
              </tr>
            </thead>
            <tbody className="block divide-y divide-line md:table-row-group">
              {clients.map((client) => (
                <tr key={client.client_id} className="relative grid grid-cols-2 gap-x-4 gap-y-3 px-4 py-4 hover:bg-inset md:table-row md:p-0">
                  <td className="col-span-2 block md:table-cell md:py-3 md:pr-4 md:pl-5">
                    <button
                      type="button"
                      onClick={() => setEditing(client)}
                      className="name text-left text-2xl leading-tight after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent"
                    >
                      {nameOf(client)}
                    </button>
                  </td>
                  <Cell className="col-span-2" label={t('clients.id')}>
                    <code className="font-mono text-sm break-all">{client.client_id}</code>
                  </Cell>
                  <Cell className="col-span-2" label={t('clients.type')}>
                    {AUTH.includes(client.token_endpoint_auth_method) ? t(`clients.auth_${client.token_endpoint_auth_method}`) : client.token_endpoint_auth_method}
                  </Cell>
                  <Cell label={t('clients.consent')}>{t(client.skip_consent || client.trusted ? 'common.no' : 'common.yes')}</Cell>
                  <Cell label={t('clients.created')}>{date(client.created_at)}</Cell>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {next && (
        <Button tone="quiet" busy={more} onClick={() => void loadMore()}>
          {t('admin.load_more')}
        </Button>
      )}

      {creating && (
        <ClientDrawer
          onClose={() => setCreating(false)}
          onSaved={(client, value, codes) => {
            setCreating(false)
            setWarnings(codes)
            setFeedback({ tone: 'success', text: t('clients.created_notice', { name: nameOf(client) }) })
            setVersion((v) => v + 1)
            if (value) setSecret({ client, value })
          }}
        />
      )}
      {editing && (
        <ClientDrawer
          key={editing.client_id}
          client={editing}
          onClose={() => setEditing(null)}
          onSaved={(client) => {
            setClients((old) => (old ?? []).map((c) => (c.client_id === client.client_id ? client : c)))
            setEditing(client)
          }}
          onDeleted={(codes) => {
            setEditing(null)
            setWarnings(codes)
            setFeedback({ tone: 'success', text: t('clients.deleted') })
            setVersion((v) => v + 1)
          }}
        />
      )}
      {/* Closing drops the only copy of the secret that this page holds. */}
      {secret && <SecretDialog secret={secret} onClose={() => setSecret(null)} />}
    </div>
  )
}

const lines = (text: string) => text.split(/\s+/).filter(Boolean)

function toForm(client?: OidcClient) {
  return {
    client_name: client?.client_name ?? '',
    client_id: '',
    client_uri: client?.client_uri ?? '',
    redirects: (client?.redirect_uris ?? []).join('\n'),
    logout_redirects: (client?.post_logout_redirect_uris ?? []).join('\n'),
    grant_types: client?.grant_types ?? ['authorization_code', 'refresh_token'],
    scopes: lines(client?.scope ?? 'openid email profile offline_access'),
    auth: client?.token_endpoint_auth_method ?? ('client_secret_basic' as AuthMethod),
    skip_consent: client?.skip_consent ?? false,
  }
}

type Form = ReturnType<typeof toForm>

const toInput = (form: Form): ClientInput => ({
  client_name: form.client_name.trim(),
  client_uri: form.client_uri.trim(),
  redirect_uris: lines(form.redirects),
  post_logout_redirect_uris: lines(form.logout_redirects),
  grant_types: form.grant_types,
  scope: form.scopes.join(' '),
  token_endpoint_auth_method: form.auth,
  skip_consent: form.skip_consent,
})

function ClientDrawer({
  client,
  onClose,
  onSaved,
  onDeleted,
}: {
  client?: OidcClient
  onClose: () => void
  onSaved: (client: OidcClient, secret: string, warnings: string[]) => void
  onDeleted?: (warnings: string[]) => void
}) {
  const { t } = useI18n()
  const action = useAction()
  const [form, setForm] = useState(() => toForm(client))
  const [deleting, setDeleting] = useState(false)
  const set = (part: Partial<Form>) => setForm({ ...form, ...part })
  const patch = client ? changes(toInput(toForm(client)), toInput(form)) : null
  const [checked, setChecked] = useState(false)
  const badUri = (text: string) => {
    const uri = checked ? lines(text).find((line) => !isRedirectUri(line)) : undefined
    return uri && t('clients.redirect_invalid', { uri })
  }
  const signsPeopleIn = form.grant_types.includes('authorization_code')

  async function save(event: FormEvent) {
    event.preventDefault()
    setChecked(true)
    if ([...lines(form.redirects), ...lines(form.logout_redirects)].some((uri) => !isRedirectUri(uri))) return
    if (client && patch) {
      const result = await action.run(() => api.updateClient(client.client_id, patch), t('clients.updated'))
      if (result) {
        setForm(toForm(result.client))
        onSaved(result.client, '', [])
      }
      return
    }
    const id = form.client_id.trim()
    const result = await action.run(() => api.createClient({ ...toInput(form), ...(id ? { client_id: id } : {}) }))
    if (result) onSaved(result.client, result.client_secret, result.warnings ?? [])
  }

  return (
    <Dialog variant="drawer" title={client ? <span className="name">{nameOf(client)}</span> : t('clients.new')} onClose={onClose}>
      <form className="mt-6 space-y-5" onSubmit={(event) => void save(event)}>
        {client && <CopyValue label={t('clients.id')} value={client.client_id} />}
        {client?.trusted && <Notice>{t('clients.trusted')}</Notice>}
        <Field label={t('clients.field_name')} required value={form.client_name} onChange={(e) => set({ client_name: e.target.value })} autoComplete="off" error={action.fieldError('client_name')} />
        {!client && (
          <Field label={t('clients.field_id')} optional mono value={form.client_id} onChange={(e) => set({ client_id: e.target.value })} autoComplete="off" autoCapitalize="none" spellCheck={false} hint={t('clients.field_id_hint')} error={action.fieldError('client_id')} />
        )}
        <Field label={t('clients.field_uri')} optional type="url" value={form.client_uri} onChange={(e) => set({ client_uri: e.target.value })} autoComplete="off" placeholder="https://app.example.com" error={action.fieldError('client_uri')} />
        <TextArea label={t('clients.redirects')} required={signsPeopleIn} value={form.redirects} onChange={(e) => set({ redirects: e.target.value })} hint={t('clients.redirects_hint')} placeholder="https://app.example.com/callback" error={badUri(form.redirects) ?? action.fieldError('redirect_uris')} />
        <TextArea label={t('clients.logout_redirects')} optional value={form.logout_redirects} onChange={(e) => set({ logout_redirects: e.target.value })} error={badUri(form.logout_redirects) ?? action.fieldError('post_logout_redirect_uris')} />
        <fieldset>
          <legend className="mb-1 font-semibold">{t('clients.grants')}</legend>
          {GRANTS.map((grant) => (
            <Check
              key={grant}
              label={t(`clients.grant_${grant}`)}
              checked={form.grant_types.includes(grant)}
              // A public client has no credentials of its own to present.
              disabled={grant === 'client_credentials' && form.auth === 'none'}
              onChange={(e) => set({ grant_types: e.target.checked ? [...form.grant_types, grant] : form.grant_types.filter((g) => g !== grant) })}
            />
          ))}
          {action.fieldError('grant_types') && <p className="text-sm font-semibold text-bad">{action.fieldError('grant_types')}</p>}
        </fieldset>
        <SelectField
          label={t('clients.auth')}
          value={form.auth}
          onChange={(e) => {
            const auth = e.target.value as AuthMethod
            set({ auth, ...(auth === 'none' ? { grant_types: form.grant_types.filter((g) => g !== 'client_credentials') } : {}) })
          }}
        >
          {(AUTH.includes(form.auth) ? AUTH : [form.auth, ...AUTH]).map((method) => (
            <option key={method} value={method}>
              {AUTH.includes(method) ? t(`clients.auth_${method}`) : method}
            </option>
          ))}
        </SelectField>
        <TagField mono label={t('clients.scopes')} hint={t('clients.scopes_hint')} values={form.scopes} onChange={(scopes) => set({ scopes })} />
        <Check label={t('clients.skip')} hint={t('clients.skip_hint')} checked={form.skip_consent} onChange={(e) => set({ skip_consent: e.target.checked })} />
        <FeedbackLine feedback={action.feedback} />
        <Warnings codes={action.warnings} />
        <div className="flex flex-wrap gap-3 pt-2">
          <Button type="submit" busy={action.busy} disabled={patch !== null && Object.keys(patch).length === 0}>
            {t(client ? 'common.save' : 'clients.create')}
          </Button>
          {client ? (
            <Button tone="danger" className="ml-auto" disabled={action.busy} onClick={() => setDeleting(true)}>
              {t('clients.delete')}
            </Button>
          ) : (
            <Button tone="quiet" onClick={onClose}>
              {t('common.cancel')}
            </Button>
          )}
        </div>
      </form>
      {client && deleting && (
        <ConfirmDialog
          title={t('clients.delete_title', { name: nameOf(client) })}
          body={t('clients.delete_body')}
          action={t('clients.delete')}
          typed={client.client_name || client.client_id}
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            const result = await action.run(() => api.deleteClient(client.client_id))
            setDeleting(false)
            if (result) onDeleted?.(result.warnings ?? [])
          }}
        />
      )}
    </Dialog>
  )
}

/** Locked until the person says the secret is stored; also guards a reload. */
function SecretDialog({ secret, onClose }: { secret: Secret; onClose: () => void }) {
  const { t } = useI18n()
  const [stored, setStored] = useState(false)

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])

  return (
    <Dialog title={t('clients.secret_title')} onClose={onClose} locked>
      <div className="mt-3 space-y-5">
        <p className="text-muted">{t('clients.secret_body')}</p>
        <CopyValue label={t('clients.id')} value={secret.client.client_id} />
        <CopyValue label={t('clients.secret')} value={secret.value} />
        <Check label={t('clients.secret_stored')} checked={stored} onChange={(event) => setStored(event.target.checked)} />
        <div className="flex justify-end">
          <Button disabled={!stored} onClick={onClose}>
            {t('clients.secret_done')}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
