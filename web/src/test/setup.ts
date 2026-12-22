import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'
import { setLang } from '../i18n'
import { forgetMe } from '../lib/session'

// A busy CI machine needs more than the default second for the first render.
configure({ asyncUtilTimeout: 5000 })

// jsdom has no media queries; reduced motion also removes the scene's delays.
window.matchMedia = (query: string) =>
  ({
    matches: query.includes('reduced-motion'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }) as unknown as MediaQueryList
window.scrollTo = () => undefined

if (typeof HTMLDialogElement.prototype.showModal !== 'function') {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  window.history.replaceState(null, '', '/')
  setLang('en')
  forgetMe()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
