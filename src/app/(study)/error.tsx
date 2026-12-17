'use client'

import { ActionLink, Button } from '@/components/ui'
import { messages } from '@/config/messages'
import { siteConfig } from '@/config/site'

export default function StudyError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="min-h-dvh bg-canvas flex items-center justify-center px-5">
      <div className="p-6 rounded-option bg-surface text-center max-w-sm w-full flex flex-col items-center gap-4" role="alert">
        <h1 className="m-0 font-serif text-base font-bold text-ink-primary">{messages.shell.pageCrashTitle}</h1>
        <p className="m-0 text-xs text-ink-secondary leading-relaxed">{messages.shell.pageCrashSubtitle}</p>
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          <Button variant="cta" size="sm" onClick={reset}>
            {messages.common.retry}
          </Button>
          <ActionLink variant="surface" size="sm" className="bg-canvas" href={`${siteConfig.routes.practice}${siteConfig.hashes.feedback}`}>
            {messages.shell.feedbackLink}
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
