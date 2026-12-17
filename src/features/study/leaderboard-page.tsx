'use client'

import { type MouseEventHandler, useEffect, useRef, useState } from 'react'
import { withTimeoutSignal } from '@/browser-compat'
import { TrophyIcon } from '@/components/icons'
import { ActionLink, Button } from '@/components/ui'
import { messages } from '@/config/messages'
import { siteConfig } from '@/config/site'
import { Avatar } from '@/features/chat/chat-page'
import type { LeaderboardResponse } from '@/server/leaderboard'
import { requestJson, StudyRequestError } from './api'

const clockFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

function formatUpdatedTime(iso: string) {
  const parsed = new Date(iso)
  return Number.isFinite(parsed.getTime()) ? clockFormat.format(parsed) : ''
}

function RankBadge({ rank }: { rank: number }) {
  if (rank === 1) {
    return (
      <span className="w-7 h-7 rounded-full inline-flex items-center justify-center text-xs font-bold tabular-nums bg-[#F5C542]/22 text-[#8F6300] dark:text-[#F8D66D] shrink-0">
        1
      </span>
    )
  }
  if (rank === 2) {
    return (
      <span className="w-7 h-7 rounded-full inline-flex items-center justify-center text-xs font-bold tabular-nums bg-[#94A3B8]/22 text-[#475569] dark:text-[#CBD5E1] shrink-0">
        2
      </span>
    )
  }
  if (rank === 3) {
    return (
      <span className="w-7 h-7 rounded-full inline-flex items-center justify-center text-xs font-bold tabular-nums bg-[#D97736]/18 text-[#9A4A18] dark:text-[#F4A26E] shrink-0">
        3
      </span>
    )
  }
  return (
    <span className="w-7 text-center text-xs font-semibold tabular-nums text-ink-muted shrink-0">
      {rank}
    </span>
  )
}

export default function LeaderboardPage({ userId, pathname, active, onBack }: {
  userId: string
  pathname: string
  active: boolean
  onBack: MouseEventHandler<HTMLAnchorElement>
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [data, setData] = useState<LeaderboardResponse | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    if (!active) return
    heading.current?.focus({ preventScroll: true })
  }, [active])

  useEffect(() => {
    if (!active) return
    const stop = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let fetching = false
    let nextRefreshAt = 0

    async function load(silent: boolean) {
      if (fetching || stop.signal.aborted || !navigator.onLine) return
      fetching = true
      if (!silent) {
        setLoading(true)
        setError('')
      }
      const { signal, cleanup } = withTimeoutSignal(12_000, stop.signal)
      try {
        const result = await requestJson<LeaderboardResponse>(siteConfig.api.leaderboard, {
          headers: { [siteConfig.api.accountHeader]: userId },
          signal,
        })
        if (stop.signal.aborted) return
        setData(result)
        setError('')
        const parsedNext = Date.parse(result.nextRefreshAt)
        const interval = result.refreshIntervalMs || siteConfig.timings.leaderboardRefreshMs
        nextRefreshAt = Number.isFinite(parsedNext) ? parsedNext : Date.now() + interval
        if (!document.hidden && navigator.onLine) {
          clearTimeout(timer)
          const delay = Math.max(15_000, Math.min(interval, nextRefreshAt - Date.now() + 1_000))
          timer = setTimeout(() => { void load(true) }, delay)
        }
      } catch (failure) {
        if (stop.signal.aborted) return
        setError(failure instanceof StudyRequestError ? failure.message : messages.leaderboard.loadError)
      } finally {
        cleanup()
        fetching = false
        if (!stop.signal.aborted) setLoading(false)
      }
    }

    function onWake() {
      if (document.hidden || !navigator.onLine) return
      if (Date.now() >= nextRefreshAt) {
        void load(Boolean(data))
      } else {
        clearTimeout(timer)
        timer = setTimeout(() => { void load(true) }, Math.max(15_000, nextRefreshAt - Date.now() + 1_000))
      }
    }

    void load(false)
    document.addEventListener('visibilitychange', onWake)
    window.addEventListener('online', onWake)
    return () => {
      stop.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onWake)
      window.removeEventListener('online', onWake)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, retryCount, userId])

  const me = data?.me
  const minAttempts = data?.minAttempts ?? 50
  const remaining = me ? Math.max(0, minAttempts - me.attempts) : 0
  const progressPct = me ? Math.min(100, Math.round((me.attempts / minAttempts) * 100)) : 0
  const updatedLabel = data ? formatUpdatedTime(data.updatedAt) : ''

  return (
    <section
      className="max-w-feedback w-full mx-auto py-2 flex flex-1 min-h-0 flex-col overflow-y-auto overscroll-contain px-1 animate-view-enter"
      aria-labelledby="leaderboard-title"
    >
      <ActionLink variant="surface" size="sm" className="mb-5 self-start" href={pathname} onClick={onBack}>
        {messages.common.backToPractice}
      </ActionLink>

      <div className="flex items-center justify-between gap-3 flex-wrap mb-2">
        <div className="flex items-center gap-2.5">
          <span className="w-9 h-9 rounded-compact bg-surface inline-flex items-center justify-center text-ink-primary shrink-0">
            <TrophyIcon />
          </span>
          <h1 id="leaderboard-title" ref={heading} tabIndex={-1} className="font-serif m-0 text-page-title font-bold outline-none">
            {messages.leaderboard.title}
          </h1>
        </div>
        {updatedLabel && (
          <span className="badge-tag tabular-nums">{messages.leaderboard.updatedAt(updatedLabel)}</span>
        )}
      </div>

      <p className="m-0 mb-5 text-xs text-ink-secondary leading-relaxed">
        {messages.leaderboard.subtitle(minAttempts)}
      </p>

      {error && (
        <div className="mb-4 px-4 py-3 rounded-option bg-wrong-fill text-wrong-ink text-xs flex items-center justify-between gap-3" role="alert">
          <span>{error}</span>
          <Button variant="surface" size="xs" className="bg-canvas text-ink-primary" onClick={() => setRetryCount((value) => value + 1)}>
            {messages.common.retry}
          </Button>
        </div>
      )}

      {me && (
        <div
          role="region"
          aria-label={messages.leaderboard.myRankCardAria}
          className="mb-5 p-4 rounded-option bg-selected-fill text-selected-ink flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3 min-w-0">
            <Avatar profile={me} size={42} />
            <div className="min-w-0 flex flex-col gap-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <strong className="text-sm font-semibold truncate">{me.nickname}</strong>
                <span className="px-1.5 py-0.5 rounded-tag bg-selected-badge text-white text-nano font-semibold shrink-0">
                  {messages.leaderboard.meBadge}
                </span>
              </div>
              {me.rank !== null ? (
                <span className="text-xs font-medium opacity-90">{messages.leaderboard.rankLabel(me.rank)}</span>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="text-xs opacity-90">{messages.leaderboard.notRankedYet(remaining)}</span>
                  <span className="w-16 h-1.25 rounded-full overflow-hidden bg-canvas/50 shrink-0" aria-hidden="true">
                    <span className="block h-full rounded-full bg-selected-badge" style={{ width: `${progressPct}%` }} />
                  </span>
                </div>
              )}
            </div>
          </div>
          <div className="text-right shrink-0">
            <div className="text-lg font-bold tabular-nums leading-none">{me.attempts}</div>
            <div className="mt-1 text-micro opacity-80">{messages.leaderboard.attemptsUnit}</div>
          </div>
        </div>
      )}

      {loading && !data ? (
        <p className="py-12 text-center text-sm text-ink-muted" role="status">{messages.common.loading}</p>
      ) : data && data.entries.length > 0 ? (
        <ol className="m-0 p-0 list-none flex flex-col gap-2 pb-4" aria-label={messages.leaderboard.listAria}>
          {data.entries.map((entry) => (
            <li
              key={entry.authorKey}
              data-mine={entry.mine || undefined}
              className={`px-3.5 py-3 rounded-option flex items-center justify-between gap-3 transition-colors duration-tactile ${
                entry.mine
                  ? 'bg-selected-fill text-selected-ink shadow-nav-pill ring-1 ring-selected-badge/40'
                  : 'bg-surface text-ink-primary'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <RankBadge rank={entry.rank} />
                <Avatar profile={entry} size={38} />
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`truncate text-sm ${entry.mine ? 'font-semibold' : 'font-medium'}`}
                    title={entry.nickname}
                  >
                    {entry.nickname}
                  </span>
                  {entry.mine && (
                    <span className="px-1.5 py-0.5 rounded-tag bg-selected-badge text-white text-nano font-semibold shrink-0">
                      {messages.leaderboard.meBadge}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-baseline gap-1 shrink-0 tabular-nums">
                <span className={`text-sm ${entry.mine ? 'font-bold' : 'font-semibold'}`}>{entry.attempts}</span>
                <span className={`text-micro ${entry.mine ? 'opacity-80' : 'text-ink-muted'}`}>{messages.leaderboard.attemptsUnit}</span>
              </div>
            </li>
          ))}
        </ol>
      ) : !error && (
        <p className="py-12 text-center text-sm text-ink-muted">{messages.leaderboard.empty}</p>
      )}
    </section>
  )
}
