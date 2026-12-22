import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { isRedirectUri } from '../../lib/redirects'
import { admin, apiError, fakeServer, me, oidcClient, openApp, person, settings } from '../../test/server'

const USERS = 'GET /api/admin/users'
const CLIENTS = 'GET /api/admin/clients'
const page = (...users: ReturnType<typeof person>[]) => ({ body: { users, next_page_token: '', truncated: false } })
const asAdmin = { 'GET /api/me': { body: admin() } }
const dialog = () => screen.getAllByRole('dialog').at(-1) as HTMLElement

describe('access', () => {
  it('hides the link and the page from everyone else', async () => {
    const server = fakeServer({
      'GET /api/me': { body: me() },
      'GET /self-service/settings/browser': { body: settings() },
    })
    openApp('/settings')
    expect(await screen.findByRole('link', { name: 'Account' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Administration' })).not.toBeInTheDocument()
    document.body.innerHTML = ''
    openApp('/admin/users')
    expect(await screen.findByText('This room is for administrators')).toBeInTheDocument()
    expect(server.calls.some((c) => c.url.pathname.startsWith('/api/admin'))).toBe(false)
  })

  it('shows both to an administrator', async () => {
    fakeServer({ ...asAdmin, [USERS]: page(person()) })
    openApp('/admin')
    expect(await screen.findByRole('button', { name: 'Grace Example' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Administration' })).toHaveAttribute('aria-current', 'page')
  })

  it('sends anonymous visitors to sign in and back', async () => {
    fakeServer({ 'GET /self-service/login/browser': { status: 500 } })
    openApp('/admin/clients')
    await waitFor(() => expect(window.location.pathname).toBe('/login'))
    expect(new URLSearchParams(window.location.search).get('return_to')).toBe('http://localhost:8080/admin/clients')
  })
})

describe('users', () => {
  it('drops a late page of a list that is no longer shown', async () => {
    let release: () => void = () => undefined
    const late = new Promise<void>((resolve) => (release = resolve))
    const server = fakeServer({
      ...asAdmin,
      [USERS]: async ({ url }) => {
        if (url.searchParams.get('page_token')) {
          await late
          return page(person({ id: 'u9', name: 'Late Example' }))
        }
        if (url.searchParams.get('role')) return page(person({ id: 'u2', name: 'Filtered Example' }))
        return { body: { users: [person()], next_page_token: 'NEXT', truncated: false } }
      },
    })
    const { user } = openApp('/admin/users')
    await user.click(await screen.findByRole('button', { name: 'Show more' }))
    await user.selectOptions(screen.getByLabelText('Role'), 'admin')
    expect(await screen.findByRole('button', { name: 'Filtered Example' })).toBeInTheDocument()
    release()
    await waitFor(() => expect(server.to(USERS)).toHaveLength(3))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole('button', { name: 'Late Example' })).not.toBeInTheDocument()
  })

  it('creates a person with a one-time link', async () => {
    const link = 'http://localhost:4433/self-service/recovery?flow=f&token=t'
    const server = fakeServer({
      ...asAdmin,
      [USERS]: page(person()),
      'POST /api/admin/users': {
        status: 201,
        body: { user: person({ id: 'u3', name: 'Alan Example' }), recovery: { link, code: '', expires_at: '2026-01-02T03:04:05Z' } },
      },
    })
    const { user } = openApp('/admin/users')
    await user.click(await screen.findByRole('button', { name: 'Add a person' }))
    const form = within(dialog())
    await user.type(form.getByLabelText('Full name'), 'Alan Example')
    await user.type(form.getByLabelText('Email'), 'alan@example.com')
    await user.type(form.getByLabelText('Apps'), 'vault{Enter}')
    await user.click(form.getByRole('button', { name: 'Add person' }))
    expect(await screen.findByText(link)).toBeInTheDocument()
    expect(server.to('POST /api/admin/users')[0]?.body).toEqual({
      email: 'alan@example.com',
      username: '',
      name: 'Alan Example',
      role: 'user',
      apps: ['vault'],
      send_recovery_link: true,
    })
  })

  it('patches only what changed and reports a partial failure', async () => {
    const server = fakeServer({
      ...asAdmin,
      [USERS]: page(person()),
      'PATCH /api/admin/users/u2': { body: { user: person({ role: 'admin' }), warnings: ['hydra_revoke_failed'] } },
    })
    const { user } = openApp('/admin/users')
    await user.click(await screen.findByRole('button', { name: 'Grace Example' }))
    await user.click(within(dialog()).getByRole('radio', { name: 'Administrator' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText(/existing app sign-ins couldn’t be ended/)).toBeInTheDocument()
    expect(server.to('PATCH /api/admin/users/u2')[0]?.body).toEqual({ role: 'admin' })
  })

  it('protects your own account and says why', async () => {
    fakeServer({ ...asAdmin, [USERS]: page(person({ role: 'admin', is_self: true })) })
    const { user } = openApp('/admin/users')
    await user.click(await screen.findByRole('button', { name: /Grace Example/ }))
    const drawer = within(dialog())
    expect(drawer.getByText(/This is your own account/)).toBeInTheDocument()
    expect(drawer.getByRole('button', { name: 'Freeze account' })).toBeDisabled()
    expect(drawer.getByRole('button', { name: 'Delete account' })).toBeDisabled()
    expect(drawer.getByRole('radio', { name: 'Member' })).toBeDisabled()
    expect(drawer.getByRole('button', { name: 'Create recovery link' })).toBeEnabled()
  })

  it('deletes only after the email was typed', async () => {
    const server = fakeServer({ ...asAdmin, [USERS]: page(person()), 'DELETE /api/admin/users/u2': { status: 204 } })
    const { user } = openApp('/admin/users')
    await user.click(await screen.findByRole('button', { name: 'Grace Example' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Delete account' }))
    const confirm = within(dialog())
    expect(confirm.getByRole('button', { name: 'Delete account' })).toBeDisabled()
    await user.type(confirm.getByRole('textbox'), 'grace@example.co{Enter}')
    expect(server.to('DELETE /api/admin/users/u2')).toHaveLength(0)
    await user.type(confirm.getByRole('textbox'), 'm{Enter}')
    expect(await screen.findByText('Account deleted.')).toBeInTheDocument()
    expect(server.to('DELETE /api/admin/users/u2')).toHaveLength(1)
  })

  it('searches with the filters', async () => {
    const server = fakeServer({ ...asAdmin, [USERS]: page(person()) })
    const { user } = openApp('/admin/users')
    await user.type(await screen.findByLabelText('Search people'), 'grace')
    await user.selectOptions(screen.getByLabelText('Status'), 'inactive')
    await waitFor(() => {
      const query = server.to(USERS).at(-1)?.url.searchParams
      expect(query?.get('q')).toBe('grace')
      expect(query?.get('state')).toBe('inactive')
    })
  })
})

describe('clients', () => {
  const SECRET = 'only-once-secret'

  it('shows the secret once, resists dismissal and forgets it', async () => {
    fakeServer({
      ...asAdmin,
      [CLIENTS]: { body: { clients: [oidcClient()], next_page_token: '' } },
      'POST /api/admin/clients': { status: 201, body: { client: oidcClient(), client_secret: SECRET } },
    })
    const { user } = openApp('/admin/clients')
    await user.click(await screen.findByRole('button', { name: 'Add an app' }))
    await user.type(within(dialog()).getByLabelText('App name'), 'Wiki')
    await user.type(within(dialog()).getByLabelText('Redirect addresses'), 'https://wiki.example.com/cb')
    await user.click(within(dialog()).getByRole('button', { name: 'Add app' }))
    expect(await screen.findByText(SECRET)).toBeInTheDocument()

    const done = within(dialog()).getByRole('button', { name: 'Done' })
    expect(done).toBeDisabled()
    expect(within(dialog()).queryByRole('button', { name: 'Close' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}{Escape}')
    await user.click(dialog())
    expect(screen.getByText(SECRET)).toBeInTheDocument()

    await user.click(within(dialog()).getByRole('checkbox'))
    await user.click(done)
    expect(screen.queryByText(SECRET)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Wiki' }))
    expect(document.body.innerHTML).not.toContain(SECRET)
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(SECRET)
  })

  it('names a redirect address that is not allowed and sends nothing', async () => {
    const server = fakeServer({ ...asAdmin, [CLIENTS]: { body: { clients: [], next_page_token: '' } } })
    const { user } = openApp('/admin/clients')
    await user.click(await screen.findByRole('button', { name: 'Add an app' }))
    await user.type(within(dialog()).getByLabelText('App name'), 'Wiki')
    await user.type(within(dialog()).getByLabelText('Redirect addresses'), 'http://wiki.example.com/cb')
    await user.click(within(dialog()).getByRole('button', { name: 'Add app' }))
    expect(await screen.findByText('Not allowed: http://wiki.example.com/cb')).toBeInTheDocument()
    expect(server.to('POST /api/admin/clients')).toHaveLength(0)
  })

  it('edits only the changed fields', async () => {
    const server = fakeServer({
      ...asAdmin,
      [CLIENTS]: { body: { clients: [oidcClient()], next_page_token: '' } },
      'PATCH /api/admin/clients/client-1': { body: { client: oidcClient({ skip_consent: true }) } },
    })
    const { user } = openApp('/admin/clients')
    await user.click(await screen.findByRole('button', { name: 'Wiki' }))
    await user.click(within(dialog()).getByRole('checkbox', { name: 'Don’t ask for consent' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('Changes saved.')).toBeInTheDocument()
    expect(server.to('PATCH /api/admin/clients/client-1')[0]?.body).toEqual({ skip_consent: true })
  })

  it('reports a server failure', async () => {
    fakeServer({ ...asAdmin, [CLIENTS]: apiError(503, 'upstream_unavailable') })
    openApp('/admin/clients')
    expect(await screen.findByRole('alert')).toHaveTextContent('isn’t answering')
  })

  it.each([
    ['https://app.example.com/cb', true],
    ['http://localhost:9000/cb', true],
    ['http://[::1]/cb', true],
    ['com.example.app:/cb', true],
    ['http://app.example.com/cb', false],
    ['https://app.example.com/cb#x', false],
    ['https://*.example.com/cb', false],
    ['https://user@app.example.com/', false],
    ['javascript:alert(1)', false],
    ['/cb', false],
  ])('redirect %s → %s', (uri, allowed) => expect(isRedirectUri(uri)).toBe(allowed))
})
