import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, type ChallengeClient } from '../../lib/api'
import { hasErrors, isExpired, kratos, node, nodeValue, type Failure, type Flow, type Outcome, type Payload } from '../../lib/kratos'
import { browser, leaveTo, leaveToTrusted } from '../../lib/nav'
import { navigate } from '../../lib/router'
import { forgetMe, useConfig } from '../../lib/session'
import { prefersReducedMotion } from '../../lib/theme'
import { autofillSupported, getPasskey, passkeyFailure, passkeysSupported, type PasskeyFailure } from '../../lib/webauthn'
import type { SceneState } from '../../components/Aperture'

export type Fatal = 'challenge' | 'second' | 'loop' | 'upstream'
export type LoginNotice = 'renewed' | 'renewed_try' | 'return_ignored' | 'session_lost'
type Busy = 'passkey' | 'password' | 'second' | 'switch' | null

interface Attempt {
  refresh: boolean
  aal2: boolean
  returnTo: string
}

export interface LoginParams {
  challenge: string
  refresh: boolean
  aal2: boolean
  returnTo: string
  flowId: string
}

export function readLoginParams(query: URLSearchParams): LoginParams {
  return {
    challenge: query.get('login_challenge') ?? '',
    refresh: query.get('refresh') === 'true',
    aal2: query.get('aal') === 'aal2',
    returnTo: query.get('return_to') ?? '',
    flowId: query.get('flow') ?? '',
  }
}

const BOUNCE_KEY = 'portal.bounces'

/**
 * An app that rejects a valid session sends the browser straight back here.
 * Counts only times, never addresses, and gives up after three quick rounds.
 */
export function bouncedTooOften(now = Date.now()): boolean {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(BOUNCE_KEY) ?? '[]')
    const recent = (Array.isArray(stored) ? stored : []).filter(
      (time): time is number => typeof time === 'number' && now - time < 30_000,
    )
    if (recent.length >= 3) {
      sessionStorage.removeItem(BOUNCE_KEY)
      return true
    }
    sessionStorage.setItem(BOUNCE_KEY, JSON.stringify([...recent, now]))
  } catch {
    // Without storage there is no loop detection; Kratos still validates.
  }
  return false
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, prefersReducedMotion() ? 0 : ms))

const isAal2 = (flow: Flow) => flow.requested_aal === 'aal2'

export function useLogin(params: LoginParams) {
  const base = useConfig().kratos_public_url
  const [flow, setFlow] = useState<Flow | null>(null)
  const [client, setClient] = useState<ChallengeClient | null>(null)
  const [fatal, setFatal] = useState<Fatal | null>(null)
  const [notice, setNotice] = useState<LoginNotice | null>(null)
  const [passkeyError, setPasskeyError] = useState<PasskeyFailure | null>(null)
  const [offline, setOffline] = useState<Failure | null>(null)
  const [busy, setBusy] = useState<Busy>(null)
  const [scene, setScene] = useState<SceneState>('idle')
  const [done, setDone] = useState(false)

  const attempt = useRef<Attempt>({ refresh: params.refresh, aal2: params.aal2, returnTo: params.returnTo })
  const lostOnce = useRef(false)
  const autofill = useRef<AbortController | null>(null)
  const working = useRef(false)
  const sceneTimer = useRef(0)
  const { challenge, flowId } = params

  const fail = useCallback((kind: Fatal) => {
    setFatal(kind)
    setBusy(null)
    setScene('error')
  }, [])

  const flashError = useCallback(() => {
    setScene('error')
    clearTimeout(sceneTimer.current)
    sceneTimer.current = window.setTimeout(() => setScene((s) => (s === 'error' ? 'idle' : s)), 1600)
  }, [])

  const showFlow = useCallback((next: Flow) => {
    attempt.current = {
      refresh: Boolean(next.refresh),
      aal2: isAal2(next),
      returnTo: next.return_to ?? '',
    }
    setFlow(next)
    if (isAal2(next) && !node(next, 'totp_code') && !node(next, 'lookup_secret')) setFatal('second')
  }, [])

  /** Opens the door: scene first, then the navigation. */
  const leave = useCallback(async (go: () => boolean) => {
    setDone(true)
    setScene('success')
    await pause(650)
    if (!go()) {
      setDone(false)
      fail('upstream')
    }
  }, [fail])

  // `start`, `settle` and `complete` call each other, so they live in one object.
  const steps = useRef({
    start: async (_options: Attempt): Promise<Flow | null> => null,
    complete: async (): Promise<void> => undefined,
    finish: async (_returnTo: string | undefined): Promise<void> => undefined,
  })

  useEffect(() => {
    const s = steps.current

    s.start = async (options) => {
      const result = await kratos.start(base, 'login', options)
      if (result.type === 'flow') {
        showFlow(result.flow)
        return result.flow
      }
      if (result.type === 'error') {
        switch (result.id) {
          case 'session_already_available':
            if (challenge) await s.complete()
            else if (!options.returnTo) navigate('/settings', { replace: true })
            else if (bouncedTooOften()) fail('loop')
            // A top-level navigation: Kratos validates the address and redirects.
            else leaveTo(kratos.startUrl(base, options.returnTo))
            return null
          case 'session_aal1_required':
            return s.start({ ...options, aal2: false })
          case 'self_service_flow_return_to_forbidden':
            if (options.returnTo) {
              setNotice('return_ignored')
              return s.start({ ...options, returnTo: '' })
            }
        }
      }
      if (result.type === 'redirect' && leaveToTrusted(result.url, base)) return null
      fail('upstream')
      return null
    }

    s.complete = async () => {
      try {
        const { redirect_to } = await api.completeLogin(challenge)
        await leave(() => leaveTo(redirect_to))
      } catch (error) {
        const code = error instanceof ApiError ? error.code : 'upstream_error'
        setBusy(null)
        if (code === 'aal2_required') {
          setScene('idle')
          await s.start({ refresh: false, aal2: true, returnTo: '' })
        } else if (code === 'reauth_required') {
          setScene('idle')
          await s.start({ refresh: true, aal2: false, returnTo: '' })
        } else if (code === 'unauthenticated' && !lostOnce.current) {
          lostOnce.current = true
          setScene('idle')
          setNotice('session_lost')
          await s.start({ refresh: true, aal2: false, returnTo: '' })
        } else if (['challenge_expired', 'invalid_challenge', 'invalid_request'].includes(code)) {
          fail('challenge')
        } else {
          fail('upstream')
        }
      }
    }

    s.finish = async (returnTo) => {
      forgetMe()
      if (challenge) return s.complete()
      await leave(() => {
        if (returnTo) return leaveTo(returnTo)
        navigate('/settings', { replace: true })
        return true
      })
    }
  }, [base, challenge, fail, leave, showFlow])

  // First load. The microtask lets StrictMode's extra unmount cancel it.
  useEffect(() => {
    let alive = true
    queueMicrotask(async () => {
      if (!alive) return
      if (challenge) {
        api.challengeClient(challenge).then(
          (response) => setClient(response.client),
          (error: unknown) => {
            // Only the badge depends on this, unless the challenge itself is gone.
            const code = error instanceof ApiError ? error.code : ''
            if (code === 'challenge_expired' || code === 'invalid_challenge') fail('challenge')
          },
        )
      }
      if (flowId) {
        const result = await kratos.flow(base, 'login', flowId)
        if (result.type === 'flow') {
          showFlow(result.flow)
          return
        }
      }
      await steps.current.start(attempt.current)
    })
    return () => {
      alive = false
      autofill.current?.abort()
      clearTimeout(sceneTimer.current)
    }
  }, [base, challenge, flowId, fail, showFlow])

  // A tab left open overnight gets a new flow as soon as someone looks at it.
  useEffect(() => {
    if (!flow || fatal || done) return
    const renewIfStale = () => {
      if (document.visibilityState === 'visible' && !working.current && isExpired(flow)) {
        void steps.current.start(attempt.current)
      }
    }
    document.addEventListener('visibilitychange', renewIfStale)
    window.addEventListener('focus', renewIfStale)
    return () => {
      document.removeEventListener('visibilitychange', renewIfStale)
      window.removeEventListener('focus', renewIfStale)
    }
  }, [flow, fatal, done])

  const settle = useCallback(
    async (used: Flow, result: Outcome, method: 'passkey' | 'password' | 'second'): Promise<boolean> => {
      switch (result.type) {
        case 'ok':
          await steps.current.finish(used.return_to)
          return true
        case 'flow':
          setFlow(result.flow)
          setBusy(null)
          if (hasErrors(result.flow)) flashError()
          else setScene('idle')
          return false
        case 'expired': {
          setNotice(method === 'password' ? 'renewed' : 'renewed_try')
          setScene('idle')
          await steps.current.start(attempt.current)
          setBusy(null)
          return false
        }
        case 'redirect': {
          let aal = ''
          try {
            aal = new URL(result.url).searchParams.get('aal') ?? ''
          } catch {
            // Handled as an untrusted address below.
          }
          setBusy(null)
          if (aal === 'aal2') {
            setScene('idle')
            await steps.current.start({ refresh: false, aal2: true, returnTo: used.return_to ?? '' })
          } else if (!leaveToTrusted(result.url, base)) {
            fail('upstream')
          }
          return false
        }
        case 'error':
          setBusy(null)
          if (result.id === 'session_already_available') {
            await steps.current.start(attempt.current)
          } else {
            setOffline(result)
            flashError()
          }
          return false
      }
    },
    [base, fail, flashError],
  )

  const clearFeedback = () => {
    setNotice(null)
    setPasskeyError(null)
    setOffline(null)
    clearTimeout(sceneTimer.current)
  }

  /** Runs one attempt; a flow known to be stale is replaced before use. */
  const run = useCallback(
    async (method: 'passkey' | 'password' | 'second', payload: (flow: Flow) => Promise<Payload>): Promise<boolean> => {
      if (!flow || working.current) return false
      working.current = true
      clearFeedback()
      setBusy(method)
      try {
        const live = isExpired(flow) ? await steps.current.start(attempt.current) : flow
        if (!live) return false
        const body = await payload(live)
        setScene('verifying')
        return await settle(live, await kratos.submit(base, 'login', live, body), method)
      } finally {
        working.current = false
      }
    },
    [base, flow, settle],
  )

  const signInWithPasskey = async () => {
    autofill.current?.abort()
    try {
      await run('passkey', async (live) => {
        setScene('waiting')
        const assertion = await getPasskey(nodeValue(live, 'passkey_challenge'), {
          signal: new AbortController().signal,
        })
        return { method: 'passkey', passkey_login: assertion }
      })
    } catch (error) {
      setBusy(null)
      setPasskeyError(passkeyFailure(error))
      flashError()
    }
  }

  const signInWithPassword = (identifier: string, password: string) => {
    autofill.current?.abort()
    return run('password', async () => ({ method: 'password', identifier, password }))
  }

  const verifySecondStep = (method: 'totp' | 'lookup_secret', code: string) =>
    run('second', async () => ({
      method,
      [method === 'totp' ? 'totp_code' : 'lookup_secret']: code.replace(/\s/g, ''),
    }))

  /** Offers passkeys in the username field's autofill while the password tab is open. */
  const startAutofill = useCallback(() => {
    if (!flow || !nodeValue(flow, 'passkey_challenge') || isExpired(flow)) return () => undefined
    const controller = new AbortController()
    autofill.current = controller
    void (async () => {
      if (!(await autofillSupported()) || controller.signal.aborted) return
      try {
        const assertion = await getPasskey(nodeValue(flow, 'passkey_challenge'), {
          signal: controller.signal,
          autofill: true,
        })
        if (controller.signal.aborted) return
        await run('passkey', async () => ({ method: 'passkey', passkey_login: assertion }))
      } catch {
        // Autofill is a convenience: dismissing or aborting it is not an error.
      }
    })()
    return () => controller.abort()
  }, [flow, run])

  const switchAccount = async () => {
    if (working.current) return
    working.current = true
    setBusy('switch')
    clearFeedback()
    try {
      // Without a confirmed sign-out the next step would find the old session
      // and complete an app's challenge for the account the person is leaving.
      const session = await kratos.logout(base)
      const gone = session.type === 'ok' ? await kratos.finishLogout(base, session.data.logout_token) : session
      if (gone.type !== 'ok' && !(gone.type === 'error' && gone.status === 401)) {
        setOffline(gone.type === 'error' ? gone : { id: 'upstream_error' })
        flashError()
        return
      }
      forgetMe()
      setFatal(null)
      setScene('idle')
      await steps.current.start({ refresh: false, aal2: false, returnTo: attempt.current.returnTo })
    } finally {
      working.current = false
      setBusy(null)
    }
  }

  return {
    flow,
    client,
    fatal,
    notice,
    passkeyError,
    offline,
    busy,
    scene,
    done,
    canUsePasskey: passkeysSupported(),
    signInWithPasskey,
    signInWithPassword,
    verifySecondStep,
    startAutofill,
    switchAccount,
    retry: () => browser.reload(),
  }
}

export type Login = ReturnType<typeof useLogin>
