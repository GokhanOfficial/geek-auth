/** Typed client for the portal backend. The contract is docs/api.md. */

export interface Config {
  brand_name: string
  public_url: string
  kratos_public_url: string
}

export interface Me {
  session: { id: string; aal: string; authenticated_at: string; expires_at: string; methods: string[] }
  identity: { id: string; email: string; email_verified: boolean; username: string; name: string }
  role: string
  apps: string[]
  is_admin: boolean
}

export interface ChallengeClient {
  id: string
  name: string
  uri: string
}

export interface ConsentRequest {
  client: ChallengeClient & { policy_uri: string; tos_uri: string }
  scopes: string[]
  identity: { email: string; name: string; username: string }
}

export interface LogoutRequest {
  identity: ConsentRequest['identity'] | null
}

export type UserState = 'active' | 'inactive'

export interface User {
  id: string
  state: UserState
  email: string
  email_verified: boolean
  username: string
  name: string
  role: string
  apps: string[]
  created_at: string
  updated_at: string
  is_self: boolean
}

export interface Recovery {
  link: string
  code: string
  expires_at: string
}

export interface NewUser {
  email: string
  username: string
  name: string
  password?: string
  role: 'admin' | 'user'
  apps: string[]
  send_recovery_link: boolean
}

export type UserPatch = Partial<{
  email: string
  username: string
  name: string
  role: 'admin' | 'user'
  apps: string[]
  state: UserState
}>

export type AuthMethod = 'client_secret_basic' | 'client_secret_post' | 'none'

export interface ClientInput {
  client_name: string
  client_id?: string
  client_uri?: string
  redirect_uris: string[]
  post_logout_redirect_uris?: string[]
  grant_types: string[]
  scope: string
  token_endpoint_auth_method: AuthMethod
  skip_consent?: boolean
}

export interface OidcClient extends Required<ClientInput> {
  response_types: string[]
  trusted: boolean
  created_at: string
  updated_at: string
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly fields: Record<string, string>
  constructor(status: number, code: string, fields: Record<string, string> = {}) {
    super(code)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.fields = fields
  }
}

interface Options {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  body?: unknown
  signal?: AbortSignal
}

async function call<T>(path: string, { method = 'GET', body, signal }: Options = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, {
      method,
      signal: signal ?? null,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? null : JSON.stringify(body),
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new ApiError(0, 'network')
  }
  // Comes from a reverse proxy, so the body is not JSON.
  if (response.status === 429) throw new ApiError(429, 'rate_limited')
  const text = await response.text()
  let data: unknown
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    throw new ApiError(response.status, 'upstream_error')
  }
  if (!response.ok) {
    const error = (data as { error?: { code?: string; fields?: Record<string, string> } }).error
    throw new ApiError(response.status, error?.code ?? 'upstream_error', error?.fields)
  }
  return data as T
}

function query(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value)
  const text = search.toString()
  return text ? `?${text}` : ''
}

const id = encodeURIComponent
type Warned = { warnings?: string[] }

export const api = {
  config: () => call<Config>('/api/config'),
  me: () => call<Me>('/api/me'),

  challengeClient: (login_challenge: string) =>
    call<{ client: ChallengeClient }>(`/api/hydra/login${query({ login_challenge })}`),
  completeLogin: (login_challenge: string) =>
    call<{ redirect_to: string }>('/api/hydra/login/complete', { method: 'POST', body: { login_challenge } }),
  consent: (consent_challenge: string) =>
    call<ConsentRequest>(`/api/hydra/consent${query({ consent_challenge })}`),
  answerConsent: (consent_challenge: string, action: 'accept' | 'reject', remember: boolean) =>
    call<{ redirect_to: string }>('/api/hydra/consent', {
      method: 'POST',
      body: { consent_challenge, action, remember },
    }),
  logout: (logout_challenge: string) =>
    call<LogoutRequest>(`/api/hydra/logout${query({ logout_challenge })}`),
  confirmLogout: (logout_challenge: string) =>
    call<{ redirect_to: string }>('/api/hydra/logout', { method: 'POST', body: { logout_challenge } }),

  users: (
    params: { q?: string; state?: string; role?: string; page_token?: string },
    signal?: AbortSignal,
  ) =>
    call<{ users: User[]; next_page_token: string; truncated: boolean }>(
      `/api/admin/users${query(params)}`,
      signal ? { signal } : {},
    ),
  createUser: (body: NewUser) =>
    call<{ user: User; recovery: Recovery | null } & Warned>('/api/admin/users', { method: 'POST', body }),
  updateUser: (user: string, body: UserPatch) =>
    call<{ user: User } & Warned>(`/api/admin/users/${id(user)}`, { method: 'PATCH', body }),
  deleteUser: (user: string) => call<Warned>(`/api/admin/users/${id(user)}`, { method: 'DELETE' }),
  revokeSessions: (user: string) =>
    call<Warned>(`/api/admin/users/${id(user)}/sessions`, { method: 'DELETE' }),
  createRecovery: (user: string) =>
    call<{ recovery: Recovery } & Warned>(`/api/admin/users/${id(user)}/recovery`, { method: 'POST' }),

  clients: (page_token?: string) =>
    call<{ clients: OidcClient[]; next_page_token: string }>(
      `/api/admin/clients${query({ page_token })}`,
    ),
  createClient: (body: ClientInput) =>
    call<{ client: OidcClient; client_secret: string } & Warned>('/api/admin/clients', {
      method: 'POST',
      body,
    }),
  updateClient: (client: string, body: Partial<ClientInput>) =>
    call<{ client: OidcClient } & Warned>(`/api/admin/clients/${id(client)}`, { method: 'PATCH', body }),
  deleteClient: (client: string) =>
    call<Warned>(`/api/admin/clients/${id(client)}`, { method: 'DELETE' }),
}
