import { useEffect, type ReactNode } from 'react'
import { Shell, usePageTitle } from '../../components/Shell'
import { Button, Loading, Notice, TabPanel, Tabs } from '../../components/ui'
import { codeKey, useI18n } from '../../i18n'
import { browser } from '../../lib/nav'
import { navigate, useRoute } from '../../lib/router'
import { useMe } from '../../lib/session'
import { ProfileTab } from './ProfileTab'
import { SecurityTab } from './SecurityTab'
import { SessionsTab } from './SessionsTab'
import { useSettings } from './useSettings'

export type SettingsTab = 'profile' | 'security' | 'sessions'

const PATHS: Record<SettingsTab, string> = {
  profile: '/settings',
  security: '/settings/security',
  sessions: '/settings/sessions',
}

export function SettingsPage({ tab }: { tab: SettingsTab }) {
  const { t } = useI18n()
  const state = useSettings()
  const me = useMe()
  const { query } = useRoute()
  usePageTitle(t(`settings.tab_${tab}`))

  // Arriving from a link such as /settings?tab=security keeps working.
  const asked = query.get('tab')
  useEffect(() => {
    if (asked === 'security' || asked === 'sessions') navigate(PATHS[asked], { replace: true })
  }, [asked])

  const identity = me.status === 'ready' ? me.me.identity : null

  return (
    <Shell>
      {state.status === 'loading' && <Loading />}
      {state.status === 'error' && (
        <div className="max-w-lg space-y-5">
          <h1 className="text-5xl">{t('settings.title')}</h1>
          <Notice tone="error">{t(codeKey(state.code))}</Notice>
          <Button onClick={() => browser.reload()}>{t('common.retry')}</Button>
        </div>
      )}
      {state.status === 'ready' && (
        <>
          <div className="mb-7 sm:mb-9">
            <h1 className="text-[clamp(2.5rem,7vw,4.25rem)] leading-[1.02] tracking-[-0.01em]">
              {identity?.name ? <span className="name">{identity.name}</span> : t('settings.title')}
            </h1>
            {identity && <p className="mt-1 text-muted [overflow-wrap:anywhere]">{identity.email}</p>}
          </div>
          {state.settings.recovered && (
            <div className="mb-7 max-w-2xl">
              <Notice>
                <strong className="font-semibold">{t('settings.recovered_title')}.</strong> {t('settings.recovered')}
              </Notice>
            </div>
          )}
          <Tabs<SettingsTab>
            idBase="settings"
            label={t('settings.tabs')}
            items={[
              { id: 'profile', label: t('settings.tab_profile') },
              { id: 'security', label: t('settings.tab_security') },
              { id: 'sessions', label: t('settings.tab_sessions') },
            ]}
            current={tab}
            onChange={(id) => navigate(PATHS[id])}
          />
          {/* Hidden rather than unmounted: edits survive a look at another tab. */}
          <Hidden when={tab !== 'profile'}>
            <TabPanel idBase="settings" id="profile">
              <ProfileTab settings={state.settings} me={me} />
            </TabPanel>
          </Hidden>
          <Hidden when={tab !== 'security'}>
            <TabPanel idBase="settings" id="security">
              <SecurityTab settings={state.settings} />
            </TabPanel>
          </Hidden>
          {tab === 'sessions' && (
            <TabPanel idBase="settings" id="sessions">
              <SessionsTab />
            </TabPanel>
          )}
        </>
      )}
    </Shell>
  )
}

const Hidden = ({ when, children }: { when: boolean; children: ReactNode }) => <div hidden={when}>{children}</div>

/** One subject per row: what it is on the left, what to do on the right. */
export function Section({
  title,
  body,
  status,
  children,
}: {
  title: string
  body: string
  status?: boolean | undefined
  children: ReactNode
}) {
  const { t } = useI18n()
  return (
    <section aria-label={title} className="grid gap-x-12 gap-y-5 border-b border-line py-9 last:border-b-0 md:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]">
      <div>
        <h2 className="text-[1.75rem] leading-tight">{title}</h2>
        <p className="mt-1.5 text-sm text-muted">{body}</p>
        {status !== undefined && (
          <p className="mt-3 flex items-center gap-2 text-sm font-semibold">
            <span className={status ? 'size-2.5 rounded-full bg-good' : 'size-2.5 rounded-full border-2 border-line-strong'} />
            {t(status ? 'settings.on' : 'settings.off')}
          </p>
        )}
      </div>
      <div className="min-w-0 space-y-5">{children}</div>
    </section>
  )
}
