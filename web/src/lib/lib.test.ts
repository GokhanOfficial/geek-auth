import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { detectLang, dictionaries, translator } from '../i18n'
import { bladePaths } from './aperture'
import { describeDevice, plainAddress } from './device'
import { browser, leaveTo, leaveToTrusted } from './nav'
import { fromBase64Url, parseCreationOptions, parseRequestOptions, toBase64Url } from './webauthn'

describe('i18n', () => {
  const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort()

  it('has the same keys and placeholders in both languages', () => {
    expect(Object.keys(dictionaries.tr).sort()).toEqual(Object.keys(dictionaries.en).sort())
    for (const [key, text] of Object.entries(dictionaries.en)) {
      const other = dictionaries.tr[key as keyof typeof dictionaries.tr]
      expect(other.trim(), key).not.toBe('')
      expect(holes(other), key).toEqual(holes(text))
    }
  })

  it('prefers the stored choice, then the browser, then English', () => {
    expect(detectLang('en', ['tr-TR'])).toBe('en')
    expect(detectLang('xx', ['de-DE', 'tr-TR', 'en'])).toBe('tr')
    expect(detectLang(null, ['de-DE'])).toBe('en')
  })

  it('translates Kratos messages by id and falls back to their text', () => {
    const { message } = translator('tr')
    expect(message({ id: 4000006, text: 'english', type: 'error' })).toMatch(/Bilgiler eşleşmiyor/)
    expect(message({ id: 4000032, text: 'english', type: 'error', context: { min_length: 12 } })).toBe('En az 12 karakter kullanın.')
    expect(message({ id: 4000032, text: 'english', type: 'error' })).toBe('english')
    expect(message({ id: 9999999, text: 'english', type: 'error' })).toBe('english')
  })
})

describe('navigation', () => {
  it.each(['javascript:alert(1)', 'data:text/html,x', '/relative', '', null])('refuses %s', (url) => {
    const assign = vi.spyOn(browser, 'assign').mockImplementation(() => undefined)
    expect(leaveTo(url)).toBe(false)
    expect(assign).not.toHaveBeenCalled()
  })

  it('trusts only the portal and Kratos', () => {
    vi.spyOn(browser, 'assign').mockImplementation(() => undefined)
    const kratos = 'https://id.example.com/kratos'
    expect(leaveToTrusted('https://id.example.com/x', kratos)).toBe(true)
    expect(leaveToTrusted('http://localhost:8080/settings', kratos)).toBe(true)
    expect(leaveToTrusted('https://id.example.com.evil.example/x', kratos)).toBe(false)
  })
})

describe('webauthn', () => {
  it('round-trips base64url without padding', () => {
    for (let length = 0; length < 8; length++) {
      const bytes = Uint8Array.from({ length }, (_, i) => 255 - i)
      const text = toBase64Url(bytes)
      expect(text).toMatch(/^[\w-]*$/)
      expect(fromBase64Url(text)).toEqual(bytes)
    }
    expect(fromBase64Url('-_8=')).toEqual(new Uint8Array([251, 255]))
  })

  it('decodes request and creation options', () => {
    const request = parseRequestOptions(
      JSON.stringify({ publicKey: { challenge: 'AQI', rpId: 'example.com', allowCredentials: [{ id: 'Aw', type: 'public-key' }] } }),
    )
    expect(request.challenge).toEqual(new Uint8Array([1, 2]))
    expect(request.rpId).toBe('example.com')
    expect(request.allowCredentials?.[0]?.id).toEqual(new Uint8Array([3]))
    const creation = parseCreationOptions(
      JSON.stringify({
        publicKey: {
          challenge: 'AQI',
          rp: { name: 'x' },
          user: { id: 'BA', name: 'ada', displayName: 'Ada' },
          pubKeyCredParams: [],
          excludeCredentials: [{ id: 'BQ', type: 'public-key' }],
        },
      }),
    )
    expect(creation.user).toEqual({ id: new Uint8Array([4]), name: 'ada', displayName: 'Ada' })
    expect(creation.excludeCredentials?.[0]?.id).toEqual(new Uint8Array([5]))
  })
})

describe('devices', () => {
  it('names common browsers and hides ports', () => {
    expect(describeDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0 Safari/537.36 Edg/140.0')).toEqual({
      browser: 'Edge',
      os: 'macOS',
    })
    expect(describeDevice('curl/8')).toBeNull()
    expect(plainAddress('192.0.2.1:80')).toBe('192.0.2.1')
    expect(plainAddress('[2001:db8::1]:80')).toBe('2001:db8::1')
    expect(plainAddress('2001:db8::1')).toBe('2001:db8::1')
  })
})

describe('aperture', () => {
  it('draws finite blades at every opening', () => {
    for (const open of [0, 0.2, 0.5, 1]) {
      const paths = bladePaths(11, 372, open)
      expect(paths).toHaveLength(11)
      expect(paths.join()).not.toMatch(/NaN|Infinity/)
    }
  })
})

describe('colour contrast', () => {
  const css = readFileSync('src/styles/index.css', 'utf8')
  const block = (start: string) => {
    const from = css.indexOf(start)
    const tokens = css.slice(from, css.indexOf('}', from)).matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)
    return Object.fromEntries([...tokens].map((m) => [m[1], m[2]])) as Record<string, string>
  }
  const luminance = (hex: string) => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const ratio = (a: string, b: string) => {
    const [low = 0, high = 0] = [luminance(a), luminance(b)].sort((x, y) => x - y)
    return (high + 0.05) / (low + 0.05)
  }

  it.each([
    ['light', ':root {'],
    ['dark', "[data-theme='dark'] {"],
  ])('meets AA in the %s theme', (_name, start) => {
    const c = block(start)
    for (const text of ['ink', 'muted', 'accent', 'good', 'bad']) {
      for (const ground of ['ground', 'surface', 'inset']) {
        expect(ratio(c[text] ?? '', c[ground] ?? ''), `${text} on ${ground}`).toBeGreaterThanOrEqual(4.5)
      }
    }
    expect(ratio(c['on-fill'] ?? '', c.fill ?? '')).toBeGreaterThanOrEqual(4.5)
    expect(ratio(c['on-fill'] ?? '', c['fill-hover'] ?? '')).toBeGreaterThanOrEqual(4.5)
    expect(ratio(c['line-strong'] ?? '', c.surface ?? '')).toBeGreaterThanOrEqual(3)
  })
})
