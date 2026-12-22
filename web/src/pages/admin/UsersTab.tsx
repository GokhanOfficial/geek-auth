import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  Button,
  Check,
  ConfirmDialog,
  CopyValue,
  cx,
  Dialog,
  Field,
  Loading,
  Notice,
  PasswordField,
  SelectField,
  TagField,
} from '../../components/ui'
import { codeKey, useI18n } from '../../i18n'
import { api, ApiError, type Recovery, type User, type UserPatch } from '../../lib/api'
import { FeedbackLine, Warnings, type Feedback } from './AdminPage'
import { changes, useAction } from './useAction'

const nameOf = (user: User) => user.name || user.username || user.email || user.id

interface List {
  users: User[]
  next: string
  truncated: boolean
}

interface Access {
  user: User
  recovery: Recovery
}

export function UsersTab({ adminRole }: { adminRole: string }) {
  const { t, date } = useI18n()
  const [q, setQ] = useState('')
  const [role, setRole] = useState('')
  const [state, setState] = useState('')
  const [list, setList] = useState<List | null>(null)
  const [version, setVersion] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const [editing, setEditing] = useState<User | null>(null)
  const [creating, setCreating] = useState(false)
  const [access, setAccess] = useState<Access | null>(null)
  const [feedback, setFeedback] = useState<Feedback>(null)
  const [warnings, setWarnings] = useState<string[]>([])

  // Which query the list belongs to; a late page of an older one is dropped.
  const current = useRef(0)

  useEffect(() => {
    current.current += 1
    const controller = new AbortController()
    const timer = setTimeout(
      () => {
        api.users({ q: q.trim(), role, state }, controller.signal).then(
          (page) => {
            setError(null)
            setList({ users: page.users, next: page.next_page_token, truncated: page.truncated })
          },
          (failure: unknown) => {
            if (!controller.signal.aborted) setError(failure instanceof ApiError ? failure.code : 'upstream_error')
          },
        )
      },
      q ? 250 : 0,
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [q, role, state, version])

  async function loadMore() {
    if (!list) return
    const asked = current.current
    setMore(true)
    try {
      const page = await api.users({ q: q.trim(), role, state, page_token: list.next })
      if (asked !== current.current) return
      setList({ users: [...list.users, ...page.users], next: page.next_page_token, truncated: page.truncated })
    } catch (failure) {
      if (asked === current.current) setError(failure instanceof ApiError ? failure.code : 'upstream_error')
    } finally {
      setMore(false)
    }
  }

  const replace = useCallback((user: User) => {
    setList((old) => old && { ...old, users: old.users.map((u) => (u.id === user.id ? user : u)) })
    setEditing((old) => (old?.id === user.id ? user : old))
  }, [])

  const roleName = (user: User) =>
    user.role === adminRole ? t('role.admin') : user.role === 'user' || !user.role ? t('role.user') : user.role

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <Field
          className="min-w-0 flex-1 basis-64"
          label={t('users.search')}
          type="search"
          placeholder={t('users.search_hint')}
          value={q}
          onChange={(event) => setQ(event.target.value)}
        />
        <SelectField className="flex-1 basis-32 sm:flex-none sm:basis-44" label={t('users.filter_role')} value={role} onChange={(event) => setRole(event.target.value)}>
          <option value="">{t('users.any_role')}</option>
          <option value="admin">{t('role.admin')}</option>
          <option value="user">{t('role.user')}</option>
        </SelectField>
        <SelectField className="flex-1 basis-32 sm:flex-none sm:basis-44" label={t('users.filter_state')} value={state} onChange={(event) => setState(event.target.value)}>
          <option value="">{t('users.any_state')}</option>
          <option value="active">{t('users.active')}</option>
          <option value="inactive">{t('users.inactive')}</option>
        </SelectField>
        <Button className="w-full sm:w-auto" onClick={() => setCreating(true)}>
          {t('users.new')}
        </Button>
      </div>

      <FeedbackLine feedback={feedback} />
      <Warnings codes={warnings} />
      {error && <Notice tone="error">{t(codeKey(error))}</Notice>}
      {list?.truncated && <Notice>{t('users.truncated')}</Notice>}

      {!list ? (
        !error && <Loading />
      ) : list.users.length === 0 ? (
        <p className="py-10 font-serif text-2xl text-muted">{t('users.empty')}</p>
      ) : (
        <div className="panel overflow-hidden">
          <table className="block w-full text-left md:table md:table-fixed">
            <caption className="sr-only">{t('users.table')}</caption>
            <thead className="sr-only md:not-sr-only md:table-header-group">
              <tr className="border-b border-line text-sm text-muted">
                <Th className="w-[36%] pl-5">{t('users.person')}</Th>
                <Th className="w-[14%]">{t('users.role')}</Th>
                <Th className="w-[22%]">{t('users.apps')}</Th>
                <Th className="w-[14%]">{t('users.state')}</Th>
                <Th className="w-[14%]">{t('users.created')}</Th>
              </tr>
            </thead>
            <tbody className="block divide-y divide-line md:table-row-group">
              {list.users.map((user) => (
                <tr key={user.id} className="relative grid grid-cols-2 gap-x-4 gap-y-3 px-4 py-4 hover:bg-inset md:table-row md:p-0">
                  <td className="col-span-2 block min-w-0 md:table-cell md:py-3 md:pr-4 md:pl-5">
                    <button
                      type="button"
                      onClick={() => setEditing(user)}
                      className="text-left font-semibold [overflow-wrap:anywhere] after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent"
                    >
                      {nameOf(user)}
                      {user.is_self && <span className="font-normal text-muted"> ({t('users.you')})</span>}
                    </button>
                    <p className="text-sm text-muted [overflow-wrap:anywhere]">{user.email}</p>
                  </td>
                  <Cell label={t('users.role')}>{roleName(user)}</Cell>
                  <Cell label={t('users.apps')}>{user.apps.length ? <span className="name text-lg leading-tight">{user.apps.join(', ')}</span> : <span className="text-muted">{t('common.none')}</span>}</Cell>
                  <Cell label={t('users.state')}>
                    <StateLabel state={user.state} />
                  </Cell>
                  <Cell label={t('users.created')}>{date(user.created_at)}</Cell>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list?.next && (
        <Button tone="quiet" busy={more} onClick={() => void loadMore()}>
          {t('admin.load_more')}
        </Button>
      )}

      {creating && (
        <CreateUser
          onClose={() => setCreating(false)}
          onCreated={(user, recovery, codes) => {
            setCreating(false)
            setWarnings(codes)
            setFeedback({ tone: 'success', text: t('users.created_notice', { name: nameOf(user) }) })
            setVersion((v) => v + 1)
            if (recovery) setAccess({ user, recovery })
          }}
        />
      )}
      {editing && (
        <EditUser
          key={editing.id}
          user={editing}
          adminRole={adminRole}
          onClose={() => setEditing(null)}
          onChanged={replace}
          onRecovery={(recovery) => {
            setAccess({ user: editing, recovery })
          }}
          onDeleted={(codes) => {
            setEditing(null)
            setWarnings(codes)
            setFeedback({ tone: 'success', text: t('users.deleted') })
            setVersion((v) => v + 1)
          }}
        />
      )}
      {access && <AccessDialog access={access} onClose={() => setAccess(null)} />}
    </div>
  )
}

export const Th = ({ children, className }: { children: ReactNode; className?: string }) => (
  <th scope="col" className={cx('py-3 pr-4 font-semibold', className)}>
    {children}
  </th>
)

/** A table cell that carries its own label once the table becomes cards. */
export function Cell({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <td className={cx('block min-w-0 md:table-cell md:py-3 md:pr-4', className)}>
      <span className="block text-sm text-muted md:hidden" aria-hidden="true">
        {label}
      </span>
      <span className="[overflow-wrap:anywhere]">{children}</span>
    </td>
  )
}

function StateLabel({ state }: { state: User['state'] }) {
  const { t } = useI18n()
  const active = state === 'active'
  return (
    <span className="inline-flex items-center gap-2">
      <span className={active ? 'size-2.5 rounded-full bg-good' : 'size-2.5 rounded-full border-2 border-bad'} />
      {t(active ? 'users.active' : 'users.inactive')}
    </span>
  )
}

function CreateUser({
  onClose,
  onCreated,
}: {
  onClose: () => void
  onCreated: (user: User, recovery: Recovery | null, warnings: string[]) => void
}) {
  const { t } = useI18n()
  const action = useAction('users.invalid')
  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [name, setName] = useState('')
  const [role, setRole] = useState<'user' | 'admin'>('user')
  const [apps, setApps] = useState<string[]>([])
  const [withLink, setWithLink] = useState(true)
  const [password, setPassword] = useState('')

  async function create(event: FormEvent) {
    event.preventDefault()
    const result = await action.run(() =>
      api.createUser({
        email: email.trim(),
        username: username.trim(),
        name: name.trim(),
        role,
        apps,
        send_recovery_link: withLink,
        ...(withLink ? {} : { password }),
      }),
    )
    setPassword('')
    if (result) onCreated(result.user, result.recovery, result.warnings ?? [])
  }

  return (
    <Dialog variant="drawer" title={t('users.new')} onClose={onClose}>
      <form className="mt-6 space-y-5" onSubmit={(event) => void create(event)}>
        <Field label={t('users.name')} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" error={action.fieldError('name')} />
        <Field label={t('users.email')} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" placeholder="ada@example.com" error={action.fieldError('email')} />
        <Field label={t('users.username')} optional value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} hint={t('profile.username_hint')} error={action.fieldError('username')} />
        <RoleField value={role} onChange={setRole} />
        <TagField label={t('users.apps')} hint={t('users.apps_hint')} values={apps} onChange={setApps} />
        <fieldset>
          <legend className="mb-1 font-semibold">{t('users.first_access')}</legend>
          <Check type="radio" name="first_access" checked={withLink} onChange={() => setWithLink(true)} label={t('users.with_link')} hint={t('users.with_link_hint')} />
          <Check type="radio" name="first_access" checked={!withLink} onChange={() => setWithLink(false)} label={t('users.with_password')} />
        </fieldset>
        {!withLink && (
          <PasswordField label={t('users.initial_password')} required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" error={action.fieldError('password')} />
        )}
        <FeedbackLine feedback={action.feedback} />
        <div className="flex flex-wrap gap-3 pt-2">
          <Button type="submit" busy={action.busy}>
            {t('users.create')}
          </Button>
          <Button tone="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function RoleField({ value, onChange, disabled = false }: { value: 'admin' | 'user'; onChange: (role: 'admin' | 'user') => void; disabled?: boolean }) {
  const { t } = useI18n()
  return (
    <fieldset disabled={disabled}>
      <legend className="mb-1 font-semibold">{t('users.role')}</legend>
      <div className="flex flex-wrap gap-x-8">
        <Check type="radio" name="role" checked={value === 'user'} onChange={() => onChange('user')} label={t('role.user')} />
        <Check type="radio" name="role" checked={value === 'admin'} onChange={() => onChange('admin')} label={t('role.admin')} />
      </div>
    </fieldset>
  )
}

type Asking = 'revoke' | 'freeze' | 'delete' | null

function EditUser({
  user,
  adminRole,
  onClose,
  onChanged,
  onRecovery,
  onDeleted,
}: {
  user: User
  adminRole: string
  onClose: () => void
  onChanged: (user: User) => void
  onRecovery: (recovery: Recovery) => void
  onDeleted: (warnings: string[]) => void
}) {
  const { t } = useI18n()
  const action = useAction('users.invalid')
  const [asking, setAsking] = useState<Asking>(null)
  const before = {
    email: user.email,
    username: user.username,
    name: user.name,
    role: user.role === adminRole ? ('admin' as const) : ('user' as const),
    apps: user.apps,
  }
  const [form, setForm] = useState(before)
  const patch: UserPatch = changes(before, form)
  const name = nameOf(user)

  async function update(body: UserPatch, done: string) {
    const result = await action.run(() => api.updateUser(user.id, body), done)
    if (result) onChanged(result.user)
  }

  const rows: { key: string; label: string; hint: string; danger?: boolean; locked?: boolean; onClick: () => void }[] = [
    {
      key: 'recovery',
      label: t('users.recovery'),
      hint: t('users.recovery_hint'),
      onClick: () =>
        void action.run(() => api.createRecovery(user.id)).then((result) => {
          if (result) onRecovery(result.recovery)
        }),
    },
    { key: 'revoke', label: t('users.revoke'), hint: t('users.revoke_hint'), onClick: () => setAsking('revoke') },
    user.state === 'active'
      ? { key: 'freeze', label: t('users.freeze'), hint: t('users.freeze_hint'), danger: true, locked: user.is_self, onClick: () => setAsking('freeze') }
      : { key: 'activate', label: t('users.activate'), hint: t('users.activate_hint'), onClick: () => void update({ state: 'active' }, t('users.activated')) },
    { key: 'delete', label: t('users.delete'), hint: t('users.delete_hint'), danger: true, locked: user.is_self, onClick: () => setAsking('delete') },
  ]

  return (
    <Dialog variant="drawer" title={<span className="name">{name}</span>} onClose={onClose}>
      <div className="mt-1 flex flex-wrap items-center gap-x-5 text-sm">
        <StateLabel state={user.state} />
        <code className="font-mono text-xs break-all text-muted">{user.id}</code>
      </div>
      <div className="mt-6 space-y-4">
        {user.is_self && <Notice>{t('users.self_note')}</Notice>}
        <FeedbackLine feedback={action.feedback} />
        <Warnings codes={action.warnings} />
      </div>
      <form
        className="mt-6 space-y-5"
        onSubmit={(event) => {
          event.preventDefault()
          void update(patch, t('users.updated'))
        }}
      >
        <Field label={t('users.name')} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoComplete="off" error={action.fieldError('name')} />
        <Field label={t('users.email')} type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="off" error={action.fieldError('email')} />
        <Field label={t('users.username')} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} autoComplete="off" autoCapitalize="none" spellCheck={false} error={action.fieldError('username')} />
        <RoleField value={form.role} onChange={(role) => setForm({ ...form, role })} disabled={user.is_self} />
        <TagField label={t('users.apps')} hint={t('users.apps_hint')} values={form.apps} onChange={(apps) => setForm({ ...form, apps })} />
        <Button type="submit" busy={action.busy} disabled={Object.keys(patch).length === 0}>
          {t('common.save')}
        </Button>
      </form>
      <section aria-label={t('users.actions')} className="mt-10 border-t border-line">
        <h3 className="pt-6 text-2xl">{t('users.actions')}</h3>
        <ul className="divide-y divide-line">
          {rows.map((row) => (
            <li key={row.key} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-4">
              <p id={`why-${row.key}`} className="min-w-0 flex-1 basis-52 text-sm text-muted">
                {row.hint}
              </p>
              <Button tone={row.danger ? 'danger' : 'quiet'} disabled={row.locked || action.busy} aria-describedby={`why-${row.key}`} onClick={row.onClick}>
                {row.label}
              </Button>
            </li>
          ))}
        </ul>
      </section>
      {asking === 'revoke' && (
        <ConfirmDialog
          title={t('users.revoke_title', { name })}
          body={t('users.revoke_body')}
          action={t('users.revoke')}
          onClose={() => setAsking(null)}
          onConfirm={async () => {
            await action.run(() => api.revokeSessions(user.id), t('users.revoked'))
            setAsking(null)
          }}
        />
      )}
      {asking === 'freeze' && (
        <ConfirmDialog
          title={t('users.freeze_title', { name })}
          body={t('users.freeze_body')}
          action={t('users.freeze')}
          onClose={() => setAsking(null)}
          onConfirm={async () => {
            await update({ state: 'inactive' }, t('users.frozen'))
            setAsking(null)
          }}
        />
      )}
      {asking === 'delete' && (
        <ConfirmDialog
          title={t('users.delete_title', { name })}
          body={t('users.delete_body')}
          action={t('users.delete')}
          typed={user.email || user.id}
          onClose={() => setAsking(null)}
          onConfirm={async () => {
            const result = await action.run(() => api.deleteUser(user.id))
            setAsking(null)
            if (result) onDeleted(result.warnings ?? [])
          }}
        />
      )}
    </Dialog>
  )
}

function AccessDialog({ access, onClose }: { access: Access; onClose: () => void }) {
  const { t, dateTime } = useI18n()
  const { user, recovery } = access
  return (
    <Dialog title={t('users.link_title', { name: nameOf(user) })} onClose={onClose} locked>
      <div className="mt-3 space-y-5">
        <p className="text-muted">{t('users.link_body')}</p>
        <CopyValue label={t('users.link')} value={recovery.link} />
        {recovery.code && <CopyValue label={t('users.code')} value={recovery.code} />}
        {recovery.expires_at && <p className="text-sm text-muted">{t('users.link_expires', { date: dateTime(recovery.expires_at) })}</p>}
        <div className="flex justify-end">
          <Button onClick={onClose}>{t('common.close')}</Button>
        </div>
      </div>
    </Dialog>
  )
}
