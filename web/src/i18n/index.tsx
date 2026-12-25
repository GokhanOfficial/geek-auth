import { Fragment, useMemo, type ReactNode } from 'react'
import type { Failure, UiMessage } from '../lib/kratos'
import { createStore, readPreference, useStore, writePreference } from '../lib/store'
import { en, type Dictionary, type Key } from './en'
import { tr } from './tr'

export type { Key }
export type Lang = 'en' | 'tr'

export const dictionaries: Record<Lang, Dictionary> = { en, tr }
const KEY = 'portal.lang'

export function detectLang(stored: string | null, languages: readonly string[]): Lang {
  if (stored === 'en' || stored === 'tr') return stored
  for (const tag of languages) {
    const base = tag.toLowerCase().split('-')[0]
    if (base === 'tr' || base === 'en') return base
  }
  return 'en'
}

const store = createStore<Lang>(detectLang(readPreference(KEY), navigator.languages))
document.documentElement.lang = store.get()

export function setLang(lang: Lang) {
  writePreference(KEY, lang)
  document.documentElement.lang = lang
  store.set(lang)
}

type Vars = Record<string, string | number>

function fill(template: string, vars: Vars): string {
  return template.replace(/\{(\w+)\}/g, (hole, name: string) => String(vars[name] ?? hole))
}

export interface Translator {
  lang: Lang
  t: (key: Key, vars?: Vars) => string
  /** Like `t`, but holes may be elements. */
  rich: (key: Key, parts: Record<string, ReactNode>) => ReactNode
  date: (iso: string) => string
  dateTime: (iso: string) => string
  message: (message: UiMessage) => string
  /** A failed call to Kratos, with the time to wait if it is known. */
  failure: (failure: Failure) => string
}

/** Kratos message ids are stable; its texts are English only. */
const KRATOS: Record<number, Key> = {
  1010003: 'kratos.confirm',
  1010004: 'kratos.second',
  1050001: 'kratos.saved',
  4000002: 'kratos.required',
  4000003: 'kratos.too_short',
  4000004: 'kratos.format',
  4000005: 'kratos.password_policy',
  4000006: 'kratos.credentials',
  4000007: 'kratos.duplicate',
  4000008: 'kratos.totp_wrong',
  4000010: 'kratos.not_verified',
  4000011: 'kratos.no_totp',
  4000012: 'kratos.lookup_used',
  4000014: 'kratos.no_lookup',
  4000015: 'kratos.no_account',
  4000016: 'kratos.lookup_wrong',
  4000017: 'kratos.too_long',
  4000027: 'kratos.duplicate',
  4000028: 'kratos.duplicate',
  4000031: 'kratos.password_similar',
  4000032: 'kratos.password_min',
  4000033: 'kratos.password_max',
  4000034: 'kratos.password_breached',
  4000035: 'kratos.no_account',
  4000037: 'kratos.no_account',
  4010001: 'kratos.expired',
  4010002: 'kratos.no_method',
  4010004: 'kratos.no_method',
  4010005: 'kratos.no_method',
  4010007: 'kratos.already_done',
  4050001: 'kratos.expired',
  4060001: 'kratos.already_done',
  4060002: 'kratos.recovery_failed',
  4060004: 'kratos.recovery_failed',
  4060005: 'kratos.expired',
  4060006: 'kratos.recovery_code',
  5000001: 'kratos.system',
}

export function translator(lang: Lang): Translator {
  const dictionary = dictionaries[lang]
  const t: Translator['t'] = (key, vars) => (vars ? fill(dictionary[key], vars) : dictionary[key])
  const format = (options: Intl.DateTimeFormatOptions) => (iso: string) => {
    const value = new Date(iso)
    return Number.isNaN(value.getTime()) ? '' : new Intl.DateTimeFormat(lang, options).format(value)
  }
  return {
    lang,
    t,
    rich: (key, parts) =>
      dictionary[key]
        .split(/(\{\w+\})/)
        .map((piece, i) => <Fragment key={i}>{parts[piece.slice(1, -1)] ?? piece}</Fragment>),
    date: format({ dateStyle: 'medium' }),
    dateTime: format({ dateStyle: 'medium', timeStyle: 'short' }),
    message: (message) => {
      const key = KRATOS[message.id]
      if (!key) return message.text
      const text = fill(dictionary[key], (message.context ?? {}) as Vars)
      return /\{\w+\}/.test(text) ? message.text : text
    },
    failure: ({ id, wait }) => {
      if (id !== 'rate_limited' || !wait) return t(codeKey(id))
      const [value, unit] = wait < 100 ? [wait, 'second'] : [Math.ceil(wait / 60), 'minute']
      return t('limit.wait', { time: new Intl.NumberFormat(lang, { style: 'unit', unit, unitDisplay: 'long' }).format(value) })
    },
  }
}

export function useI18n(): Translator {
  const lang = useStore(store)
  return useMemo(() => translator(lang), [lang])
}

export function hasKey(key: string): key is Key {
  return Object.hasOwn(en, key)
}

/** Text for an error code of the portal API. */
export function codeKey(code: string): Key {
  const key = `code.${code}`
  return hasKey(key) ? key : 'code.upstream_error'
}
