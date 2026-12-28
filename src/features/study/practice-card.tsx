'use client'

import { type TouchEvent, useEffect, useRef, useState } from 'react'
import { BookmarkIcon, CheckIcon, CrossIcon } from '@/components/icons'
import { Badge, Button, CollapsePanel, OptionCard, type OptionCardState, ProgressBar } from '@/components/ui'
import { messages } from '@/config/messages'
import { siteConfig } from '@/config/site'
import { answerLetters, letter, type Question } from './api'
import { AttemptCountBadge, ExplanationPanel } from './explanation-panel'
import { canJumpInPracticeMode } from './practice-recite'
import { useQuestionShortcuts } from './use-question-shortcuts'
import { useQuestionAttemptCounts, useQuestionFavorite, useStudySessionContext } from './study-shell'

export type PracticeAnswer = { ids: string[]; correct: boolean; eventId: string | null }

export function PracticeCard({
  question,
  answer,
  record,
  resetRecord,
  mode,
  reciteMode = false,
  onlyUndone = false,
  index,
  total,
  fallback,
  previous,
  next,
  attempted,
  attemptCount: serverAttemptCount,
  correctCount: serverCorrectCount,
  favorite,
  wrongMode,
  onRemoved,
  onOpenSheet,
  direction = 'jump',
}: {
  question: Question
  answer: PracticeAnswer | undefined
  record: (answer: PracticeAnswer) => void
  resetRecord: () => void
  mode: typeof siteConfig.practiceModes[number]['id']
  reciteMode?: boolean
  onlyUndone?: boolean
  index: number
  total: number
  fallback: string
  previous: (() => void) | null
  next: (() => void) | null
  attempted: boolean
  attemptCount?: number
  correctCount?: number
  favorite: boolean | undefined
  wrongMode: boolean
  onRemoved: () => void
  onOpenSheet: () => void
  direction?: 'forward' | 'backward' | 'jump'
}) {
  const { attempts, removeWrong } = useStudySessionContext()
  const favoriteControl = useQuestionFavorite(question.id, favorite)
  const { attemptCount, correctCount } = useQuestionAttemptCounts(question.id, {
    attemptCount: serverAttemptCount,
    correctCount: serverCorrectCount,
  })
  const [selection, setSelection] = useState<string[]>([])
  const article = useRef<HTMLElement>(null)
  const swipe = useRef<{ id: number; x: number; y: number } | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [message, setMessage] = useState('')
  const [removing, setRemoving] = useState(false)
  const submittedAnswer = useRef(answer)
  const selected = answer?.ids ?? selection
  const immediate = question.type === 'single'
  const canExplain = Boolean(answer?.eventId || (!wrongMode && attempted))
  const showProgress = canJumpInPracticeMode(mode)
  const pct = total > 0 ? Math.max(siteConfig.examRing.minProgressPct, Math.min(100, ((index + 1) / total) * 100)) : 0

  function saveAnswer(ids: string[], correct: boolean) {
    if (submittedAnswer.current?.eventId) return true
    const eventId = attempts.enqueue(question.id, ids, question.contentRevision, correct)
    const result = { ids, correct, eventId }
    submittedAnswer.current = result
    record(result)
    setMessage(eventId ? '' : messages.practice.saveLocalError)
    return Boolean(eventId)
  }

  function submit(ids = selection) {
    if (reciteMode || submittedAnswer.current) return
    if (!ids.length) { setMessage(messages.practice.pickAnswerPrompt); return }
    if (!question.answerIds?.length) { setMessage(messages.practice.answerUnavailable); return }
    const correct = ids.length === question.answerIds.length && ids.every((id) => question.answerIds?.includes(id))
    if (saveAnswer(ids, correct)) setExpanded(!correct)
  }

  function redoCurrent() {
    submittedAnswer.current = undefined
    setSelection([])
    setMessage('')
    setExpanded(false)
    resetRecord()
  }

  async function clearWrong() {
    setRemoving(true)
    try {
      await removeWrong(question.id)
      onRemoved()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : messages.practice.removeWrongError)
    } finally {
      setRemoving(false)
    }
  }

  function selectOption(id: string) {
    if (reciteMode || submittedAnswer.current) return
    if (immediate) { submit([id]); return }
    setMessage('')
    setSelection((before) => before.includes(id) ? before.filter((value) => value !== id) : [...before, id])
  }

  function startSwipe(event: TouchEvent<HTMLElement>) {
    swipe.current = null
    const point = event.touches[0]
    if (event.touches.length !== 1 || point.clientX < 32 || point.clientX > window.innerWidth - 32) return
    const target = event.target
    if (target instanceof Element && target.closest('a,button,input,textarea,select')
      && !target.closest('[role="group"]')) return
    swipe.current = { id: point.identifier, x: point.clientX, y: point.clientY }
  }

  useEffect(() => {
    const card = article.current
    if (!card) return
    function trackSwipe(event: globalThis.TouchEvent) {
      const start = swipe.current
      if (!start) return
      if (event.touches.length !== 1) { swipe.current = null; return }
      const dx = Math.abs(event.touches[0].clientX - start.x)
      const dy = Math.abs(event.touches[0].clientY - start.y)
      if (dy > 8 && dy >= dx) swipe.current = null
      // Keep an interior horizontal drag out of the browser's pan gesture, which can consume the next tap.
      else if (dx > 8 && dx >= 1.5 * dy && event.cancelable) event.preventDefault()
    }
    card.addEventListener('touchmove', trackSwipe, { passive: false })
    return () => card.removeEventListener('touchmove', trackSwipe)
  }, [])

  function endSwipe(event: TouchEvent<HTMLElement>) {
    const start = swipe.current
    swipe.current = null
    const point = event.changedTouches[0]
    if (!start || event.touches.length || point.identifier !== start.id) return
    const dx = point.clientX - start.x
    if (Math.abs(dx) < 60 || Math.abs(dx) < 1.5 * Math.abs(point.clientY - start.y)) return
    // Suppress the compatibility click if the drag began on an answer option.
    event.preventDefault()
    if (dx < 0) next?.()
    else previous?.()
  }

  useQuestionShortcuts(article, (key) => {
    if (reciteMode) {
      if (key === 'ArrowLeft' && previous) previous()
      else if ((key === 'ArrowRight' || key === 'Enter') && next) next()
      else return false
      return true
    }
    const option = /^[1-6]$/.test(key) ? question.options[Number(key) - 1] : undefined
    if (option && !submittedAnswer.current) selectOption(option.id)
    else if (key === 'ArrowLeft' && previous) previous()
    else if (key === 'ArrowRight' && next) next()
    else if (key === 'Enter' && !submittedAnswer.current && selection.length) submit()
    else if (key === 'Enter' && submittedAnswer.current && next) next()
    else return false
    return true
  })

  const explanation = question.answerIds && question.explanation ? {
    answerIds: question.answerIds, explanation: question.explanation, options: question.options, sources: question.sources ?? [],
  } : null

  const enterAnim = direction === 'forward' ? 'animate-slide-next' : direction === 'backward' ? 'animate-slide-prev' : 'animate-question-enter'

  const confirm = !reciteMode && !answer && (
    <Button variant="cta" size="lg" className="flex-1 px-2 text-sm lg:px-5 lg:text-action" onClick={() => submit()}>
      {messages.common.submitConfirm}
    </Button>
  )
  const nextButton = (
    <Button variant={reciteMode || answer ? 'cta' : 'surface'} size="lg" className="flex-1 px-2 text-sm lg:px-5 lg:text-action" disabled={!next} onClick={next ?? undefined}>
      {messages.common.nextQuestion}
    </Button>
  )
  return (
    <>
      <article ref={article} aria-label={messages.practice.articleAria} className={enterAnim}
        onTouchStart={startSwipe} onTouchEnd={endSwipe} onTouchCancel={() => { swipe.current = null }}>
        {/* Question metadata & favorite */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-wrap">
            <Badge>{question.type === 'single' ? messages.common.singleChoice : messages.common.multipleChoice}</Badge>
            {reciteMode && <Badge tone="selected" size="status">{messages.practice.reciteBadge}</Badge>}
            <span className="tabular-nums text-meta font-medium text-ink-secondary">
              {showProgress && total > 0 ? `${index + 1} / ${total}` : fallback}
            </span>
            {showProgress && total > 0 && <ProgressBar percent={pct} />}
            {attemptCount > 0 ? (
              <AttemptCountBadge attemptCount={attemptCount} correctCount={correctCount} className="animate-badge-pop" />
            ) : (answer || attempted) && (
              <Badge tone="correct" size="status" className="animate-badge-pop">{messages.common.answeredShort}</Badge>
            )}
          </div>

          <button
            type="button"
            className={`tactile w-9 h-9 rounded-micro flex items-center justify-center shrink-0 ${favoriteControl.favorite ? 'bg-missed-fill text-missed-ink animate-bookmark-pop' : 'bg-surface text-ink-secondary hover:bg-surface-hover'}`}
            aria-pressed={favoriteControl.favorite}
            aria-busy={favoriteControl.pending || undefined}
            aria-label={favoriteControl.favorite ? messages.common.unfavoriteQuestion : messages.common.favoriteQuestion}
            onClick={favoriteControl.toggle}
          >
            <BookmarkIcon filled={favoriteControl.favorite} />
          </button>
        </div>

        {/* Stem */}
        <h1 className="mt-4 mb-6 text-stem lg:text-stem-lg font-semibold text-ink-primary">
          {question.stem}
        </h1>

        {/* Options stack: read-only answer view in 背题模式, interactive 6-state matrix otherwise */}
        {reciteMode ? (
          <div className="flex flex-col gap-3" role="list" aria-label={messages.practice.optionsReadonlyAria}>
            {question.options.map((option, optIndex) => {
              const isCorrect = Boolean(question.answerIds?.includes(option.id))
              return (
                <div
                  key={option.id}
                  role="listitem"
                  className={[
                    'option-row-static',
                    `animate-option-in stagger-${Math.min(optIndex, 6)}`,
                    isCorrect ? 'bg-correct-fill' : 'bg-surface',
                  ].join(' ')}
                >
                  <span className="flex items-center gap-3.5 min-w-0">
                    <span className={[
                      'option-badge-static',
                      isCorrect ? 'bg-correct-badge text-white' : 'bg-surface-badge text-ink-secondary',
                    ].join(' ')}>
                      {letter(optIndex)}
                    </span>
                    <span className={[
                      'text-option font-medium break-words',
                      isCorrect ? 'text-correct-ink' : 'text-ink-body',
                    ].join(' ')}>
                      {option.text}
                    </span>
                  </span>
                  {isCorrect && (
                    <span className="text-correct-ink flex shrink-0" aria-label={messages.common.correctShort}>
                      <CheckIcon />
                    </span>
                  )}
                </div>
              )
            })}
          </div>
        ) : (
          <div className="flex flex-col gap-3" role="group" aria-label={messages.practice.optionsAria}>
            {question.options.map((option, optIndex) => {
              const chosen = selected.includes(option.id)
              const isCorrect = Boolean(question.answerIds?.includes(option.id))

              let state: OptionCardState = 'idle'
              let indicator: React.ReactNode = null

              if (!answer) {
                if (chosen) state = 'selected'
              } else if (chosen && isCorrect) {
                state = 'correct'
                indicator = (
                  <span className="text-correct-ink flex shrink-0" aria-label={messages.common.correctShort}>
                    <CheckIcon animated />
                  </span>
                )
              } else if (chosen && !isCorrect) {
                state = 'wrong'
                indicator = (
                  <span className="text-wrong-badge flex shrink-0" aria-label={messages.common.wrongShort}>
                    <CrossIcon />
                  </span>
                )
              } else if (!chosen && isCorrect) {
                state = 'missed'
                indicator = (
                  <span className="missed-tag animate-badge-pop">
                    {question.type === 'multiple' ? messages.common.missed : messages.common.correctAnswer}
                  </span>
                )
              } else {
                state = 'muted'
              }

              return (
                <OptionCard
                  key={option.id}
                  letter={letter(optIndex)}
                  text={option.text}
                  state={state}
                  staggerIndex={optIndex}
                  indicator={indicator}
                  pressed={chosen}
                  disabled={Boolean(answer)}
                  onClick={() => selectOption(option.id)}
                />
              )
            })}
          </div>
        )}

        {/* Wrong & favorite error messages */}
        {favoriteControl.error && <p className="mt-3 text-meta text-wrong-ink" role="alert">{favoriteControl.error}</p>}
        {!reciteMode && message && <p className="mt-3 text-meta text-wrong-ink" role="alert">{message}</p>}

        {wrongMode && (
          <Button variant="surface" size="sm" className="mt-3" disabled={removing} onClick={() => void clearWrong()}>
            {messages.common.removeFromWrong}
          </Button>
        )}

        {/* Direct answer & explanation in 背题模式, or feedback section in interactive mode */}
        {reciteMode ? (
          <section className="mt-6 flex flex-col gap-4" aria-label={messages.practice.explanationHeading}>
            {question.answerIds && question.answerIds.length > 0 && (
              <div className="flex items-baseline gap-2 flex-wrap">
                <span className="text-meta text-ink-secondary">{messages.common.correctAnswer}</span>
                <span className="tabular-nums text-action font-semibold text-correct-ink">
                  {answerLetters(question.options, question.answerIds)}
                </span>
              </div>
            )}
            {explanation && (
              <div>
                <h2 className="font-serif m-0 mb-2 text-base font-bold text-ink-primary">{messages.practice.explanationHeading}</h2>
                <ExplanationPanel content={explanation} hideHeading />
              </div>
            )}
            {onlyUndone && (
              <p className="m-0 text-xs text-ink-muted">{messages.practice.reciteUndoneHint}</p>
            )}
          </section>
        ) : (answer || (canExplain && explanation)) && (
          <section className="mt-7 animate-feedback-bloom" role="status">
            {answer && (
              <>
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <span className={`${answer.correct ? 'status-pill-correct' : 'status-pill-wrong'} animate-badge-pop`}>
                    {answer.correct ? messages.practice.answeredCorrectly : messages.practice.answeredWrong}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button variant="surface" size="sm" className="h-auto py-1.5" onClick={redoCurrent}>
                      {messages.practice.redoQuestion}
                    </Button>
                  </div>
                </div>

                <div className="mt-3.5 flex items-baseline gap-6 flex-wrap">
                  <div className="flex items-baseline gap-2">
                    <span className="text-meta text-ink-secondary">{messages.common.correctAnswer}</span>
                    <span className="tabular-nums text-action font-semibold text-correct-ink">
                      {answerLetters(question.options, question.answerIds ?? [])}
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-meta text-ink-secondary">{messages.common.yourChoice}</span>
                    <span className={`tabular-nums text-action font-semibold ${answer.correct ? 'text-correct-ink' : 'text-wrong-ink'}`}>
                      {answerLetters(question.options, answer.ids) || messages.common.unselected}
                    </span>
                  </div>
                </div>

                {!answer.eventId && (
                  <Button variant="surface" size="sm" className="mt-3 text-xs" onClick={() => saveAnswer(answer.ids, answer.correct)}>
                    {messages.practice.retrySaveQuestion}
                  </Button>
                )}
              </>
            )}

            {canExplain && explanation && (
              <div className="mt-6">
                <div className="flex items-center justify-between">
                  <h2 className="font-serif m-0 text-base font-bold text-ink-primary">{messages.practice.explanationHeading}</h2>
                  <button
                    type="button"
                    className="tactile px-2.5 py-1 rounded-tag text-meta font-medium bg-surface text-ink-secondary hover:bg-surface-hover"
                    aria-expanded={expanded}
                    onClick={() => setExpanded((prev) => !prev)}
                  >
                    {expanded ? messages.common.collapseExplanation : messages.common.expandExplanation}
                  </button>
                </div>
                <CollapsePanel open={expanded}>
                  <div className="pt-2.5">
                    {!answer && <p className="m-0 mb-2 text-control text-ink-secondary">{messages.common.correctAnswer}：<strong className="text-correct-ink tabular-nums">{answerLetters(explanation.options, explanation.answerIds)}</strong></p>}
                    <ExplanationPanel content={explanation} hideHeading />
                  </div>
                </CollapsePanel>
              </div>
            )}
          </section>
        )}

        {/* Desktop action bar */}
        <div className="hidden lg:flex items-center gap-2.5 mt-7">
          <Button variant="surface" size="lg" className="px-4.5 text-sm" disabled={!previous} onClick={previous ?? undefined}>
            {messages.common.previousQuestion}
          </Button>
          {confirm}
          {nextButton}
          <span className="text-xs text-ink-muted ml-1.5">{reciteMode ? siteConfig.reciteShortcutsHint : siteConfig.shortcutsHint}</span>
        </div>
      </article>

      {/* Mobile question actions */}
      <footer className="glass-footer lg:hidden !gap-1.5">
        {confirm}
        <Button variant="surface" size="lg" className="px-2 text-sm shrink-0" disabled={!previous} onClick={previous ?? undefined}>
          {messages.common.previousQuestion}
        </Button>
        {nextButton}
        <Button variant="surface" size="lg" className="px-2 text-sm shrink-0" aria-haspopup="dialog" onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true })
          onOpenSheet()
        }}>
          {messages.practice.answerSheet}
        </Button>
      </footer>
    </>
  )
}
