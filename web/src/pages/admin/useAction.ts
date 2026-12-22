import { useState } from 'react'
import { ApiError } from '../../lib/api'
import { codeKey, useI18n, type Key } from '../../i18n'
import { navigate } from '../../lib/router'
import { loginPath } from '../../lib/session'
import type { Feedback } from './AdminPage'

/** Runs one admin call at a time and turns its outcome into words. */
export function useAction(invalid: Key = 'code.validation_failed') {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<Feedback>(null)
  const [fields, setFields] = useState<Record<string, string>>({})
  const [warnings, setWarnings] = useState<string[]>([])

  async function run<T extends { warnings?: string[] }>(call: () => Promise<T>, done?: string): Promise<T | null> {
    setBusy(true)
    setFeedback(null)
    setFields({})
    setWarnings([])
    try {
      const result = await call()
      const codes = result.warnings ?? []
      setWarnings(codes)
      if (done && !codes.length) setFeedback({ tone: 'success', text: done })
      return result
    } catch (error) {
      const failure = error instanceof ApiError ? error : new ApiError(0, 'upstream_error')
      const need = { unauthenticated: 'login', aal2_required: 'aal2' }[failure.code] as 'login' | 'aal2' | undefined
      if (need) navigate(loginPath(need, window.location.pathname))
      setFields(failure.fields)
      setFeedback({ tone: 'error', text: t(failure.code === 'validation_failed' ? invalid : codeKey(failure.code)) })
      return null
    } finally {
      setBusy(false)
    }
  }

  const fieldError = (name: string) => {
    const reason = fields[name]
    if (reason === undefined) return undefined
    return t(reason === 'required' ? 'field.required' : 'field.invalid')
  }

  return { busy, feedback, setFeedback, warnings, run, fieldError }
}

/** Only the changed keys of `next`, compared by value. */
export function changes<T extends object>(previous: T, next: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(next).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(previous[key as keyof T])),
  ) as Partial<T>
}
