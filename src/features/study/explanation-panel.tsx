import { ActionLink, Button } from '@/components/ui'
import { messages } from '@/config/messages'
import { siteConfig } from '@/config/site'
import { letter, type Explanation } from './api'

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
  const text = (content?.explanation ?? explanation)?.trim()
  const sources = content?.sources ?? []
  return (
    <section className={className} aria-label={title}>
      {!hideHeading && <div className="text-xs font-medium text-ink-muted mb-1.5">{title}</div>}
      <p className="m-0 text-body text-ink-secondary leading-relaxed whitespace-pre-wrap">{text || empty}</p>
      {content?.options && content.answerIds && (
        <ul className="list-none m-0 mt-3 p-0 flex flex-col gap-2.5" aria-label="选项解析">
          {content.options.map((option, index) => (
            <li key={option.id} className="text-sm leading-relaxed text-ink-body">
              <strong>{letter(index)}. {option.text}</strong>（{content.answerIds?.includes(option.id) ? messages.common.correctShort : messages.common.wrongShort}）
              {option.rationale && <p className="m-0 mt-0.5 text-ink-secondary">{option.rationale}</p>}
            </li>
          ))}
        </ul>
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
