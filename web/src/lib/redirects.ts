const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

/** The backend's rule for redirect addresses, checked early to name the bad line. */
export function isRedirectUri(value: string): boolean {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (value.includes('#') || value.includes('*') || url.username || url.password) return false
  if (url.protocol === 'https:') return url.hostname !== ''
  if (url.protocol === 'http:') return LOOPBACK.has(url.hostname)
  return /^[a-z][a-z0-9+-]*(\.[a-z0-9+-]+)+:$/.test(url.protocol)
}
