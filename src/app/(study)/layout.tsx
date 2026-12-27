import { BrandMark } from '@/components/brand-mark'
import { ActionLink } from '@/components/ui'
import { messages } from '@/config/messages'
import { siteConfig } from '@/config/site'
import { isSiteAuthor } from '@/features/auth/server'
import { loadStudyUser } from '@/features/auth/study-access'
import { SponsorCard } from '@/features/study/sponsor-card'
import { StudyShell } from '@/features/study/study-shell'
import { initialServerTimestampMs, initialStudyPreferencesFromStats, initialStudyStats, initialStudyTopics } from '@/server/study-bootstrap'

export default async function StudyLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const auth = await loadStudyUser()

  if (!auth.available) {
    return (
      <main className="min-h-dvh bg-canvas flex items-center justify-center px-5">
        <div className="p-6 rounded-option bg-surface text-center max-w-sm w-full flex flex-col items-center gap-4" role="alert">
          <p className="m-0 text-sm text-ink-primary font-medium">{messages.shell.authUnavailable}</p>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <ActionLink variant="cta" size="sm" href={siteConfig.routes.practice}>
              {messages.shell.refreshPage}
            </ActionLink>
            <ActionLink variant="surface" size="sm" className="bg-canvas" href={siteConfig.routes.login}>
              {messages.shell.goLogin}
            </ActionLink>
          </div>
          <p className="m-0 text-xs text-ink-secondary leading-relaxed">
            {messages.shell.authUnavailableFeedbackHint}
            <a className="text-ink-primary underline underline-offset-2" href={`mailto:${siteConfig.feedbackEmail}`}>
              {siteConfig.feedbackEmail}
            </a>
          </p>
        </div>
      </main>
    )
  }
  if (!auth.user) return children
  const initialServerNowMs = initialServerTimestampMs()

  return (
    <StudyShell
      userId={auth.user.id}
      author={isSiteAuthor(auth.user)}
      initialServerNowMs={initialServerNowMs}
      initialPreferences={initialStudyPreferencesFromStats(auth.user.id)}
      initialStats={initialStudyStats(auth.user.id)}
      initialTopics={initialStudyTopics()}
      brandSlot={<BrandMark />}
      sponsorSlot={<SponsorCard />}
      key={auth.user.id}
    >
      {children}
    </StudyShell>
  )
}
