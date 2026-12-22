import { createStore, readPreference, useStore, writePreference } from './store'

export type ThemeChoice = 'system' | 'light' | 'dark'
const KEY = 'portal.theme'

function initial(): ThemeChoice {
  const stored = readPreference(KEY)
  return stored === 'light' || stored === 'dark' ? stored : 'system'
}

const store = createStore<ThemeChoice>(initial())

function apply() {
  const choice = store.get()
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches
  const theme = choice === 'system' ? (systemDark ? 'dark' : 'light') : choice
  document.documentElement.dataset.theme = theme
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme === 'dark' ? '#161513' : '#f8f6ef')
}

export function watchSystemTheme() {
  apply()
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', apply)
}

export function setTheme(choice: ThemeChoice) {
  writePreference(KEY, choice === 'system' ? null : choice)
  store.set(choice)
  apply()
}

export const useTheme = () => useStore(store)

export const prefersReducedMotion = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches
