import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Flow } from '../../lib/kratos'
import confirmed from '../../test/fixtures/settings_lookup_confirm.json'
import regenerated from '../../test/fixtures/settings_lookup_regen.json'
import { fakeServer, fresh, input, kratosError, KRATOS, me, openApp, settings, withNodes } from '../../test/server'
import { nestTraits } from './ProfileTab'

const START = 'GET /self-service/settings/browser'
const SUBMIT = 'POST /self-service/settings'
const signedIn = { 'GET /api/me': { body: me() } }
const section = (name: string) => screen.getByRole('region', { name })

/** Hands out a new flow id per call, as Kratos does. */
const flows = (base: () => Flow = settings) => {
  let n = 0
  return () => ({ body: { ...base(), id: `flow-${++n}` } })
}
const saved = (flow: Flow = settings()) => ({ body: { ...flow, state: 'success' } })

describe('profile', () => {
  it('sends every trait, also the ones it does not edit', async () => {
    const server = fakeServer({ ...signedIn, [START]: flows(), [SUBMIT]: saved() })
    const { user } = openApp('/settings')
    const name = await screen.findByLabelText('Full name')
    await user.clear(name)
    await user.type(name, 'Ada Lovelace')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('Changes saved.')).toBeInTheDocument()
    expect(server.to(SUBMIT)[0]?.body).toMatchObject({
      method: 'profile',
      traits: { email: 'ada@example.com', username: 'ada', name: 'Ada Lovelace' },
    })
    expect(screen.getByLabelText('Email')).toHaveAttribute('readonly')
  })

  it('nests split names', () => {
    expect(nestTraits({ 'traits.name.first': 'Ada', 'traits.name.last': 'E', 'traits.email': 'a@example.com' })).toEqual({
      name: { first: 'Ada', last: 'E' },
      email: 'a@example.com',
    })
  })

  it('asks to confirm the identity, comes back here and keeps the edits', async () => {
    const server = fakeServer({
      ...signedIn,
      [START]: flows(),
      [SUBMIT]: kratosError(403, 'session_refresh_required'),
      'GET /self-service/login/browser': { status: 500 },
    })
    const { user } = openApp('/settings')
    await user.type(await screen.findByLabelText('Full name'), ' II')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(window.location.pathname).toBe('/login'))
    const query = new URLSearchParams(window.location.search)
    expect(query.get('refresh')).toBe('true')
    expect(query.get('return_to')).toBe('http://localhost:8080/settings')
    server.table[SUBMIT] = saved()

    openApp('/settings')
    expect(await screen.findByText(/Your edits are still here/)).toBeInTheDocument()
    expect(screen.getByLabelText('Full name')).toHaveValue('Ada Example II')
    expect(sessionStorage).toHaveLength(0)
  })

  it('goes to the second step when Kratos wants one', async () => {
    fakeServer({ [START]: kratosError(403, 'session_aal2_required'), 'GET /self-service/login/browser': { status: 500 } })
    openApp('/settings/security')
    await waitFor(() => expect(window.location.pathname).toBe('/login'))
    const query = new URLSearchParams(window.location.search)
    expect(query.get('aal')).toBe('aal2')
    expect(query.get('return_to')).toBe('http://localhost:8080/settings/security')
  })
})

describe('security', () => {
  it('turns on the authenticator app with the key that was shown', async () => {
    const enabled = withNodes(settings(), [input('totp', 'totp_unlink', 'true')])
    const wrong = settings({ id: 'flow-2' })
    const code = wrong.ui.nodes.find((n) => n.attributes.name === 'totp_code')
    if (code) code.messages = [{ id: 4000008, text: 'x', type: 'error' }]
    const server = fakeServer({ ...signedIn, [START]: flows(), [SUBMIT]: [{ status: 400, body: wrong }, saved(enabled)] })
    const { user } = openApp('/settings/security')
    await user.click(await screen.findByRole('button', { name: 'Set up the app' }))
    expect(await screen.findByAltText('QR code for your authenticator app')).toBeInTheDocument()
    expect(section('Authenticator app')).toHaveTextContent('LZ7L ZJ3B GTGA PSOR V2FR RBCH 6SQO B66S')
    await user.type(screen.getByLabelText('Code shown in the app'), '000000{Enter}')
    expect(await within(section('Authenticator app')).findByRole('alert')).toHaveTextContent('That code isn’t right')
    await user.type(screen.getByLabelText('Code shown in the app'), '123456{Enter}')
    expect(await screen.findByText(/authenticator app is on/)).toBeInTheDocument()
    // Both attempts belong to the flow whose key is on screen.
    expect(server.to(SUBMIT).map((c) => c.url.searchParams.get('flow'))).toEqual(['flow-2', 'flow-2'])
    expect(server.to(SUBMIT)[1]?.body).toMatchObject({ method: 'totp', totp_code: '123456' })
  })

  it('confirms recovery codes in their own flow, untouched by another save', async () => {
    const codes = fresh(regenerated, { id: 'codes-flow' })
    const server = fakeServer({
      ...signedIn,
      [START]: flows(),
      [SUBMIT]: (call) => {
        if (call.body?.method === 'password') return saved(settings({ id: 'password-flow' }))
        return call.body?.lookup_secret_confirm ? saved(fresh(confirmed)) : { body: codes }
      },
    })
    const { user } = openApp('/settings/security')
    await user.click(await screen.findByRole('button', { name: 'Create codes' }))
    expect(await within(section('Recovery codes')).findAllByRole('listitem')).toHaveLength(12)
    expect(section('Recovery codes')).toHaveTextContent('81uw7ewk')

    await user.type(screen.getByLabelText('New password'), 'a long enough password{Enter}')
    expect(await screen.findByText('Password changed.')).toBeInTheDocument()
    expect(section('Recovery codes')).toHaveTextContent('81uw7ewk')

    await user.click(screen.getByRole('button', { name: 'I’ve saved them' }))
    expect(await screen.findByText('Recovery codes are active.')).toBeInTheDocument()
    const confirm = server.to(SUBMIT).at(-1)
    expect(confirm?.url.searchParams.get('flow')).toBe('codes-flow')
    expect(confirm?.body).toMatchObject({ method: 'lookup_secret', lookup_secret_confirm: true })
    expect(section('Recovery codes')).not.toHaveTextContent('81uw7ewk')
  })

  it('removes a passkey only after confirmation', async () => {
    const key = input('passkey', 'passkey_remove', 'cred-1', {
      meta: { label: { id: 1050020, text: '', type: 'info', context: { display_name: 'Work laptop', added_at: '2026-01-02T03:04:05Z' } } },
    })
    const withKey = () => withNodes(settings(), [...settings().ui.nodes, key])
    const server = fakeServer({ ...signedIn, [START]: flows(withKey), [SUBMIT]: saved() })
    const { user } = openApp('/settings/security')
    await user.click(await screen.findByRole('button', { name: /Remove.*Work laptop/ }))
    expect(server.to(SUBMIT)).toHaveLength(0)
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText('Passkey removed.')).toBeInTheDocument()
    expect(server.to(SUBMIT)[0]?.body).toMatchObject({ method: 'passkey', passkey_remove: 'cred-1' })
    expect(screen.queryByText('Work laptop')).not.toBeInTheDocument()
  })

  it('shows a password rule next to the field and nowhere else', async () => {
    const short = settings()
    const field = short.ui.nodes.find((n) => n.attributes.name === 'password')
    if (field) field.messages = [{ id: 4000032, text: 'x', type: 'error', context: { min_length: 12, actual_length: 3 } }]
    fakeServer({ ...signedIn, [START]: flows(), [SUBMIT]: { status: 400, body: short } })
    const { user } = openApp('/settings/security')
    await user.type(await screen.findByLabelText('New password'), 'abc{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('Use at least 12 characters.')
    expect(screen.getByLabelText('New password')).toBeInvalid()
  })

  it('leads from recovery to a new password and cleans the address', async () => {
    const recovered = settings()
    recovered.ui.messages = [{ id: 1060001, text: 'x', type: 'success' }]
    const server = fakeServer({ ...signedIn, 'GET /self-service/settings/flows': { body: recovered } })
    openApp('/settings?flow=abc')
    expect(await screen.findByText(/Set a new password or add a passkey now/)).toBeInTheDocument()
    expect(window.location.pathname + window.location.search).toBe('/settings/security')
    expect(server.to('GET /self-service/settings/flows')[0]?.url.searchParams.get('id')).toBe('abc')
  })
})

describe('sessions', () => {
  const device = (user_agent: string) => [{ user_agent, ip_address: '192.0.2.7:4711' }]
  const session = (id: string, agent: string) => ({
    id,
    authenticated_at: '2026-01-02T03:04:05Z',
    authenticator_assurance_level: 'aal1',
    devices: device(agent),
  })
  const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0'
  const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605 (KHTML, like Gecko) Version/18.0 Mobile Safari/604.1'
  const routes = {
    ...signedIn,
    [START]: flows(),
    'GET /sessions/whoami': { body: session('here', FIREFOX) },
    'GET /sessions': { body: [session('phone', SAFARI), session('old', '')] },
    'DELETE /sessions/phone': { status: 204 },
    'DELETE /sessions': { body: { count: 1 } },
  }

  it('revokes one session, then all others', async () => {
    const server = fakeServer(routes)
    const { user } = openApp('/settings/sessions')
    await user.click(await screen.findByRole('button', { name: 'Sign out Safari on iPhone' }))
    expect(await screen.findByText('That device was signed out.')).toBeInTheDocument()
    expect(server.to('DELETE /sessions/phone')).toHaveLength(1)
    expect(screen.queryByText('Safari on iPhone')).not.toBeInTheDocument()
    expect(screen.getByText('Firefox on Windows')).toBeInTheDocument()
    expect(screen.getAllByText('192.0.2.7').length).toBeGreaterThan(0)
    await user.click(screen.getByRole('button', { name: 'Sign out all others' }))
    expect(await screen.findByText('You aren’t signed in anywhere else.')).toBeInTheDocument()
    expect(server.to('DELETE /sessions')).toHaveLength(1)
  })

  it('signs out through Kratos and refuses a foreign logout address', async () => {
    const logout = `${KRATOS}/self-service/logout?token=t`
    fakeServer({
      ...routes,
      'GET /self-service/logout/browser': [{ body: { logout_url: 'https://evil.example.com/' } }, { body: { logout_url: logout } }],
    })
    const { user, assign } = openApp('/settings/sessions')
    const button = () => within(section('Leaving this device?')).getByRole('button', { name: 'Sign out' })
    await screen.findByRole('button', { name: 'Sign out Safari on iPhone' })
    await user.click(button())
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(assign).not.toHaveBeenCalled()
    await user.click(button())
    await waitFor(() => expect(assign).toHaveBeenCalledWith(logout))
  })
})

describe('passkey registration', () => {
  it('sends the attestation for the challenge of a fresh flow', async () => {
    const create = vi.fn((_options: CredentialCreationOptions) =>
      Promise.resolve({
        id: 'AQ',
        rawId: new Uint8Array([1]).buffer,
        type: 'public-key',
        response: { attestationObject: new Uint8Array([2]).buffer, clientDataJSON: new Uint8Array([3]).buffer },
      }),
    )
    vi.stubGlobal('PublicKeyCredential', vi.fn())
    Object.defineProperty(navigator, 'credentials', { configurable: true, value: { create } })
    const server = fakeServer({ ...signedIn, [START]: flows(), [SUBMIT]: saved() })
    const { user } = openApp('/settings/security')
    await user.click(await screen.findByRole('button', { name: 'Add a passkey' }))
    expect(await screen.findByText('Passkey added.')).toBeInTheDocument()
    expect(create.mock.calls[0]?.[0].publicKey?.user.id).toBeInstanceOf(Uint8Array)
    const [call] = server.to(SUBMIT)
    expect(call?.url.searchParams.get('flow')).toBe('flow-2')
    expect(JSON.parse(call?.body?.passkey_settings_register as string)).toEqual({
      id: 'AQ',
      rawId: 'AQ',
      type: 'public-key',
      response: { attestationObject: 'Ag', clientDataJSON: 'Aw' },
    })
  })
})
