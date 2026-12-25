'use client'

import { type KeyboardEvent, type MouseEventHandler, useEffect, useRef, useState } from 'react'
import { withTimeoutSignal } from '@/browser-compat'
import {
  LeaderboardAccuracyIcon,
  LeaderboardAttemptsIcon,
  LeaderboardCorrectIcon,
  TrophyIcon,
} from '@/components/icons'
import { ActionLink, Button } from '@/components/ui'
import { messages } from '@/config/messages'
import { siteConfig } from '@/config/site'
import { Avatar } from '@/features/chat/chat-page'
import type { LeaderboardBoard, LeaderboardEntry, LeaderboardKind, LeaderboardMe, LeaderboardResponse } from '@/server/leaderboard'
import { requestJson, StudyRequestError } from './api'
import { formatAccuracyPercent, leaderboardAccuracyMinAttempts, leaderboardTopLimit } from './leaderboard-rank'

const clockFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const boardOrder: readonly LeaderboardKind[] = ['attempts', 'correct', 'accuracy']

const boardVisuals: Record<LeaderboardKind, {
  tabIconActive: string
  myCard: string
  myBadge: string
  myRow: string
  progressFill: string
}> = {
  attempts: {
    tabIconActive: 'text-selected-ink',
    myCard: 'bg-selected-fill text-selected-ink ring-1 ring-selected-ring',
    myBadge: 'bg-selected-badge text-white',
    myRow: 'bg-selected-fill text-selected-ink shadow-nav-pill ring-1 ring-selected-ring',
    progressFill: 'bg-selected-badge',
  },
  correct: {
    tabIconActive: 'text-correct-ink',
    myCard: 'bg-correct-fill text-correct-ink ring-1 ring-[#047857]/24 dark:ring-[#34D399]/28',
    myBadge: 'bg-correct-badge text-white',
    myRow: 'bg-correct-fill text-correct-ink shadow-nav-pill ring-1 ring-[#047857]/28 dark:ring-[#34D399]/30',
    progressFill: 'bg-correct-badge',
  },
  accuracy: {
    tabIconActive: 'text-missed-ink',
    myCard: 'bg-missed-fill text-missed-ink ring-1 ring-[#B45309]/24 dark:ring-[#FBBF24]/28',
    myBadge: 'bg-missed-badge text-white',
    myRow: 'bg-missed-fill text-missed-ink shadow-nav-pill ring-1 ring-[#B45309]/28 dark:ring-[#FBBF24]/30',
    progressFill: 'bg-missed-badge',
  },
}

function formatUpdatedTime(iso: string) {
  const parsed = new Date(iso)
  return Number.isFinite(parsed.getTime()) ? clockFormat.format(parsed) : ''
}

function formatInteger(value: number) {
  return value.toLocaleString('en-US')
}

function TabIcon({ kind, active }: { kind: LeaderboardKind; active: boolean }) {
  const cls = active ? `${boardVisuals[kind].tabIconActive} shrink-0 transition-colors duration-tactile` : 'opacity-65 shrink-0 transition-opacity duration-tactile'
  if (kind === 'attempts') return <LeaderboardAttemptsIcon className={cls} />
  if (kind === 'correct') return <LeaderboardCorrectIcon className={cls} />
  return <LeaderboardAccuracyIcon className={cls} />
}

function RankBadge({ rank }: { rank: number }) {
  if (rank === 1) {
    return (
      <span className="w-7.5 h-7.5 rounded-full inline-flex items-center justify-center text-xs font-bold tabular-nums bg-[#F5C542]/26 text-[#8A5D00] dark:text-[#FCD977] ring-1 ring-[#E2AF2C]/45 shrink-0">
        1
      </span>
    )
  }
  if (rank === 2) {
    return (
      <span className="w-7.5 h-7.5 rounded-full inline-flex items-center justify-center text-xs font-bold tabular-nums bg-[#94A3B8]/24 text-[#475569] dark:text-[#E2E8F0] ring-1 ring-[#94A3B8]/40 shrink-0">
        2
      </span>
    )
  }
  if (rank === 3) {
    return (
      <span className="w-7.5 h-7.5 rounded-full inline-flex items-center justify-center text-xs font-bold tabular-nums bg-[#D97736]/20 text-[#9A4A18] dark:text-[#F6AD7B] ring-1 ring-[#D97736]/38 shrink-0">
        3
      </span>
    )
  }
  return (
    <span className="w-7.5 text-center text-xs font-semibold tabular-nums text-ink-muted shrink-0">
      {rank}
    </span>
  )
}

function rowSurfaceClass(rank: number, mine: boolean, kind: LeaderboardKind) {
  if (mine) return boardVisuals[kind].myRow
  if (rank === 1) return 'bg-[#F5C542]/[0.08] dark:bg-[#F5C542]/[0.07] text-ink-primary ring-1 ring-[#E2AF2C]/22'
  if (rank === 2) return 'bg-surface text-ink-primary ring-1 ring-[#94A3B8]/22'
  if (rank === 3) return 'bg-[#D97736]/[0.06] dark:bg-[#D97736]/[0.06] text-ink-primary ring-1 ring-[#D97736]/18'
  return 'bg-surface text-ink-primary'
}

function EntryMetric({ entry, kind }: { entry: LeaderboardEntry; kind: LeaderboardKind }) {
  const topThree = entry.rank <= 3
  const primarySize = topThree ? 'text-[15px] font-bold' : entry.mine ? 'text-sm font-bold' : 'text-sm font-semibold'
  const secondaryTone = entry.mine ? 'opacity-78' : 'text-ink-muted'

  if (kind === 'attempts') {
    return (
      <div className="shrink-0 text-right tabular-nums">
        <div className="flex items-baseline justify-end gap-0.5 leading-tight">
          <span className={primarySize}>{formatInteger(entry.attempts)}</span>
          <span className={`text-micro ${secondaryTone}`}>{messages.leaderboard.attemptsUnit}</span>
        </div>
        <div className={`mt-0.5 text-micro leading-none ${secondaryTone}`}>
          正确 {formatInteger(entry.correct)} · {formatAccuracyPercent(entry.accuracy)}
        </div>
      </div>
    )
  }

  if (kind === 'correct') {
    return (
      <div className="shrink-0 text-right tabular-nums">
        <div className="flex items-baseline justify-end gap-0.5 leading-tight">
          <span className={primarySize}>{formatInteger(entry.correct)}</span>
          <span className={`text-micro ${secondaryTone}`}>{messages.leaderboard.correctUnit}</span>
        </div>
        <div className={`mt-0.5 text-micro leading-none ${secondaryTone}`}>
          {formatAccuracyPercent(entry.accuracy)} · 做题 {formatInteger(entry.attempts)}
        </div>
      </div>
    )
  }

  return (
    <div className="shrink-0 text-right tabular-nums">
      <div className={`${primarySize} leading-tight`}>
        {formatAccuracyPercent(entry.accuracy)}
      </div>
      <div className={`mt-0.5 text-micro leading-none ${secondaryTone}`}>
        {formatInteger(entry.correct)} / {formatInteger(entry.attempts)} {messages.leaderboard.attemptsUnit}
      </div>
    </div>
  )
}

function MyStandingCard({
  me,
  kind,
  minAttempts,
  onSelectKind,
}: {
  me: LeaderboardMe
  kind: LeaderboardKind
  minAttempts: number
  onSelectKind: (next: LeaderboardKind) => void
}) {
  const theme = boardVisuals[kind]
  const needMoreForAccuracy = kind === 'accuracy' && me.attempts < minAttempts
  const remainingForAccuracy = Math.max(0, minAttempts - me.attempts)
  const thresholdPct = Math.min(100, Math.round((me.attempts / Math.max(1, minAttempts)) * 100))

  const rankSubtext = me.rank !== null
    ? messages.leaderboard.rankLabel(me.rank)
    : kind === 'attempts'
      ? messages.leaderboard.tabs.attempts.noRankHint
      : kind === 'correct'
        ? messages.leaderboard.tabs.correct.noRankHint
        : messages.leaderboard.tabs.accuracy.noRankHint(remainingForAccuracy, minAttempts)

  const primaryValue = kind === 'attempts'
    ? formatInteger(me.attempts)
    : kind === 'correct'
      ? formatInteger(me.correct)
      : formatAccuracyPercent(me.accuracy)

  const primaryUnit = kind === 'attempts'
    ? messages.leaderboard.attemptsUnit
    : kind === 'correct'
      ? messages.leaderboard.correctUnit
      : needMoreForAccuracy && me.accuracy !== null
        ? messages.leaderboard.accuracyPreviewUnit
        : messages.leaderboard.accuracyUnit

  const summaryItems: readonly { id: LeaderboardKind; label: string; value: string }[] = [
    { id: 'attempts', label: messages.leaderboard.tabs.attempts.statLabel, value: `${formatInteger(me.attempts)}${messages.leaderboard.attemptsUnit}` },
    { id: 'correct', label: messages.leaderboard.tabs.correct.statLabel, value: `${formatInteger(me.correct)}${messages.leaderboard.correctUnit}` },
    { id: 'accuracy', label: messages.leaderboard.tabs.accuracy.statLabel, value: formatAccuracyPercent(me.accuracy) },
  ]

  return (
    <div
      role="region"
      aria-label={messages.leaderboard.myRankCardAria}
      className={`shrink-0 mb-5 p-4 rounded-option transition-colors duration-200 ease-silk ${theme.myCard}`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Avatar profile={me} size={44} />
          <div className="min-w-0 flex flex-col gap-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <strong className="text-sm font-semibold leading-snug truncate">{me.nickname}</strong>
              <span className={`inline-flex items-center justify-center h-4 px-1.5 rounded-tag text-nano font-semibold leading-none shrink-0 translate-y-[1px] ${theme.myBadge}`}>
                {messages.leaderboard.meBadge}
              </span>
            </div>
            <span className="text-xs font-medium opacity-90 leading-snug">
              {rankSubtext}
            </span>
          </div>
        </div>
        <div className="text-right shrink-0 tabular-nums">
          <div className="text-2xl font-bold tracking-tight leading-none">{primaryValue}</div>
          <div className="mt-1 text-micro opacity-80">{primaryUnit}</div>
        </div>
      </div>

      {needMoreForAccuracy && (
        <div className="mt-3 flex items-center gap-2.5">
          <div
            role="progressbar"
            aria-label={messages.leaderboard.thresholdProgressAria}
            aria-valuemin={0}
            aria-valuemax={minAttempts}
            aria-valuenow={me.attempts}
            className="flex-1 h-1.25 rounded-full bg-black/10 dark:bg-white/15 overflow-hidden"
          >
            <div
              className={`h-full rounded-full transition-all duration-progress ease-silk ${theme.progressFill}`}
              style={{ width: `${thresholdPct}%` }}
            />
          </div>
          <span className="tabular-nums text-micro font-medium opacity-85 shrink-0">
            {me.attempts} / {minAttempts}
          </span>
        </div>
      )}

      <div className="mt-3.5 pt-3 border-t border-black/10 dark:border-white/12 grid grid-cols-3 gap-1.5">
        {summaryItems.map((item) => {
          const selected = item.id === kind
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectKind(item.id)}
              aria-pressed={selected}
              className={`tactile px-1.5 py-1.75 rounded-micro text-center transition-colors duration-tactile ${
                selected
                  ? 'bg-white/80 dark:bg-white/12 shadow-nav-pill'
                  : 'bg-transparent hover:bg-white/45 dark:hover:bg-white/8 opacity-82 hover:opacity-100'
              }`}
            >
              <div className="text-micro opacity-78 leading-none">{item.label}</div>
              <div className="mt-1 text-xs font-semibold tabular-nums leading-none">{item.value}</div>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function resolveBoard(data: LeaderboardResponse | null, kind: LeaderboardKind): LeaderboardBoard | null {
  if (!data) return null
  if (data.boards?.[kind]) return data.boards[kind]
  if (kind === 'attempts') return { entries: data.entries, me: data.me }
  return null
}

export default function LeaderboardPage({ userId, pathname, active, onBack }: {
  userId: string
  pathname: string
  active: boolean
  onBack: MouseEventHandler<HTMLAnchorElement>
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const tabRefs = useRef<Partial<Record<LeaderboardKind, HTMLButtonElement | null>>>({})
  const hasDataRef = useRef(false)
  const [kind, setKind] = useState<LeaderboardKind>('attempts')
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
        hasDataRef.current = true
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
        void load(hasDataRef.current)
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
  }, [active, retryCount, userId])

  const topCount = data?.topCount ?? leaderboardTopLimit
  const minAttempts = data?.accuracyMinAttempts ?? leaderboardAccuracyMinAttempts
  const updatedLabel = data ? formatUpdatedTime(data.updatedAt) : ''
  const board = resolveBoard(data, kind)
  const entries = board?.entries.slice(0, topCount) ?? []
  const me = board?.me ?? null
  const activeIndex = boardOrder.indexOf(kind)

  const subtitle = kind === 'attempts'
    ? messages.leaderboard.tabs.attempts.subtitle(topCount)
    : kind === 'correct'
      ? messages.leaderboard.tabs.correct.subtitle(topCount)
      : messages.leaderboard.tabs.accuracy.subtitle(topCount, minAttempts)

  const listAria = messages.leaderboard.tabs[kind].listAria
  const emptyText = kind === 'accuracy'
    ? messages.leaderboard.tabs.accuracy.empty(minAttempts)
    : messages.leaderboard.tabs[kind].empty

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex = -1
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % boardOrder.length
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + boardOrder.length) % boardOrder.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = boardOrder.length - 1
    if (nextIndex < 0) return
    event.preventDefault()
    const nextKind = boardOrder[nextIndex]
    setKind(nextKind)
    tabRefs.current[nextKind]?.focus()
  }

  return (
    <section
      className="max-w-feedback w-full mx-auto py-2 flex flex-1 min-h-0 flex-col overflow-y-auto overscroll-contain no-scrollbar px-1 animate-view-enter"
      aria-labelledby="leaderboard-title"
    >
      <ActionLink variant="surface" size="sm" className="mb-5 self-start shrink-0" href={pathname} onClick={onBack}>
        {messages.common.backToPractice}
      </ActionLink>

      <div className="shrink-0 flex items-center justify-between gap-3 flex-wrap mb-4">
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

      <div
        role="tablist"
        aria-label={messages.leaderboard.tabsAria}
        className="shrink-0 relative grid grid-cols-3 p-1 rounded-control bg-surface mb-2.5"
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1 bottom-1 left-1 rounded-micro bg-canvas shadow-nav-pill transition-transform duration-200 ease-silk motion-reduce:transition-none"
          style={{
            width: 'calc((100% - 8px) / 3)',
            transform: `translate3d(${activeIndex * 100}%, 0, 0)`,
          }}
        />
        {boardOrder.map((tabKind, index) => {
          const selected = tabKind === kind
          return (
            <button
              key={tabKind}
              ref={(node) => { tabRefs.current[tabKind] = node }}
              id={`leaderboard-tab-${tabKind}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`leaderboard-panel-${tabKind}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setKind(tabKind)}
              onKeyDown={(event) => onTabKeyDown(event, index)}
              className={`relative z-10 h-9.5 px-1 sm:px-2 rounded-micro inline-flex items-center justify-center gap-1 sm:gap-1.5 text-xs sm:text-meta border-0 bg-transparent cursor-pointer select-none transition-colors duration-tactile ${
                selected ? 'font-semibold text-ink-primary' : 'font-medium text-ink-secondary hover:text-ink-primary'
              }`}
            >
              <TabIcon kind={tabKind} active={selected} />
              <span className="truncate">{messages.leaderboard.tabs[tabKind].shortLabel}</span>
            </button>
          )
        })}
      </div>

      <p className="shrink-0 m-0 mb-4 px-0.5 text-xs text-ink-secondary leading-relaxed">
        {subtitle}
      </p>

      {error && (
        <div className="shrink-0 mb-4 px-4 py-3 rounded-option bg-wrong-fill text-wrong-ink text-xs flex items-center justify-between gap-3" role="alert">
          <span>{error}</span>
          <Button variant="surface" size="xs" className="bg-canvas text-ink-primary" onClick={() => setRetryCount((value) => value + 1)}>
            {messages.common.retry}
          </Button>
        </div>
      )}

      <div
        id={`leaderboard-panel-${kind}`}
        role="tabpanel"
        aria-labelledby={`leaderboard-tab-${kind}`}
        className="shrink-0 flex flex-col"
      >
        {me && (
          <MyStandingCard
            me={me}
            kind={kind}
            minAttempts={minAttempts}
            onSelectKind={setKind}
          />
        )}

        {loading && !data ? (
          <p className="py-12 text-center text-sm text-ink-muted" role="status">{messages.common.loading}</p>
        ) : entries.length > 0 ? (
          <ol
            key={kind}
            className="shrink-0 m-0 p-0 list-none flex flex-col gap-2 pb-4 animate-view-enter"
            aria-label={listAria}
          >
            {entries.map((entry, idx) => (
              <li
                key={entry.authorKey}
                data-mine={entry.mine || undefined}
                className={`px-3.5 py-3 rounded-option flex items-center justify-between gap-3 transition-colors duration-tactile ${
                  idx < 7 ? `animate-option-in stagger-${idx}` : ''
                } ${rowSurfaceClass(entry.rank, entry.mine, kind)}`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <RankBadge rank={entry.rank} />
                  <div className={entry.rank === 1 && !entry.mine ? 'rounded-full ring-2 ring-[#E5B84B]/55 shrink-0' : 'shrink-0'}>
                    <Avatar profile={entry} size={entry.rank <= 3 ? 40 : 38} />
                  </div>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`truncate text-sm leading-snug ${entry.mine || entry.rank <= 3 ? 'font-semibold' : 'font-medium'}`}
                      title={entry.nickname}
                    >
                      {entry.nickname}
                    </span>
                    {entry.mine && (
                      <span className={`inline-flex items-center justify-center h-4 px-1.5 rounded-tag text-nano font-semibold leading-none shrink-0 translate-y-[1px] ${boardVisuals[kind].myBadge}`}>
                        {messages.leaderboard.meBadge}
                      </span>
                    )}
                  </div>
                </div>
                <EntryMetric entry={entry} kind={kind} />
              </li>
            ))}
          </ol>
        ) : !error && (
          <p className="py-12 text-center text-sm text-ink-muted">{emptyText}</p>
        )}
      </div>
    </section>
  )
}
