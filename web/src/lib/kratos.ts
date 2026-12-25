/** Direct browser client for the Kratos public API (JSON browser flows). */

export interface UiMessage {
  id: number
  text: string
  type: 'info' | 'error' | 'success'
  context?: Record<string, unknown>
}

export interface UiNode {
  type: string
  group: string
  attributes: {
    node_type: string
    name?: string
    id?: string
    type?: string
    value?: unknown
    src?: string
    required?: boolean
    disabled?: boolean
    pattern?: string
    maxlength?: number
    text?: UiMessage
  }
  messages: UiMessage[]
  meta: { label?: UiMessage }
}

export interface Flow {
  id: string
  expires_at: string
  return_to?: string
  state?: string
  refresh?: boolean
  requested_aal?: string
  ui: { action: string; method: string; nodes: UiNode[]; messages?: UiMessage[] }
  identity?: { traits: Record<string, unknown> }
}

export interface Device {
  ip_address?: string
  user_agent?: string
  location?: string
}

export interface KratosSession {
  id: string
  authenticated_at: string
  authenticator_assurance_level: string
  authentication_methods?: { method: string }[]
  devices?: Device[]
}

/** `wait`: seconds until the next attempt, if a rate limit says so. */
export interface Failure {
  id: string
  wait?: number
}

export type Outcome<T = unknown> =
  | { type: 'flow'; flow: Flow }
  | { type: 'ok'; data: T }
  /** The flow is gone (410), unknown, or belongs to another CSRF cookie. */
  | { type: 'expired' }
  | { type: 'redirect'; url: string }
  | ({ type: 'error'; status: number } & Failure)

export type FlowKind = 'login' | 'settings' | 'recovery'
export type Payload = Record<string, unknown>

interface ErrorBody {
  error?: { id?: string }
  redirect_browser_to?: string
}

const STALE = new Set([
  'self_service_flow_expired',
  'security_csrf_violation',
  'security_identity_mismatch',
])

async function request<T>(base: string, path: string, init: RequestInit = {}): Promise<Outcome<T>> {
  let response: Response
  let text: string
  try {
    response = await fetch(base.replace(/\/+$/, '') + path, {
      ...init,
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
    })
    text = await response.text()
  } catch {
    return { type: 'error', id: 'network', status: 0 }
  }
  // Comes from the reverse proxy, not from Kratos, so the body is not JSON.
  if (response.status === 429) {
    const wait = Number(response.headers.get('Retry-After'))
    return { type: 'error', id: 'rate_limited', status: 429, ...(wait > 0 && { wait }) }
  }
  let body: unknown
  try {
    body = text ? JSON.parse(text) : {}
  } catch {
    return { type: 'error', id: 'upstream_error', status: response.status }
  }
  // Rejected input comes back as 400 with the complete flow.
  if (body && typeof body === 'object' && 'ui' in body && (response.ok || response.status === 400)) {
    return { type: 'flow', flow: body as Flow }
  }
  if (response.ok) return { type: 'ok', data: body as T }

  const { error, redirect_browser_to } = body as ErrorBody
  const id = error?.id ?? ''
  if (response.status === 410 || STALE.has(id)) return { type: 'expired' }
  if (response.status === 422 && redirect_browser_to) return { type: 'redirect', url: redirect_browser_to }
  if (!id && path.includes('/flows?') && [403, 404].includes(response.status)) return { type: 'expired' }
  return { type: 'error', id: id || 'upstream_error', status: response.status }
}

export interface StartOptions {
  refresh?: boolean
  aal2?: boolean
  returnTo?: string
}

function startQuery({ refresh, aal2, returnTo }: StartOptions): string {
  const search = new URLSearchParams()
  if (refresh) search.set('refresh', 'true')
  if (aal2) search.set('aal', 'aal2')
  if (returnTo) search.set('return_to', returnTo)
  const text = search.toString()
  return text ? `?${text}` : ''
}

export const kratos = {
  start: (base: string, kind: FlowKind, options: StartOptions = {}) =>
    request(base, `/self-service/${kind}/browser${startQuery(options)}`),

  /** Address for a top-level navigation, where Kratos itself validates `return_to`. */
  startUrl: (base: string, returnTo: string) =>
    `${base.replace(/\/+$/, '')}/self-service/login/browser${startQuery({ returnTo })}`,

  flow: (base: string, kind: FlowKind, id: string) =>
    request(base, `/self-service/${kind}/flows?id=${encodeURIComponent(id)}`),

  submit: (base: string, kind: FlowKind, flow: Flow, payload: Payload) =>
    request(base, `/self-service/${kind}?flow=${encodeURIComponent(flow.id)}`, {
      method: 'POST',
      body: JSON.stringify({ ...payload, csrf_token: csrfToken(flow) }),
    }),

  currentSession: (base: string) => request<KratosSession>(base, '/sessions/whoami'),
  otherSessions: (base: string) => request<KratosSession[]>(base, '/sessions'),
  revokeSession: (base: string, id: string) =>
    request(base, `/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  revokeOtherSessions: (base: string) => request(base, '/sessions', { method: 'DELETE' }),

  logout: (base: string) => request<{ logout_url: string; logout_token: string }>(base, '/self-service/logout/browser'),
  finishLogout: (base: string, token: string) =>
    request(base, `/self-service/logout?token=${encodeURIComponent(token)}`),
  error: (base: string, id: string) =>
    request<{ error?: { id?: string; code?: number } }>(base, `/self-service/errors?id=${encodeURIComponent(id)}`),
}

export function node(flow: Flow | null | undefined, name: string): UiNode | undefined {
  return flow?.ui.nodes.find((n) => n.attributes.name === name || n.attributes.id === name)
}

export function nodeValue(flow: Flow | null | undefined, name: string): string {
  const value = node(flow, name)?.attributes.value
  return typeof value === 'string' ? value : ''
}

const csrfToken = (flow: Flow) => nodeValue(flow, 'csrf_token')

/** General and field messages of one method, without those of the others. */
export function messagesFor(flow: Flow | null | undefined, ...names: string[]): UiMessage[] {
  if (!flow) return []
  const fields = names.flatMap((name) => node(flow, name)?.messages ?? [])
  return [...(flow.ui.messages ?? []), ...fields]
}

export const hasErrors = (flow: Flow) =>
  [...(flow.ui.messages ?? []), ...flow.ui.nodes.flatMap((n) => n.messages)].some((m) => m.type === 'error')

export const isExpired = (flow: Flow) => Date.parse(flow.expires_at) <= Date.now() + 5_000
