import { useEffect, useState, type ReactNode } from 'react'
import { setLang, useI18n, type Lang } from '../i18n'
import { Link, useRoute } from '../lib/router'
import { signOut, useConfig, useMe } from '../lib/session'
import { setTheme, useTheme, type ThemeChoice } from '../lib/theme'
import { Mark } from './Aperture'
import { cx } from './ui'

const THEMES: Record<ThemeChoice, { next: ThemeChoice; icon: ReactNode }> = {
  system: { next: 'light', icon: <path d="M12 4a8 8 0 0 0 0 16Z" fill="currentColor" /> },
  light: { next: 'dark', icon: <circle cx="12" cy="12" r="3.5" fill="currentColor" /> },
  dark: { next: 'system', icon: <circle cx="12" cy="12" r="8" fill="currentColor" /> },
}

export function Preferences() {
  const { t, lang } = useI18n()
  const theme = useTheme()
  const { next, icon } = THEMES[theme]
  return (
    <div className="flex items-center gap-1">
      <div role="group" aria-label={t('lang.label')} className="flex">
        {(['tr', 'en'] as Lang[]).map((code) => (
          <button
            key={code}
            type="button"
            lang={code}
            aria-pressed={lang === code}
            onClick={() => setLang(code)}
            className={cx(
              'min-h-11 min-w-10 rounded-lg text-sm font-semibold',
              lang === code ? 'text-ink underline decoration-accent decoration-2 underline-offset-[0.4em]' : 'text-muted hover:text-ink',
            )}
          >
            {code === 'tr' ? 'TR' : 'EN'} <span className="sr-only">{t(`lang.${code}`)}</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => setTheme(next)}
        aria-label={`${t('theme.label')}: ${t(`theme.${theme}`)}`}
        title={`${t('theme.label')}: ${t(`theme.${theme}`)}`}
        className="grid size-11 place-items-center rounded-lg text-ink hover:bg-inset"
      >
        <svg viewBox="0 0 24 24" className="size-5" stroke="currentColor" strokeWidth="1.8" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="8" />
          {icon}
        </svg>
      </button>
    </div>
  )
}

export function Brand() {
  const config = useConfig()
  return (
    <Link to="/" className="flex min-h-11 min-w-0 items-center gap-3 rounded-lg">
      <Mark size={30} />
      <span className="truncate font-serif text-[1.375rem] leading-none">{config.brand_name}</span>
    </Link>
  )
}

export function usePageTitle(title: string) {
  const { brand_name } = useConfig()
  useEffect(() => {
    document.title = `${title} – ${brand_name}`
  }, [title, brand_name])
}

/** Header, navigation and `main` for signed-in pages. */
export function Shell({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  const config = useConfig()
  const state = useMe()
  const { path } = useRoute()
  const [leaving, setLeaving] = useState(false)
  const signedIn = state.status === 'ready'
  const links = [
    ...(signedIn ? [{ to: '/settings', label: t('nav.account') }] : []),
    ...(signedIn && state.me.is_admin ? [{ to: '/admin', label: t('nav.admin') }] : []),
  ]

  async function leave() {
    setLeaving(true)
    if (!(await signOut(config))) setLeaving(false)
  }

  return (
    <div className="mx-auto flex min-h-dvh max-w-[76rem] flex-col px-4 sm:px-8">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-10 focus:rounded-lg focus:bg-surface focus:px-4 focus:py-3">
        {t('nav.skip')}
      </a>
      <header className="flex flex-wrap items-center gap-x-6 border-b border-line py-3">
        <div className="min-w-0 flex-1">
          <Brand />
        </div>
        {links.length > 0 && (
          <nav aria-label={t('nav.main')} className="order-last flex w-full items-center gap-6 md:order-none md:w-auto">
            {links.map(({ to, label }) => {
              const active = path.startsWith(to)
              return (
                <Link
                  key={to}
                  to={to}
                  aria-current={active ? 'page' : undefined}
                  className={cx('flex min-h-11 items-center font-semibold', active ? 'text-ink' : 'text-muted hover:text-ink')}
                >
                  {label}
                </Link>
              )
            })}
            <button
              type="button"
              disabled={leaving}
              onClick={() => void leave()}
              className="ml-auto min-h-11 font-semibold text-muted hover:text-ink md:ml-0"
            >
              {t('nav.sign_out')}
            </button>
          </nav>
        )}
        <Preferences />
      </header>
      <main id="main" tabIndex={-1} className="flex-1 pt-8 pb-20 sm:pt-12">
        {children}
      </main>
    </div>
  )
}

/** A calm full-page message with the aperture shut. */
export function QuietPage({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="grid justify-items-start gap-8 py-6 md:grid-cols-[auto_1fr] md:items-center md:gap-14 md:py-16">
      <Mark size={200} closed />
      <div className="max-w-xl">
        <h1 className="text-[clamp(2.5rem,6vw,4rem)] leading-[1.02]">{title}</h1>
        <div className="mt-4 text-lg text-muted">{children}</div>
        {actions && <div className="mt-7 flex flex-wrap items-center gap-4">{actions}</div>}
      </div>
    </div>
  )
}
