'use client'

import { useEffect, useRef } from 'react'
import { ActionLink, Button } from '@/components/ui'
import { messages } from '@/config/messages'
import { siteConfig } from '@/config/site'
import {
  clearPracticeHistoryKeys,
  formatErrorDiagnostic,
  isChunkLoadError,
  shouldAutoReloadForError,
} from '@/features/study/error-recovery'

export default function StudyError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const retryCount = useRef(0)
  const diagnostic = formatErrorDiagnostic(error)

  useEffect(() => {
    console.error({ operation: 'study-error-boundary', diagnostic })
    if (shouldAutoReloadForError(error, window.sessionStorage)) {
      window.location.reload()
    }
  }, [diagnostic, error])

  function handleRetry() {
    retryCount.current += 1
    clearPracticeHistoryKeys(window.localStorage)
    if (isChunkLoadError(error) || retryCount.current >= 2) {
      window.location.reload()
      return
    }
    reset()
  }

  function handleHardRefresh() {
    clearPracticeHistoryKeys(window.localStorage)
    window.location.reload()
  }

  return (
    <div className="py-12 sm:py-20 px-4 flex items-center justify-center">
      <div className="p-6 rounded-option bg-surface text-center max-w-sm w-full flex flex-col items-center gap-4" role="alert">
        <h1 className="m-0 font-serif text-base font-bold text-ink-primary">{messages.shell.pageCrashTitle}</h1>
        <p className="m-0 text-xs text-ink-secondary leading-relaxed">{messages.shell.pageCrashSubtitle}</p>
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          <Button variant="cta" size="sm" onClick={handleRetry}>
            {messages.common.retry}
          </Button>
          <Button variant="surface" size="sm" className="bg-canvas" onClick={handleHardRefresh}>
            {messages.shell.refreshPage}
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
        <p className="m-0 text-micro text-ink-muted tabular-nums select-all">
          {messages.shell.diagnosticCode(diagnostic)}
        </p>
      </div>
    </div>
  )
}
