import { render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { App } from '../App'
import type { Me, OidcClient, User } from '../lib/api'
import type { Flow, UiNode } from '../lib/kratos'
import { browser } from '../lib/nav'
import loginFlow from './fixtures/login_flow.json'
import settingsFlow from './fixtures/settings_flow.json'

export const KRATOS = 'http://localhost:4433'

export interface Call {
  method: string
  url: URL
  body: Record<string, unknown> | undefined
  init: RequestInit
}
/** `raw` is a body that is not JSON, such as a reverse proxy's own error page. */
type Reply = { status?: number; body?: unknown; raw?: string; headers?: Record<string, string> }
type Handler = Reply | ((call: Call) => Reply | Promise<Reply>)

/**
 * Stands in for the portal API and Kratos. Routes are `"METHOD /path"`; a list
 * answers call by call and then repeats its last entry. Anything that is not
 * routed fails the request, and `calls` records everything.
 */
export function fakeServer(routes: Record<string, Handler | Handler[]>) {
  const calls: Call[] = []
  const table: Record<string, Handler | Handler[]> = {
    'GET /api/config': {
      body: { brand_name: 'Example ID', public_url: 'http://localhost:8080', kratos_public_url: KRATOS },
    },
    'GET /api/me': { status: 401, body: { error: { code: 'unauthenticated' } } },
    ...routes,
  }
  const counts: Record<string, number> = {}
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, 'http://localhost:8080')
    const call: Call = {
      method: init.method ?? 'GET',
      url,
      body: init.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : undefined,
      init,
    }
    calls.push(call)
    const key = `${call.method} ${url.pathname}`
    const entry = table[key]
    if (!entry) throw new TypeError(`no route: ${key}`)
    const n = (counts[key] = (counts[key] ?? 0) + 1)
    const handler = Array.isArray(entry) ? (entry[n - 1] ?? entry.at(-1)) : entry
    const { status = 200, body, raw, headers = {} } = (await (typeof handler === 'function' ? handler(call) : handler)) as Reply
    return new Response(status === 204 ? null : (raw ?? JSON.stringify(body ?? {})), { status, headers })
  })
  const to = (key: string) => calls.filter((c) => `${c.method} ${c.url.pathname}` === key)
  return { calls, to, table }
}

export function openApp(path: string) {
  window.history.replaceState(null, '', path)
  const assign = vi.spyOn(browser, 'assign').mockImplementation(() => undefined)
  render(<App />)
  return { assign, user: userEvent.setup({ delay: null }) }
}

const later = () => new Date(Date.now() + 600_000).toISOString()

/** Captured flows are old; give them a future expiry. */
export const fresh = (flow: unknown, extra: Partial<Flow> = {}): Flow => ({
  ...(structuredClone(flow) as Flow),
  expires_at: later(),
  ...extra,
})

export const login = (extra: Partial<Flow> = {}) => fresh(loginFlow, extra)
export const settings = (extra: Partial<Flow> = {}) => fresh(settingsFlow, extra)

export const input = (group: string, name: string, value?: unknown, extra: Partial<UiNode> = {}): UiNode => ({
  type: 'input',
  group,
  attributes: { node_type: 'input', name, type: 'text', value },
  messages: [],
  meta: {},
  ...extra,
})

export const withNodes = (flow: Flow, nodes: UiNode[]): Flow => ({ ...flow, ui: { ...flow.ui, nodes } })

export const secondStep = (...names: string[]) =>
  withNodes(login({ id: 'aal2-flow', requested_aal: 'aal2' }), [
    input('default', 'csrf_token', 'csrf-2'),
    ...names.map((name) => input(name === 'totp_code' ? 'totp' : 'lookup_secret', name)),
  ])

export const kratosError = (status: number, id: string, extra: object = {}): Reply => ({
  status,
  body: { error: { id, code: status }, ...extra },
})

export const apiError = (status: number, code: string): Reply => ({ status, body: { error: { code } } })

/** What Traefik's rate limiter answers. */
export const tooMany = (wait?: string): Reply => ({
  status: 429,
  raw: 'Too Many Requests',
  headers: wait === undefined ? {} : { 'Retry-After': wait },
})

/** The browser hides the reason: no network, or an answer without CORS headers. */
export const unreadable = (): Reply => {
  throw new TypeError('Failed to fetch')
}

export const needsAal2 = (returnTo = '') =>
  kratosError(422, 'browser_location_change_required', {
    redirect_browser_to: `${KRATOS}/self-service/login/browser?aal=aal2${returnTo && `&return_to=${encodeURIComponent(returnTo)}`}`,
  })

export const me = (extra: Partial<Me> = {}): Me => ({
  session: { id: 's1', aal: 'aal1', authenticated_at: later(), expires_at: later(), methods: ['password'] },
  identity: { id: 'u1', email: 'ada@example.com', email_verified: true, username: 'ada', name: 'Ada Example' },
  role: 'user',
  apps: ['vault'],
  is_admin: false,
  ...extra,
})

export const admin = () => me({ role: 'admin', is_admin: true })

export const person = (extra: Partial<User> = {}): User => ({
  id: 'u2',
  state: 'active',
  email: 'grace@example.com',
  email_verified: true,
  username: 'grace',
  name: 'Grace Example',
  role: 'user',
  apps: ['vault'],
  created_at: '2026-01-02T03:04:05Z',
  updated_at: '2026-01-02T03:04:05Z',
  is_self: false,
  ...extra,
})

export const oidcClient = (extra: Partial<OidcClient> = {}): OidcClient => ({
  client_id: 'client-1',
  client_name: 'Wiki',
  client_uri: '',
  redirect_uris: ['https://wiki.example.com/cb'],
  post_logout_redirect_uris: [],
  grant_types: ['authorization_code'],
  response_types: ['code'],
  scope: 'openid email',
  token_endpoint_auth_method: 'client_secret_basic',
  skip_consent: false,
  trusted: false,
  created_at: '2026-01-02T03:04:05Z',
  updated_at: '2026-01-02T03:04:05Z',
  ...extra,
})
