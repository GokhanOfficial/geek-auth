import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { QuietPage, Shell } from './components/Shell'
import { Button, Loading, Notice } from './components/ui'
import { codeKey, useI18n } from './i18n'
import { api, type Config } from './lib/api'
import { navigate, useRoute } from './lib/router'
import { ConfigContext, loginPath, refreshMe, useMe } from './lib/session'
import type { AdminTab } from './pages/admin/AdminPage'
import { ConsentPage } from './pages/ConsentPage'
import { LoginPage } from './pages/login/LoginPage'
import { LogoutPage } from './pages/LogoutPage'
import { ErrorPage, NoAccessPage, NotFoundPage } from './pages/MessagePages'
import { RecoveryPage } from './pages/RecoveryPage'
import { SettingsPage, type SettingsTab } from './pages/settings/SettingsPage'

const AdminPage = lazy(() => import('./pages/admin/AdminPage'))

const SETTINGS: Record<string, SettingsTab> = {
  '/settings': 'profile',
  '/settings/security': 'security',
  '/settings/sessions': 'sessions',
}

const ADMIN: Record<string, AdminTab> = {
  '/admin': 'users',
  '/admin/users': 'users',
  '/admin/clients': 'clients',
}

export function App() {
  const { t } = useI18n()
  const [config, setConfig] = useState<Config | null>(null)
  const [failed, setFailed] = useState(false)

  const load = useCallback(() => {
    api.config().then(
      (value) => {
        setFailed(false)
        setConfig(value)
      },
      () => setFailed(true),
    )
  }, [])
  useEffect(load, [load])

  if (failed) {
    return (
      <main className="mx-auto max-w-[70rem] px-4 sm:px-8">
        <QuietPage title={t('boot.title')} actions={<Button onClick={load}>{t('common.retry')}</Button>}>
          <p>{t('boot.body')}</p>
        </QuietPage>
      </main>
    )
  }
  if (!config) return <Loading />
  return (
    <ConfigContext value={config}>
      <Routes />
    </ConfigContext>
  )
}

function Routes() {
  const { path } = useRoute()

  // A new page starts at the top, and so does a screen reader.
  const area = path.split('/')[1]
  const previous = useRef(area)
  useEffect(() => {
    if (previous.current === area) return
    previous.current = area
    window.scrollTo(0, 0)
    document.getElementById('main')?.focus({ preventScroll: true })
  }, [area])

  const settings = SETTINGS[path]
  if (settings) return <SettingsPage tab={settings} />
  const admin = ADMIN[path]
  if (admin) return <AdminGate tab={admin} />
  switch (path) {
    case '/':
      return <Home />
    case '/login':
      return <LoginPage key="login" />
    case '/recovery':
      return <RecoveryPage />
    case '/consent':
      return <ConsentPage />
    case '/logout':
      return <LogoutPage />
    case '/error':
      return <ErrorPage />
    default:
      return <NotFoundPage />
  }
}

function Home() {
  const { status } = useMe()
  useEffect(() => {
    if (status === 'anonymous') navigate('/login', { replace: true })
    else if (status !== 'unknown' && status !== 'loading') navigate('/settings', { replace: true })
  }, [status])
  return <Loading />
}

/** Convenience only: the backend authorises every admin request itself. */
function AdminGate({ tab }: { tab: AdminTab }) {
  const { t } = useI18n()
  const { path } = useRoute()
  const state = useMe()
  const need = state.status === 'anonymous' ? 'login' : state.status === 'aal2_required' ? 'aal2' : null
  useEffect(() => {
    if (need) navigate(loginPath(need, path), { replace: true })
  }, [need, path])

  return (
    <Shell>
      {state.status === 'ready' ? (
        state.me.is_admin ? (
          <Suspense fallback={<Loading />}>
            <AdminPage tab={tab} adminRole={state.me.role} />
          </Suspense>
        ) : (
          <NoAccessPage />
        )
      ) : state.status === 'error' ? (
        <div className="max-w-lg space-y-5">
          <Notice tone="error">{t(codeKey(state.code))}</Notice>
          <Button onClick={() => void refreshMe()}>{t('common.retry')}</Button>
        </div>
      ) : (
        <Loading />
      )}
    </Shell>
  )
}
