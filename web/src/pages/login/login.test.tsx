import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { fromBase64Url, toBase64Url } from '../../lib/webauthn'
import loginBad from '../../test/fixtures/login_bad.json'
import loginEvil from '../../test/fixtures/login_evil.json'
import loginOk from '../../test/fixtures/login_ok.json'
import loginRefresh from '../../test/fixtures/login_refresh.json'
import { apiError, fakeServer, fresh, kratosError, KRATOS, login, needsAal2, openApp, secondStep, tooMany, unreadable } from '../../test/server'
import { bouncedTooOften } from './useLogin'

const START = 'GET /self-service/login/browser'
const SUBMIT = 'POST /self-service/login'
const COMPLETE = 'POST /api/hydra/login/complete'
const CLIENT = 'GET /api/hydra/login'
const SETTINGS = 'GET /self-service/settings/browser'
const already = kratosError(400, 'session_already_available')
const ok = { body: loginOk }
const badge = { body: { client: { id: 'c1', name: 'Vaultwarden', uri: '' } } }

type User = ReturnType<typeof openApp>['user']

async function submitPassword(user: User, identifier = 'ada', password = 'right') {
  if (!screen.queryByLabelText('Email or username')) await user.click(await screen.findByRole('tab', { name: 'Password' }))
  const field = screen.queryByLabelText('Email or username')
  if (field && identifier) {
    await user.clear(field)
    await user.type(field, identifier)
  }
  await user.type(passwordInput(), password)
  await user.keyboard('{Enter}')
}

const passwordInput = () => screen.getByLabelText('Password', { selector: 'input' })

describe('password', () => {
  it('signs in and opens the account page', async () => {
    const server = fakeServer({ [START]: { body: login() }, [SUBMIT]: ok, [SETTINGS]: { status: 500 } })
    const { user } = openApp('/login')
    await submitPassword(user, ' ada ')
    await waitFor(() => expect(window.location.pathname).toBe('/settings'))
    const [call] = server.to(SUBMIT)
    expect(call?.body).toMatchObject({ method: 'password', identifier: 'ada', password: 'right' })
    expect(call?.body?.csrf_token).toBeTruthy()
    expect(call?.init.credentials).toBe('include')
  })

  it('explains wrong credentials, keeps the name, clears the password and uses the new token', async () => {
    const bad = fresh(loginBad)
    const server = fakeServer({ [START]: { body: login() }, [SUBMIT]: [{ status: 400, body: bad }, ok], [SETTINGS]: { status: 500 } })
    const { user } = openApp('/login')
    await submitPassword(user, 'ada', 'wrong')
    expect(await screen.findByRole('alert')).toHaveTextContent('The details don’t match')
    expect(screen.getByLabelText('Email or username')).toHaveValue('ada')
    expect(passwordInput()).toHaveValue('')
    expect(screen.getByTestId('scene')).toHaveAttribute('data-state', 'error')
    await user.type(passwordInput(), 'right{Enter}')
    await waitFor(() => expect(server.to(SUBMIT)).toHaveLength(2))
    const token = bad.ui.nodes.find((n) => n.attributes.name === 'csrf_token')?.attributes.value
    expect(server.to(SUBMIT)[1]?.body?.csrf_token).toBe(token)
  })

  it('says how long to wait after too many attempts, without the result of an earlier one', async () => {
    fakeServer({
      [START]: { body: login() },
      [SUBMIT]: [{ status: 400, body: fresh(loginBad) }, tooMany('6'), tooMany('200'), tooMany()],
    })
    const { user } = openApp('/login')
    await submitPassword(user, 'ada', 'wrong')
    expect(await screen.findByRole('alert')).toHaveTextContent('The details don’t match')
    await user.type(passwordInput(), 'again{Enter}')
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Too many attempts. Try again in 6 seconds.'))
    await user.type(passwordInput(), 'again{Enter}')
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Try again in 4 minutes.'))
    await user.type(passwordInput(), 'again{Enter}')
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Too many attempts. Wait a minute and try again.'))
    await user.click(screen.getByRole('button', { name: /Türkçe/ }))
    expect(screen.getByRole('alert')).toHaveTextContent('Çok fazla deneme yapıldı. Bir dakika bekleyip yeniden deneyin.')
  })

  it('names both possible reasons when the answer cannot be read', async () => {
    fakeServer({ [START]: { body: login() }, [SUBMIT]: unreadable })
    const { user } = openApp('/login')
    await submitPassword(user, 'ada', 'wrong')
    expect(await screen.findByRole('alert')).toHaveTextContent(/connection may be down.*too many attempts/)
  })

  it('renews an expired flow and keeps the identifier but not the password', async () => {
    const server = fakeServer({
      [START]: [{ body: login() }, { body: login({ id: 'second-flow' }) }],
      [SUBMIT]: [kratosError(410, 'self_service_flow_expired'), ok],
      [SETTINGS]: { status: 500 },
    })
    const { user } = openApp('/login')
    await submitPassword(user, 'ada')
    expect(await screen.findByText(/was refreshed/)).toBeInTheDocument()
    expect(screen.getByLabelText('Email or username')).toHaveValue('ada')
    await waitFor(() => expect(passwordInput()).toHaveValue(''))
    await user.type(passwordInput(), 'right{Enter}')
    await waitFor(() => expect(window.location.pathname).toBe('/settings'))
    expect(server.to(SUBMIT)[1]?.url.searchParams.get('flow')).toBe('second-flow')
  })

  it('replaces a flow that is known to be stale before submitting', async () => {
    const server = fakeServer({
      [START]: [{ body: login({ expires_at: new Date(Date.now() - 1000).toISOString() }) }, { body: login({ id: 'second-flow' }) }],
      [SUBMIT]: ok,
      [SETTINGS]: { status: 500 },
    })
    const { user } = openApp('/login')
    await submitPassword(user)
    await waitFor(() => expect(server.to(SUBMIT)).toHaveLength(1))
    expect(server.to(SUBMIT)[0]?.url.searchParams.get('flow')).toBe('second-flow')
  })

  it('offers only the methods of the flow when confirming an identity', async () => {
    const server = fakeServer({ [START]: { body: fresh(loginRefresh) }, [SUBMIT]: ok, [SETTINGS]: { status: 500 } })
    const { user } = openApp('/login?refresh=true')
    expect(await screen.findByRole('heading', { name: 'Still you?' })).toBeInTheDocument()
    expect(server.to(START)[0]?.url.searchParams.get('refresh')).toBe('true')
    expect(screen.queryByRole('tab')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Email or username')).not.toBeInTheDocument()
    await user.type(passwordInput(), 'right{Enter}')
    await waitFor(() => expect(server.to(SUBMIT)[0]?.body).toMatchObject({ identifier: 'ada' }))
  })
})

describe('second step', () => {
  it('stays on the page and finishes with a TOTP code', async () => {
    const target = 'http://localhost:8080/settings/security'
    const server = fakeServer({
      [START]: [{ body: login({ return_to: target }) }, { body: { ...secondStep('totp_code'), return_to: target } }],
      [SUBMIT]: [needsAal2(target), ok],
    })
    const { user, assign } = openApp('/login')
    await submitPassword(user)
    await user.type(await screen.findByLabelText('Six-digit code'), '123 456{Enter}')
    await waitFor(() => expect(assign).toHaveBeenCalledWith(target))
    expect(assign).toHaveBeenCalledTimes(1)
    expect(server.to(START)[1]?.url.searchParams.get('aal')).toBe('aal2')
    expect(server.to(START)[1]?.url.searchParams.get('return_to')).toBe(target)
    expect(server.to(SUBMIT)[1]?.body).toEqual({ method: 'totp', totp_code: '123456', csrf_token: 'csrf-2' })
  })

  it('accepts a recovery code instead', async () => {
    const server = fakeServer({ [START]: { body: secondStep('totp_code', 'lookup_secret') }, [SUBMIT]: ok, [SETTINGS]: { status: 500 } })
    const { user } = openApp('/login?aal=aal2')
    await user.click(await screen.findByRole('tab', { name: 'Recovery code' }))
    await user.type(screen.getByLabelText('Recovery code', { selector: 'input' }), 'abcd1234{Enter}')
    await waitFor(() => expect(server.to(SUBMIT)[0]?.body).toMatchObject({ method: 'lookup_secret', lookup_secret: 'abcd1234' }))
  })

  it('says so when the account has no second step', async () => {
    fakeServer({ [START]: { body: secondStep() } })
    openApp('/login?aal=aal2')
    expect(await screen.findByRole('alert')).toHaveTextContent('No second step is set up')
  })

  it('falls back to the first step without a session', async () => {
    const server = fakeServer({ [START]: [kratosError(401, 'session_aal1_required'), { body: login() }] })
    openApp('/login?aal=aal2')
    expect(await screen.findByRole('tab', { name: 'Passkey' })).toBeInTheDocument()
    expect(server.to(START)[1]?.url.search).toBe('')
  })
})

describe('sign-in for an app', () => {
  it('names the app, completes the challenge and never shows the challenge to Kratos', async () => {
    const server = fakeServer({
      [START]: { body: login() },
      [SUBMIT]: ok,
      [CLIENT]: badge,
      [COMPLETE]: { body: { redirect_to: 'https://hydra.example.com/continue' } },
    })
    const { user, assign } = openApp('/login?login_challenge=CHALLENGE')
    expect(await screen.findByRole('heading', { name: 'Continue to Vaultwarden' })).toBeInTheDocument()
    await submitPassword(user)
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://hydra.example.com/continue'))
    expect(server.to(COMPLETE)[0]?.body).toEqual({ login_challenge: 'CHALLENGE' })
    for (const call of server.calls.filter((c) => c.url.origin === KRATOS)) {
      expect(call.url.href + JSON.stringify(call.body ?? {})).not.toContain('CHALLENGE')
    }
  })

  it('completes at once for someone already signed in', async () => {
    const server = fakeServer({
      [START]: already,
      [CLIENT]: badge,
      [COMPLETE]: { body: { redirect_to: 'https://hydra.example.com/continue' } },
    })
    const { assign } = openApp('/login?login_challenge=CHALLENGE')
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://hydra.example.com/continue'))
    expect(server.to(SUBMIT)).toHaveLength(0)
  })

  it.each([
    ['the sign-out cannot be prepared', { status: 500 }, { status: 204 }],
    ['the sign-out itself fails', { body: { logout_url: 'x', logout_token: 'T' } }, { status: 500 }],
  ])('keeps the old account out of the app when %s', async (_name, prepare, finish) => {
    const server = fakeServer({
      [START]: [{ body: fresh(loginRefresh) }, already],
      [CLIENT]: badge,
      'GET /self-service/logout/browser': prepare,
      'GET /self-service/logout': finish,
      [COMPLETE]: { body: { redirect_to: 'https://hydra.example.com/continue' } },
    })
    const { user, assign } = openApp('/login?login_challenge=CHALLENGE&refresh=true')
    await user.click(await screen.findByRole('button', { name: 'Use another account' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Use another account' })).toBeEnabled()
    expect(server.to(COMPLETE)).toHaveLength(0)
    expect(assign).not.toHaveBeenCalled()
  })

  it('starts over for another account after signing out', async () => {
    const server = fakeServer({
      [START]: [{ body: fresh(loginRefresh) }, { body: login() }],
      [CLIENT]: badge,
      'GET /self-service/logout/browser': { body: { logout_url: 'x', logout_token: 'T' } },
      'GET /self-service/logout': { status: 204 },
    })
    const { user } = openApp('/login?login_challenge=CHALLENGE&refresh=true')
    await user.click(await screen.findByRole('button', { name: 'Use another account' }))
    expect(await screen.findByRole('heading', { name: 'Continue to Vaultwarden' })).toBeInTheDocument()
    expect(server.to(START)[1]?.url.searchParams.has('refresh')).toBe(false)
  })

  it('refuses a redirect that is not http(s)', async () => {
    fakeServer({ [START]: already, [CLIENT]: badge, [COMPLETE]: { body: { redirect_to: 'javascript:alert(1)' } } })
    const { assign } = openApp('/login?login_challenge=CHALLENGE')
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in is unavailable')
    expect(assign).not.toHaveBeenCalled()
  })

  it.each([
    ['aal2_required', 'aal', 'aal2'],
    ['reauth_required', 'refresh', 'true'],
  ])('starts the right flow on %s', async (code, param, value) => {
    const server = fakeServer({
      [START]: [already, { body: code === 'aal2_required' ? secondStep('totp_code') : fresh(loginRefresh) }],
      [CLIENT]: badge,
      [COMPLETE]: apiError(403, code),
    })
    openApp('/login?login_challenge=CHALLENGE')
    await waitFor(() => expect(server.to(START)).toHaveLength(2))
    expect(server.to(START)[1]?.url.searchParams.get(param)).toBe(value)
  })

  it('explains an expired challenge instead of continuing', async () => {
    fakeServer({ [START]: { body: login() }, [SUBMIT]: ok, [CLIENT]: badge, [COMPLETE]: apiError(410, 'challenge_expired') })
    const { user, assign } = openApp('/login?login_challenge=CHALLENGE')
    await submitPassword(user)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('This sign-in request has expired')
    expect(alert).toHaveTextContent('Go back to the app')
    expect(assign).not.toHaveBeenCalled()
  })

  it('does not loop when the backend keeps rejecting the session', async () => {
    const server = fakeServer({
      [START]: [already, { body: login() }],
      [SUBMIT]: ok,
      [CLIENT]: badge,
      [COMPLETE]: apiError(401, 'unauthenticated'),
    })
    const { user } = openApp('/login?login_challenge=CHALLENGE')
    expect(await screen.findByText(/Your session ended/)).toBeInTheDocument()
    await submitPassword(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in is unavailable')
    expect(server.to(COMPLETE)).toHaveLength(2)
  })
})

describe('return_to', () => {
  it('follows only the address that Kratos accepted', async () => {
    fakeServer({ [START]: { body: login({ return_to: 'https://app.example.com/ok' }) }, [SUBMIT]: ok })
    const { user, assign } = openApp('/login?return_to=https://app.example.com/other')
    await submitPassword(user)
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://app.example.com/ok'))
  })

  it('drops an address that Kratos forbids', async () => {
    const server = fakeServer({
      [START]: [{ status: 400, body: loginEvil }, { body: login() }],
      [SUBMIT]: ok,
      [SETTINGS]: { status: 500 },
    })
    const { user, assign } = openApp('/login?return_to=https://evil.example.com')
    expect(await screen.findByText(/isn’t on the allowed list/)).toBeInTheDocument()
    expect(server.to(START)[1]?.url.searchParams.has('return_to')).toBe(false)
    await submitPassword(user)
    await waitFor(() => expect(window.location.pathname).toBe('/settings'))
    expect(assign).not.toHaveBeenCalled()
  })

  it('lets Kratos validate it for someone already signed in', async () => {
    fakeServer({ [START]: already })
    const { assign } = openApp('/login?return_to=https://app.example.com/x')
    const expected = `${KRATOS}/self-service/login/browser?return_to=${encodeURIComponent('https://app.example.com/x')}`
    await waitFor(() => expect(assign).toHaveBeenCalledWith(expected))
  })

  it('stops after a few quick rounds', async () => {
    for (let i = 0; i < 3; i++) expect(bouncedTooOften()).toBe(false)
    fakeServer({ [START]: already })
    const { assign } = openApp('/login?return_to=https://app.example.com/x')
    expect(await screen.findByRole('alert')).toHaveTextContent('keeps sending you back')
    expect(assign).not.toHaveBeenCalled()
  })

  it('refuses to follow a location change to a foreign origin', async () => {
    fakeServer({
      [START]: { body: login() },
      [SUBMIT]: kratosError(422, 'browser_location_change_required', { redirect_browser_to: 'https://evil.example.com/' }),
    })
    const { user, assign } = openApp('/login')
    await submitPassword(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in is unavailable')
    expect(assign).not.toHaveBeenCalled()
  })
})

describe('passkey', () => {
  const bytes = (...values: number[]) => new Uint8Array(values).buffer

  function stubPasskeys(get: (options: CredentialRequestOptions) => Promise<unknown>) {
    const spy = vi.fn(get)
    vi.stubGlobal('PublicKeyCredential', Object.assign(vi.fn(), { isConditionalMediationAvailable: () => Promise.resolve(false) }))
    Object.defineProperty(navigator, 'credentials', { configurable: true, value: { get: spy } })
    return spy
  }

  it('comes first and submits the assertion', async () => {
    const server = fakeServer({ [START]: { body: login() }, [SUBMIT]: ok, [SETTINGS]: { status: 500 } })
    const get = stubPasskeys(() =>
      Promise.resolve({
        id: 'AQID',
        rawId: bytes(1, 2, 3),
        type: 'public-key',
        response: { authenticatorData: bytes(4), clientDataJSON: bytes(5), signature: bytes(251, 255), userHandle: bytes(7) },
      }),
    )
    const { user } = openApp('/login')
    expect(await screen.findByRole('tab', { selected: true })).toHaveTextContent('Passkey')
    await user.click(screen.getByRole('button', { name: 'Continue with a passkey' }))
    await waitFor(() => expect(server.to(SUBMIT)).toHaveLength(1))
    const options = get.mock.calls[0]?.[0].publicKey
    expect(options?.rpId).toBe('localhost')
    expect(toBase64Url(options?.challenge as Uint8Array)).toBe('rvurQ76QgrmsK_-_V5Akax4dssIiTCKckMMOe2LF3-U')
    const body = server.to(SUBMIT)[0]?.body
    expect(body?.method).toBe('passkey')
    expect(JSON.parse(body?.passkey_login as string)).toEqual({
      id: 'AQID',
      rawId: 'AQID',
      type: 'public-key',
      response: { authenticatorData: 'BA', clientDataJSON: 'BQ', signature: '-_8', userHandle: 'Bw' },
    })
    expect(fromBase64Url('-_8')).toEqual(new Uint8Array([251, 255]))
  })

  it('shows a calm message when the prompt is dismissed', async () => {
    const server = fakeServer({ [START]: { body: login() } })
    stubPasskeys(() => Promise.reject(new DOMException('no', 'NotAllowedError')))
    const { user } = openApp('/login')
    await user.click(await screen.findByRole('button', { name: 'Continue with a passkey' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('closed or timed out')
    expect(screen.getByRole('button', { name: 'Continue with a passkey' })).toBeEnabled()
    expect(server.to(SUBMIT)).toHaveLength(0)
  })

  it('moves between methods with the arrow keys', async () => {
    fakeServer({ [START]: { body: login() } })
    stubPasskeys(() => new Promise(() => undefined))
    const { user } = openApp('/login')
    const list = await screen.findByRole('tablist')
    within(list).getByRole('tab', { name: 'Passkey' }).focus()
    await user.keyboard('{ArrowRight}')
    expect(within(list).getByRole('tab', { name: 'Password' })).toHaveFocus()
    expect(within(list).getByRole('tab', { name: 'Password' })).toHaveAttribute('aria-selected', 'true')
  })
})
