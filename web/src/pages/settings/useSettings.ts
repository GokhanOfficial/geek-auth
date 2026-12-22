import { useCallback, useEffect, useRef, useState } from 'react'
import { hasErrors, isExpired, kratos, type Flow, type Outcome, type Payload, type UiMessage } from '../../lib/kratos'
import { navigate, useRoute } from '../../lib/router'
import { loginPath, useConfig } from '../../lib/session'

/**
 * Kratos drops everything pending in a settings flow (new recovery codes, a
 * passkey challenge) when any method of that flow succeeds. Each method
 * therefore works in a flow of its own, and keeps its own messages.
 */
export type Method = 'profile' | 'password' | 'passkey' | 'totp' | 'lookup_secret'

export interface Settings {
  /** The latest saved state of the account, for anything a method has not touched. */
  flowOf: (method: Method) => Flow
  /** Starts a private flow for a method that has more than one step. */
  open: (method: Method) => Promise<Flow | null>
  submit: (method: Method, payload: Payload | ((flow: Flow) => Promise<Payload>)) => Promise<Flow | null>
  busy: Method | null
  /** Error of the connection or of Kratos itself, per method. */
  failure: Partial<Record<Method, string | undefined>>
  recovered: boolean
}

export type SettingsState =
  | { status: 'loading' }
  | { status: 'error'; code: string }
  | { status: 'ready'; settings: Settings }

const RECOVERED = 1060001

export function useSettings(): SettingsState {
  const base = useConfig().kratos_public_url
  const { path, query } = useRoute()
  const [initialFlow] = useState(() => query.get('flow') ?? '')
  const [flow, setFlow] = useState<Flow | null>(null)
  const [own, setOwn] = useState<Partial<Record<Method, Flow>>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<Method | null>(null)
  const [failure, setFailure] = useState<Partial<Record<Method, string | undefined>>>({})
  const [recovered, setRecovered] = useState(false)
  const working = useRef(false)

  // Kept in a ref so that switching tabs does not restart the flow.
  const here = useRef(path)
  useEffect(() => {
    here.current = path
  }, [path])

  /** Sends the person to confirm who they are. True when it navigated. */
  const confirmFirst = useCallback((result: Outcome): boolean => {
    if (result.type !== 'error') return false
    const need = {
      session_inactive: 'login',
      session_refresh_required: 'refresh',
      session_aal2_required: 'aal2',
    }[result.id] as 'login' | 'refresh' | 'aal2' | undefined
    if (!need) return false
    navigate(loginPath(need, here.current), { replace: need !== 'refresh' })
    return true
  }, [])

  const create = useCallback(() => kratos.start(base, 'settings'), [base])

  useEffect(() => {
    let alive = true
    queueMicrotask(async () => {
      if (!alive) return
      let result: Outcome = initialFlow ? await kratos.flow(base, 'settings', initialFlow) : await create()
      if (initialFlow && result.type === 'expired') result = await create()
      if (!alive) return
      if (result.type === 'flow') {
        setFlow(result.flow)
        const isRecovery = Boolean(result.flow.ui.messages?.some((m) => m.id === RECOVERED))
        setRecovered(isRecovery)
        // The flow id has done its job; keep the address shareable.
        if (initialFlow) navigate(isRecovery ? '/settings/security' : here.current, { replace: true })
      } else if (!confirmFirst(result)) {
        setError(result.type === 'error' ? result.id : 'upstream_error')
      }
    })
    return () => {
      alive = false
    }
  }, [base, create, confirmFirst, initialFlow])

  if (error) return { status: 'error', code: error }
  if (!flow) return { status: 'loading' }

  const report = (method: Method, code: string | undefined) =>
    setFailure((all) => ({ ...all, [method]: code }))

  const open: Settings['open'] = async (method) => {
    const result = await create()
    if (result.type === 'flow') {
      setOwn((all) => ({ ...all, [method]: result.flow }))
      return result.flow
    }
    if (!confirmFirst(result)) report(method, result.type === 'error' ? result.id : 'upstream_error')
    return null
  }

  const submit: Settings['submit'] = async (method, payload) => {
    if (working.current) return null
    working.current = true
    setBusy(method)
    report(method, undefined)
    try {
      const existing = own[method]
      const live = existing && !isExpired(existing) ? existing : await open(method)
      if (!live) return null
      const fields = typeof payload === 'function' ? await payload(live) : payload
      const result = await kratos.submit(base, 'settings', live, { method, ...fields })
      if (result.type === 'flow') {
        setOwn((all) => ({ ...all, [method]: result.flow }))
        if (hasErrors(result.flow)) return null
        if (result.flow.state === 'success') setRecovered((was) => was && method !== 'password' && method !== 'passkey')
        return result.flow
      }
      if (result.type === 'expired') {
        await open(method)
        report(method, 'flow_expired')
      } else if (!confirmFirst(result)) {
        report(method, result.type === 'error' ? result.id : 'upstream_error')
      }
      return null
    } finally {
      working.current = false
      setBusy(null)
    }
  }

  return {
    status: 'ready',
    settings: { flowOf: (method) => own[method] ?? flow, open, submit, busy, failure, recovered },
  }
}

/** Messages of a method's own attempt; the success text is worded per section. */
export function ownMessages(messages: UiMessage[]): UiMessage[] {
  return messages.filter((m) => m.type === 'error')
}
