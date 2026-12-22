import { createContext, useContext, useEffect } from 'react'
import { api, ApiError, type Config, type Me } from './api'
import { kratos } from './kratos'
import { browser, leaveToTrusted } from './nav'
import { createStore, useStore } from './store'

export const ConfigContext = createContext<Config | null>(null)

export function useConfig(): Config {
  const config = useContext(ConfigContext)
  if (!config) throw new Error('ConfigContext is missing')
  return config
}

export type MeState =
  | { status: 'unknown' }
  | { status: 'loading' }
  | { status: 'anonymous' }
  | { status: 'aal2_required' }
  | { status: 'error'; code: string }
  | { status: 'ready'; me: Me }

const store = createStore<MeState>({ status: 'unknown' })

export async function refreshMe(): Promise<void> {
  if (store.get().status !== 'ready') store.set({ status: 'loading' })
  try {
    store.set({ status: 'ready', me: await api.me() })
  } catch (error) {
    const code = error instanceof ApiError ? error.code : 'upstream_error'
    if (code === 'unauthenticated') store.set({ status: 'anonymous' })
    else if (code === 'aal2_required') store.set({ status: 'aal2_required' })
    else store.set({ status: 'error', code })
  }
}

export const forgetMe = () => store.set({ status: 'unknown' })

/** The signed-in person; asks the backend once per page load. */
export function useMe(): MeState {
  const state = useStore(store)
  useEffect(() => {
    if (state.status === 'unknown') void refreshMe()
  }, [state.status])
  return state
}

/** Signs out through Kratos, which then sends the browser to the login page. */
export async function signOut(config: Config): Promise<boolean> {
  const result = await kratos.logout(config.kratos_public_url)
  if (result.type === 'ok') return leaveToTrusted(result.data.logout_url, config.kratos_public_url)
  if (result.type === 'error' && result.status === 401) {
    browser.assign('/login')
    return true
  }
  return false
}

/** Where to confirm an identity, and how to come back to this very page. */
export function loginPath(need: 'login' | 'refresh' | 'aal2', returnPath: string): string {
  const search = new URLSearchParams()
  if (need === 'refresh') search.set('refresh', 'true')
  if (need === 'aal2') search.set('aal', 'aal2')
  search.set('return_to', window.location.origin + returnPath)
  return `/login?${search}`
}
