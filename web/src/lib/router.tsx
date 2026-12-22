import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react'

const EVENT = 'portal:navigate'

function subscribe(listener: () => void) {
  window.addEventListener('popstate', listener)
  window.addEventListener(EVENT, listener)
  return () => {
    window.removeEventListener('popstate', listener)
    window.removeEventListener(EVENT, listener)
  }
}

const snapshot = () => window.location.pathname + window.location.search

/** In-app navigation. `to` must be a path on this portal. */
export function navigate(to: string, options: { replace?: boolean } = {}) {
  const url = new URL(to, window.location.origin)
  if (url.origin !== window.location.origin) throw new Error('navigate() only accepts portal paths')
  const target = url.pathname + url.search
  if (options.replace) window.history.replaceState(null, '', target)
  else if (target !== snapshot()) window.history.pushState(null, '', target)
  window.dispatchEvent(new Event(EVENT))
}

export interface Route {
  path: string
  query: URLSearchParams
}

export function useRoute(): Route {
  const current = useSyncExternalStore(subscribe, snapshot)
  const url = new URL(current, window.location.origin)
  return { path: url.pathname.replace(/\/+$/, '') || '/', query: url.searchParams }
}

type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }

export function Link({ to, onClick, children, ...rest }: LinkProps) {
  function follow(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event)
    if (event.defaultPrevented || event.button !== 0) return
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    navigate(to)
  }
  return (
    <a href={to} onClick={follow} {...rest}>
      {children}
    </a>
  )
}
