const BROWSERS: [RegExp, string][] = [
  [/Edg(e|A|iOS)?\//, 'Edge'],
  [/OPR\//, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/(Firefox|FxiOS)\//, 'Firefox'],
  [/(Chrome|CriOS|Chromium)\//, 'Chrome'],
  [/Safari\//, 'Safari'],
]
const SYSTEMS: [RegExp, string][] = [
  [/iPhone/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Android/, 'Android'],
  [/CrOS/, 'ChromeOS'],
  [/Windows/, 'Windows'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/Linux/, 'Linux'],
]

/** A best guess from the user agent; `null` when nothing is recognised. */
export function describeDevice(userAgent = ''): { browser: string; os: string } | null {
  const browser = BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1]
  const os = SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1]
  return browser && os ? { browser, os } : null
}

/** Kratos stores the peer address with its port. */
export function plainAddress(address = ''): string {
  const first = address.split(',')[0]?.trim() ?? ''
  if (first.startsWith('[')) return first.slice(1, first.indexOf(']'))
  return /^[\d.]+:\d+$/.test(first) ? first.slice(0, first.indexOf(':')) : first
}
