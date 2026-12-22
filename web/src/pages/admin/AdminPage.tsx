import type { ReactNode } from 'react'
import { usePageTitle } from '../../components/Shell'
import { Notice, TabPanel, Tabs } from '../../components/ui'
import { hasKey, useI18n } from '../../i18n'
import { navigate } from '../../lib/router'
import { ClientsTab } from './ClientsTab'
import { UsersTab } from './UsersTab'

export type AdminTab = 'users' | 'clients'

/** Rendered only for administrators; the backend checks every call anyway. */
export default function AdminPage({ tab, adminRole }: { tab: AdminTab; adminRole: string }) {
  const { t } = useI18n()
  usePageTitle(t(`admin.${tab}`))
  return (
    <>
      <h1 className="mb-7 text-[clamp(2.5rem,7vw,4.25rem)] leading-[1.02] tracking-[-0.01em] sm:mb-9">{t('admin.title')}</h1>
      <Tabs<AdminTab>
        idBase="admin"
        label={t('admin.tabs')}
        items={[
          { id: 'users', label: t('admin.users') },
          { id: 'clients', label: t('admin.clients') },
        ]}
        current={tab}
        onChange={(id) => navigate(`/admin/${id}`)}
      />
      <TabPanel idBase="admin" id={tab} className="pt-7">
        {tab === 'users' ? <UsersTab adminRole={adminRole} /> : <ClientsTab />}
      </TabPanel>
    </>
  )
}

export type Feedback = { tone: 'success' | 'error' | 'info'; text: ReactNode } | null

export function FeedbackLine({ feedback }: { feedback: Feedback }) {
  return feedback && <Notice tone={feedback.tone}>{feedback.text}</Notice>
}

export function Warnings({ codes }: { codes: string[] }) {
  const { t } = useI18n()
  return codes.map((code) => {
    const key = `admin.warning_${code}`
    return <Notice key={code}>{hasKey(key) ? t(key) : t('admin.warning_other', { code })}</Notice>
  })
}
