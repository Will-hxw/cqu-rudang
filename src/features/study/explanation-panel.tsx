import { ActionLink, Badge, Button, type BadgeTone } from '@/components/ui'
import { messages } from '@/config/messages'
import { siteConfig } from '@/config/site'
import { type Explanation } from './api'
import { cleanExplanationText, pickValuableDistractors } from './explanation-distractors'

export function AttemptCountBadge({
  attemptCount,
  correctCount,
  className = '',
}: {
  attemptCount: number
  correctCount: number
  className?: string
}) {
  if (attemptCount <= 0) return null
  const safeCorrect = Math.max(0, Math.min(correctCount, attemptCount))
  const tone: BadgeTone = safeCorrect === attemptCount ? 'correct' : safeCorrect === 0 ? 'wrong' : 'missed'
  const title = messages.common.attemptStatsTitle(safeCorrect, attemptCount)
  return (
    <Badge
      tone={tone}
      size="status"
      className={`tabular-nums ${className}`.trim()}
      title={title}
      ariaLabel={title}
    >
      {messages.common.attemptStats(safeCorrect, attemptCount)}
    </Badge>
  )
}

export function ExplanationPanel({
  content,
  explanation,
  title = messages.explanation.defaultTitle,
  empty = messages.explanation.defaultEmpty,
  hideHeading = false,
  className = '',
}: {
  content?: Partial<Explanation> | null
  explanation?: string | null
  title?: string
  empty?: string
  hideHeading?: boolean
  className?: string
}) {
  const text = cleanExplanationText(content?.explanation ?? explanation)
  const distractors = pickValuableDistractors(content?.options, content?.answerIds, text)
  const sources = content?.sources ?? []
  return (
    <section className={className} aria-label={title}>
      {!hideHeading && <div className="text-xs font-medium text-ink-muted mb-1.5">{title}</div>}
      <p className="m-0 text-body text-ink-secondary leading-relaxed whitespace-pre-wrap">{text || empty}</p>
      {distractors.length > 0 && (
        <div className="mt-2.5 flex flex-col gap-1 text-xs leading-relaxed text-ink-secondary">
          <div className="font-medium text-ink-muted">易混辨析</div>
          {distractors.map((item) => (
            <p key={item.id} className="m-0">
              <strong className="font-semibold text-ink-primary">{item.text}</strong>
              <span className="text-ink-muted">：</span>
              {item.rationale}
            </p>
          ))}
        </div>
      )}
      {sources.length > 0 && (
        <ul className="m-0 mt-2.5 pl-4 text-xs text-ink-muted flex flex-col gap-1">
          {sources.map((source) => (
            <li key={`${source.url}:${source.location}`}>
              {/^https?:\/\//i.test(source.url) ? (
                <a className="text-ink-secondary visited:text-ink-secondary underline" href={source.url} target="_blank" rel="noreferrer">
                  {source.title}
                </a>
              ) : source.title}
              {source.location ? ` · ${source.location}` : ''}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function LoadMessage({
  loading = false,
  error = '',
  empty = '',
  retry,
  action,
}: {
  loading?: boolean
  error?: string | null
  empty?: string
  retry?: () => void
  action?: React.ReactNode
}) {
  if (loading) {
    return <p className="py-10 text-center text-sm text-ink-muted" role="status">{messages.common.loading}</p>
  }
  if (error) {
    return (
      <div className="p-5 rounded-option bg-wrong-fill text-wrong-ink flex items-center justify-between gap-3 flex-wrap" role="alert">
        <span className="text-sm">{error}</span>
        <div className="flex items-center gap-2 shrink-0">
          {retry && (
            <Button variant="surface" size="xs" className="bg-canvas text-ink-primary" onClick={retry}>
              {messages.common.retry}
            </Button>
          )}
          <ActionLink variant="surface" size="xs" className="bg-canvas text-ink-primary" href={siteConfig.hashes.feedback}>
            {messages.shell.feedbackLink}
          </ActionLink>
        </div>
      </div>
    )
  }
  if (empty) {
    return (
      <div className="py-12 text-center flex flex-col items-center gap-3">
        <p className="m-0 text-sm text-ink-muted">{empty}</p>
        {action}
      </div>
    )
  }
  return null
}
