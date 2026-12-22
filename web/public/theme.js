// Runs before first paint: applies the stored or system theme and language.
;(function () {
  var root = document.documentElement
  var theme = null
  var lang = null
  try {
    theme = localStorage.getItem('portal.theme')
    lang = localStorage.getItem('portal.lang')
  } catch {
    // Storage may be blocked; system defaults apply.
  }
  if (theme !== 'light' && theme !== 'dark') {
    theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  if (lang !== 'tr' && lang !== 'en') {
    lang = /^tr\b/i.test(navigator.language || '') ? 'tr' : 'en'
  }
  root.dataset.theme = theme
  root.lang = lang
  var meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.content = theme === 'dark' ? '#161513' : '#f8f6ef'
})()
