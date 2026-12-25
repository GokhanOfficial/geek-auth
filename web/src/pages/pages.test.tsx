import { screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { apiError, fakeServer, input, kratosError, KRATOS, login, openApp, tooMany, withNodes } from '../test/server'

describe('consent', () => {
  const GET = 'GET /api/hydra/consent'
  const POST = 'POST /api/hydra/consent'
  const request = {
    body: {
      client: { id: 'c1', name: 'Vaultwarden', uri: 'https://vault.example.com', policy_uri: 'javascript:alert(1)', tos_uri: '' },
      scopes: ['openid', 'email', 'custom:read'],
      identity: { email: 'ada@example.com', name: 'Ada Example', username: 'ada' },
    },
  }

  it('says who asks for what and always mentions role and apps', async () => {
    fakeServer({ [GET]: request })
    openApp('/consent?consent_challenge=CC')
    expect(await screen.findByRole('heading', { name: 'Vaultwarden would like to know you' })).toBeInTheDocument()
    expect(screen.getByText('ada@example.com')).toBeInTheDocument()
    expect(screen.getByText(/Your email address and whether/)).toBeInTheDocument()
    expect(screen.getByText('custom:read')).toBeInTheDocument()
    expect(screen.getByText(/Your role and the list of apps/)).toBeInTheDocument()
    expect(screen.queryByText(/Your name and username/)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Privacy policy' })).not.toBeInTheDocument()
  })

  it.each([
    ['Allow', 'accept', true],
    ['Deny', 'reject', false],
  ])('%s answers and follows the redirect', async (button, action, remember) => {
    const server = fakeServer({ [GET]: request, [POST]: { body: { redirect_to: 'https://hydra.example.com/next' } } })
    const { user, assign } = openApp('/consent?consent_challenge=CC')
    await user.click(await screen.findByRole('checkbox'))
    await user.click(screen.getByRole('button', { name: button }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://hydra.example.com/next'))
    expect(server.to(POST)[0]?.body).toEqual({ consent_challenge: 'CC', action, remember })
  })

  it('explains a mismatch and offers no button', async () => {
    fakeServer({ [GET]: apiError(403, 'subject_mismatch') })
    openApp('/consent?consent_challenge=CC')
    expect(await screen.findByText('This request belongs to another account')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Allow' })).not.toBeInTheDocument()
  })
})

describe('logout', () => {
  const GET = 'GET /api/hydra/logout'
  const POST = 'POST /api/hydra/logout'
  const request = { body: { identity: { email: 'ada@example.com', name: 'Ada Example', username: 'ada' } } }

  it('signs out only after the button is pressed', async () => {
    const server = fakeServer({ [GET]: request, [POST]: { body: { redirect_to: 'https://hydra.example.com/next' } } })
    const { user, assign } = openApp('/logout?logout_challenge=LC')
    expect(await screen.findByRole('heading', { name: 'Sign out?' })).toBeInTheDocument()
    expect(screen.getByText('ada@example.com')).toBeInTheDocument()
    expect(server.to(GET)[0]?.url.searchParams.get('logout_challenge')).toBe('LC')
    expect(server.to(POST)).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://hydra.example.com/next'))
    expect(server.to(POST)[0]?.body).toEqual({ logout_challenge: 'LC' })
  })

  it('leaves without signing out, also when no account is known', async () => {
    const server = fakeServer({
      [GET]: { body: { identity: null } },
      'GET /self-service/login/browser': { body: login() },
    })
    const { user } = openApp('/logout?logout_challenge=LC')
    await user.click(await screen.findByRole('link', { name: 'Stay signed in' }))
    await waitFor(() => expect(window.location.pathname).toBe('/login'))
    expect(server.to(POST)).toHaveLength(0)
  })

  it('recognises a rate limit in front of the portal API', async () => {
    fakeServer({ [GET]: request, [POST]: tooMany('6') })
    const { user } = openApp('/logout?logout_challenge=LC')
    await user.click(await screen.findByRole('button', { name: 'Sign out' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many attempts. Wait a minute and try again.')
  })

  it('explains a used request and keeps the page after a passing error', async () => {
    fakeServer({ [GET]: request, [POST]: [apiError(503, 'upstream_unavailable'), apiError(410, 'challenge_expired')] })
    const { user } = openApp('/logout?logout_challenge=LC')
    await user.click(await screen.findByRole('button', { name: 'Sign out' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('isn’t answering')
    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(await screen.findByText(/too old or was already used/)).toBeInTheDocument()
  })
})

describe('recovery', () => {
  const START = 'GET /self-service/recovery/browser'
  const SUBMIT = 'POST /self-service/recovery'
  const askEmail = () => withNodes(login(), [input('default', 'csrf_token', 'r'), input('code', 'email')])
  const askCode = () => withNodes(login({ state: 'sent_email' }), [input('default', 'csrf_token', 'r2'), input('code', 'code')])
  const wrong = () => {
    const flow = askCode()
    flow.ui.messages = [{ id: 4060006, text: 'x', type: 'error' }]
    return flow
  }
  const settings = `http://localhost:8080/settings?flow=abc`

  it('goes from email to code to settings, also past a wrong code answered with 200', async () => {
    const server = fakeServer({
      [START]: { body: askEmail() },
      [SUBMIT]: [
        { body: askCode() },
        { body: wrong() },
        kratosError(422, 'browser_location_change_required', { redirect_browser_to: settings }),
      ],
    })
    const { user, assign } = openApp('/recovery')
    await user.type(await screen.findByLabelText('Email'), 'ada@example.com{Enter}')
    expect(await screen.findByText(/If an account uses ada@example.com/)).toBeInTheDocument()
    await user.type(screen.getByLabelText('Six-digit recovery code'), '111111{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('wrong or was already used')
    await user.type(screen.getByLabelText('Six-digit recovery code'), '123456{Enter}')
    await waitFor(() => expect(assign).toHaveBeenCalledWith(settings))
    expect(server.to(SUBMIT).map((c) => c.body)).toEqual([
      { method: 'code', email: 'ada@example.com', csrf_token: 'r' },
      { method: 'code', code: '111111', csrf_token: 'r2' },
      { method: 'code', code: '123456', csrf_token: 'r2' },
    ])
  })

  it('says how long to wait after too many codes, without the result of an earlier one', async () => {
    fakeServer({ 'GET /self-service/recovery/flows': { body: askCode() }, [SUBMIT]: [{ body: wrong() }, tooMany('1')] })
    const { user } = openApp('/recovery?flow=given')
    await user.type(await screen.findByLabelText('Six-digit recovery code'), '111111{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('wrong or was already used')
    await user.type(screen.getByLabelText('Six-digit recovery code'), '222222{Enter}')
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Too many attempts. Try again in 1 second.'))
  })

  it('accepts an administrator’s flow and starts over when it expired', async () => {
    fakeServer({ 'GET /self-service/recovery/flows': { status: 410, body: {} }, [START]: { body: askEmail() } })
    openApp('/recovery?flow=old')
    expect(await screen.findByText(/had expired/)).toBeInTheDocument()
    expect(screen.getByLabelText('Email')).toBeInTheDocument()
  })
})

describe('error page', () => {
  it('never prints what the address contains', async () => {
    fakeServer({})
    openApp('/error?code=Call%20555&id=evil-text&message=hello')
    expect(await screen.findByRole('heading', { name: 'That didn’t work' })).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent(/Call 555|evil-text|hello/)
  })

  it('explains known codes and Kratos errors', async () => {
    const id = '59114c9b-f481-40a8-a0b5-fa39f85bf82f'
    const server = fakeServer({ 'GET /self-service/errors': { body: { id, error: { id: 'self_service_flow_return_to_forbidden' } } } })
    openApp(`/error?id=${id}`)
    expect(await screen.findByText(/isn’t on the allowed list/)).toBeInTheDocument()
    expect(server.to('GET /self-service/errors')[0]?.url.origin).toBe(KRATOS)
    openApp('/error?code=challenge_expired')
    expect((await screen.findAllByText('This request has expired')).length).toBeGreaterThan(0)
  })
})

describe('language', () => {
  it('switches to Turkish everywhere and remembers it', async () => {
    fakeServer({ 'GET /self-service/login/browser': { body: login() } })
    const { user } = openApp('/login')
    await user.click(await screen.findByRole('button', { name: /Türkçe/ }))
    expect(screen.getByRole('heading', { name: 'Buyurun, içeri geçin' })).toBeInTheDocument()
    expect(document.documentElement.lang).toBe('tr')
    expect(localStorage.getItem('portal.lang')).toBe('tr')
    await waitFor(() => expect(document.title).toBe('Giriş yapın – Example ID'))
  })
})
