/** Everything that leaves the current document goes through this object. */
export const browser = {
  assign(url: string) {
    window.location.assign(url)
  },
  reload() {
    window.location.reload()
  },
}

export function parseHttpUrl(value: string | null | undefined): URL | null {
  if (!value) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null
  } catch {
    return null
  }
}

/** Navigates only to absolute http(s) URLs. Returns false when refused. */
export function leaveTo(value: string | null | undefined): boolean {
  const url = parseHttpUrl(value)
  if (!url) return false
  browser.assign(url.href)
  return true
}

/** Like `leaveTo`, but only for the portal itself and Kratos. */
export function leaveToTrusted(value: string, kratosUrl: string): boolean {
  const url = parseHttpUrl(value)
  if (!url) return false
  const trusted = [window.location.origin, parseHttpUrl(kratosUrl)?.origin]
  return trusted.includes(url.origin) && leaveTo(url.href)
}
