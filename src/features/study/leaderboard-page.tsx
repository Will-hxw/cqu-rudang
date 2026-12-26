'use client'

import { type KeyboardEvent, type MouseEventHandler, useEffect, useRef, useState } from 'react'
import { withTimeoutSignal } from '@/browser-compat'
import { TrophyIcon } from '@/components/icons'
import { ActionLink, Button } from '@/components/ui'
import { messages } from '@/config/messages'
import { siteConfig } from '@/config/site'
import { Avatar } from '@/features/chat/chat-page'
import type { LeaderboardBoard, LeaderboardEntry, LeaderboardKind, LeaderboardMe, LeaderboardResponse } from '@/server/leaderboard'
import { requestJson, StudyRequestError } from './api'
import { formatAccuracyPercent, leaderboardAccuracyMinAttempts, leaderboardTopLimit } from './leaderboard-rank'
import { currentSharedLeaderboard, setSharedLeaderboard, warmSharedLeaderboard } from './shared-leaderboard-cache'

const clockFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const boardOrder: readonly LeaderboardKind[] = ['attempts', 'correct', 'accuracy']

function formatUpdatedTime(iso: string) {
  const parsed = new Date(iso)
  return Number.isFinite(parsed.getTime()) ? clockFormat.format(parsed) : ''
}

function formatInteger(value: number) {
  return value.toLocaleString('en-US')
}

function RankNumber({ rank, mine, compact = false }: { rank: number; mine: boolean; compact?: boolean }) {
  const width = compact ? 'w-7 whitespace-nowrap' : 'w-8 whitespace-nowrap'
  if (mine) {
    return (
      <span className={`${width} text-center text-sm font-bold tabular-nums text-selected-ink shrink-0`}>
        {rank}
      </span>
    )
  }
  if (rank === 1) {
    return (
      <span className={`${width} text-center text-[15px] font-bold tabular-nums text-[#B47B00] dark:text-[#F5C542] shrink-0`}>
        1
      </span>
    )
  }
  if (rank === 2) {
    return (
      <span className={`${width} text-center text-[15px] font-bold tabular-nums text-[#64748B] dark:text-[#CBD5E1] shrink-0`}>
        2
      </span>
    )
  }
  if (rank === 3) {
    return (
      <span className={`${width} text-center text-[15px] font-bold tabular-nums text-[#A85D2E] dark:text-[#E59A6B] shrink-0`}>
        3
      </span>
    )
  }
  return (
    <span className={`${width} text-center text-xs font-medium tabular-nums text-ink-muted shrink-0`}>
      {rank}
    </span>
  )
}

function EntryMetric({ entry, kind }: { entry: LeaderboardEntry; kind: LeaderboardKind }) {
  const primarySize = entry.rank <= 3 || entry.mine ? 'text-sm font-bold' : 'text-sm font-semibold'
  const secondaryTone = entry.mine ? 'text-selected-ink opacity-75' : 'text-ink-muted'

  if (kind === 'attempts') {
    return (
      <div className="shrink-0 text-right tabular-nums">
        <div className="flex items-baseline justify-end gap-0.5 leading-tight">
          <span className={primarySize}>{formatInteger(entry.attempts)}</span>
          <span className={`text-micro ${secondaryTone}`}>{messages.leaderboard.attemptsUnit}</span>
        </div>
        <div className={`mt-1 text-micro leading-none ${secondaryTone}`}>
          正确 {formatInteger(entry.correct)} / {formatAccuracyPercent(entry.accuracy)}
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
        <div className={`mt-1 text-micro leading-none ${secondaryTone}`}>
          {formatAccuracyPercent(entry.accuracy)} / 做题 {formatInteger(entry.attempts)}
        </div>
      </div>
    )
  }

  return (
    <div className="shrink-0 text-right tabular-nums">
      <div className={`${primarySize} leading-tight`}>
        {formatAccuracyPercent(entry.accuracy)}
      </div>
      <div className={`mt-1 text-micro leading-none ${secondaryTone}`}>
        {formatInteger(entry.correct)} / {formatInteger(entry.attempts)} {messages.leaderboard.attemptsUnit}
      </div>
    </div>
  )
}

function getStandingMeta(me: LeaderboardMe, kind: LeaderboardKind, minAttempts: number) {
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
      : ''

  return { needMoreForAccuracy, thresholdPct, rankSubtext, primaryValue, primaryUnit }
}

function MobileStandingCard({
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
  const { needMoreForAccuracy, thresholdPct, rankSubtext, primaryValue, primaryUnit } = getStandingMeta(me, kind, minAttempts)

  const summaryItems: readonly { id: LeaderboardKind; label: string; value: string }[] = [
    { id: 'attempts', label: messages.leaderboard.tabs.attempts.statLabel, value: `${formatInteger(me.attempts)} ${messages.leaderboard.attemptsUnit}` },
    { id: 'correct', label: messages.leaderboard.tabs.correct.statLabel, value: `${formatInteger(me.correct)} ${messages.leaderboard.correctUnit}` },
    { id: 'accuracy', label: messages.leaderboard.tabs.accuracy.statLabel, value: formatAccuracyPercent(me.accuracy) },
  ]

  return (
    <div
      role="region"
      aria-label={messages.leaderboard.myRankCardAria}
      className="shrink-0 mb-5 px-4 py-4 rounded-option bg-selected-fill text-selected-ink"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Avatar profile={me} size={42} />
          <div className="min-w-0 flex flex-col gap-1">
            <strong className="text-sm font-semibold leading-snug truncate">{me.nickname}</strong>
            <span className="text-xs font-medium opacity-85 leading-snug">
              {rankSubtext}
            </span>
          </div>
        </div>
        <div className="text-right shrink-0 tabular-nums">
          <div className="flex items-baseline justify-end gap-1 leading-none">
            <span className="text-2xl font-bold tracking-tight">{primaryValue}</span>
            {primaryUnit && (
              <span className="text-xs font-medium opacity-75">{primaryUnit}</span>
            )}
          </div>
        </div>
      </div>

      {needMoreForAccuracy && (
        <div className="mt-3.5 flex items-center gap-2.5">
          <div
            role="progressbar"
            aria-label={messages.leaderboard.thresholdProgressAria}
            aria-valuemin={0}
            aria-valuemax={minAttempts}
            aria-valuenow={me.attempts}
            className="flex-1 h-1 rounded-full bg-black/10 dark:bg-white/15 overflow-hidden"
          >
            <div
              className="h-full rounded-full bg-selected-badge transition-all duration-progress ease-silk"
              style={{ width: `${thresholdPct}%` }}
            />
          </div>
          <span className="tabular-nums text-micro font-medium opacity-80 shrink-0">
            {me.attempts} / {minAttempts}
          </span>
        </div>
      )}

      <div className="mt-3.5 grid grid-cols-3 gap-1.5">
        {summaryItems.map((item) => {
          const selected = item.id === kind
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectKind(item.id)}
              aria-pressed={selected}
              className={`tactile px-1.5 py-2 rounded-micro text-center transition-colors duration-tactile ${
                selected
                  ? 'bg-white/85 dark:bg-white/12 shadow-nav-pill'
                  : 'bg-white/35 dark:bg-white/5 hover:bg-white/60 dark:hover:bg-white/10 opacity-80 hover:opacity-100'
              }`}
            >
              <div className="text-micro opacity-75 leading-none">{item.label}</div>
              <div className="mt-1.5 text-xs font-semibold tabular-nums leading-none">{item.value}</div>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function DesktopStandingCard({
  me,
  kind,
  minAttempts,
}: {
  me: LeaderboardMe
  kind: LeaderboardKind
  minAttempts: number
}) {
  const { needMoreForAccuracy, thresholdPct, rankSubtext, primaryValue, primaryUnit } = getStandingMeta(me, kind, minAttempts)

  return (
    <div
      role="region"
      aria-label={`${messages.leaderboard.tabs[kind].shortLabel}${messages.leaderboard.myRankCardAria}`}
      className="flex-1 px-3.5 py-3 rounded-option bg-selected-fill text-selected-ink flex flex-col justify-center gap-2.5"
    >
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <Avatar profile={me} size={36} />
          <div className="min-w-0 flex flex-col gap-0.5">
            <strong className="text-xs font-semibold leading-snug truncate">{me.nickname}</strong>
            <span className="text-micro font-medium opacity-85 leading-snug truncate">
              {rankSubtext}
            </span>
          </div>
        </div>
        <div className="text-right shrink-0 tabular-nums">
          <div className="flex items-baseline justify-end gap-0.5 leading-none">
            <span className="text-lg font-bold tracking-tight">{primaryValue}</span>
            {primaryUnit && (
              <span className="text-micro font-medium opacity-75">{primaryUnit}</span>
            )}
          </div>
        </div>
      </div>

      {needMoreForAccuracy && (
        <div className="flex items-center gap-2">
          <div
            role="progressbar"
            aria-label={messages.leaderboard.thresholdProgressAria}
            aria-valuemin={0}
            aria-valuemax={minAttempts}
            aria-valuenow={me.attempts}
            className="flex-1 h-1 rounded-full bg-black/10 dark:bg-white/15 overflow-hidden"
          >
            <div
              className="h-full rounded-full bg-selected-badge transition-all duration-progress ease-silk"
              style={{ width: `${thresholdPct}%` }}
            />
          </div>
          <span className="tabular-nums text-micro font-medium opacity-80 shrink-0">
            {me.attempts} / {minAttempts}
          </span>
        </div>
      )}
    </div>
  )
}

function LeaderboardRows({
  entries,
  kind,
  listAria,
  emptyText,
  compact = false,
}: {
  entries: LeaderboardEntry[]
  kind: LeaderboardKind
  listAria: string
  emptyText: string
  compact?: boolean
}) {
  if (entries.length === 0) {
    return <p className="py-12 text-center text-sm text-ink-muted m-0">{emptyText}</p>
  }

  return (
    <ol
      className="m-0 p-0 list-none flex flex-col gap-2"
      aria-label={listAria}
    >
      {entries.map((entry, idx) => (
        <li
          key={entry.authorKey}
          data-mine={entry.mine || undefined}
          style={idx >= 10 ? { contentVisibility: 'auto', containIntrinsicSize: '60px' } : undefined}
          className={`${compact ? 'px-3 py-2.75 gap-2.5' : 'px-3.5 py-3 gap-3'} rounded-option flex items-center justify-between transition-colors duration-tactile ${
            idx < 5 ? `animate-option-in stagger-${idx}` : ''
          } ${entry.mine ? 'bg-selected-fill text-selected-ink' : 'bg-surface text-ink-primary'}`}
        >
          <div className={`flex items-center ${compact ? 'gap-2.5' : 'gap-3'} min-w-0`}>
            <RankNumber rank={entry.rank} mine={entry.mine} compact={compact} />
            <Avatar profile={entry} size={compact ? 36 : 38} loading={idx < 12 ? 'eager' : 'lazy'} />
            <div className="flex items-baseline gap-1.5 min-w-0">
              <span
                className={`truncate text-sm leading-snug ${entry.mine || entry.rank <= 3 ? 'font-semibold' : 'font-medium'}`}
                title={entry.nickname}
              >
                {entry.nickname}
              </span>
              {entry.mine && (
                <span className="text-xs font-medium opacity-70 shrink-0">
                  / {messages.leaderboard.meInlineTag}
                </span>
              )}
            </div>
          </div>
          <EntryMetric entry={entry} kind={kind} />
        </li>
      ))}
    </ol>
  )
}

function resolveBoard(data: LeaderboardResponse | null, kind: LeaderboardKind): LeaderboardBoard | null {
  if (!data) return null
  if (data.boards?.[kind]) return data.boards[kind]
  if (kind === 'attempts') return { entries: data.entries, me: data.me }
  return null
}

function emptyBoardText(kind: LeaderboardKind, minAttempts: number) {
  if (kind === 'accuracy') return messages.leaderboard.tabs.accuracy.empty(minAttempts)
  return messages.leaderboard.tabs[kind].empty
}

export default function LeaderboardPage({ userId, pathname, active, onBack }: {
  userId: string
  pathname: string
  active: boolean
  onBack: MouseEventHandler<HTMLAnchorElement>
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const tabRefs = useRef<Partial<Record<LeaderboardKind, HTMLButtonElement | null>>>({})
  const [kind, setKind] = useState<LeaderboardKind>('attempts')
  const [dataState, setDataState] = useState<{ owner: string; value: LeaderboardResponse | null }>(() => ({
    owner: userId,
    value: currentSharedLeaderboard(userId) ?? null,
  }))
  const data = dataState.owner === userId ? dataState.value : (currentSharedLeaderboard(userId) ?? null)
  const hasDataRef = useRef(data !== null)
  useEffect(() => {
    hasDataRef.current = data !== null
  }, [data])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(() => data === null)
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

    function scheduleNext(result: LeaderboardResponse) {
      const parsedNext = Date.parse(result.nextRefreshAt)
      const interval = result.refreshIntervalMs || siteConfig.timings.leaderboardRefreshMs
      nextRefreshAt = Number.isFinite(parsedNext) ? parsedNext : Date.now() + interval
      if (!document.hidden && navigator.onLine) {
        clearTimeout(timer)
        const delay = Math.max(15_000, Math.min(interval, nextRefreshAt - Date.now() + 1_000))
        timer = setTimeout(() => { void load(true, true) }, delay)
      }
    }

    async function load(silent: boolean, forceNetwork = false) {
      if (fetching || stop.signal.aborted || !navigator.onLine) return
      const cached = !forceNetwork ? currentSharedLeaderboard(userId) : undefined
      if (cached) {
        hasDataRef.current = true
        setDataState({ owner: userId, value: cached })
        setError('')
        setLoading(false)
        scheduleNext(cached)
        return
      }
      fetching = true
      if (!silent) {
        setLoading(true)
        setError('')
      }
      const { signal, cleanup } = withTimeoutSignal(12_000, stop.signal)
      try {
        const result = forceNetwork
          ? await requestJson<LeaderboardResponse>(siteConfig.api.leaderboard, {
            headers: { [siteConfig.api.accountHeader]: userId },
            signal,
          })
          : await warmSharedLeaderboard(userId)
        if (stop.signal.aborted) return
        setSharedLeaderboard(userId, result)
        hasDataRef.current = true
        setDataState({ owner: userId, value: result })
        setError('')
        scheduleNext(result)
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
        void load(hasDataRef.current, true)
      } else {
        clearTimeout(timer)
        timer = setTimeout(() => { void load(true, true) }, Math.max(15_000, nextRefreshAt - Date.now() + 1_000))
      }
    }

    void load(hasDataRef.current, retryCount > 0)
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
  const activeBoard = resolveBoard(data, kind)
  const activeEntries = activeBoard?.entries.slice(0, topCount) ?? []
  const activeMe = activeBoard?.me ?? null
  const activeIndex = boardOrder.indexOf(kind)

  const mobileSubtitle = kind === 'accuracy'
    ? messages.leaderboard.tabs.accuracy.subtitle(minAttempts)
    : messages.leaderboard.tabs[kind].subtitle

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
      className="max-w-feedback lg:max-w-none w-full mx-auto py-2 flex flex-1 min-h-0 flex-col overflow-y-auto lg:overflow-hidden overscroll-contain no-scrollbar px-1 lg:px-0 animate-view-enter"
      aria-labelledby="leaderboard-title"
    >
      <header className="shrink-0 grid grid-cols-[1fr_auto] lg:grid-cols-[1fr_auto_1fr] items-center gap-y-4 gap-x-3 mb-4 lg:mb-5">
        <div className="col-span-2 lg:col-span-1 justify-self-start">
          <ActionLink variant="surface" size="sm" href={pathname} onClick={onBack}>
            {messages.common.backToPractice}
          </ActionLink>
        </div>
        <div className="flex items-center gap-2.5 lg:justify-center">
          <span className="w-9 h-9 rounded-compact bg-surface inline-flex items-center justify-center text-ink-primary shrink-0">
            <TrophyIcon />
          </span>
          <h1 id="leaderboard-title" ref={heading} tabIndex={-1} className="font-serif m-0 text-page-title font-bold outline-none">
            {messages.leaderboard.title}
          </h1>
        </div>
        <div className="justify-self-end">
          {updatedLabel && (
            <span className="badge-tag tabular-nums">{messages.leaderboard.updatedAt(updatedLabel)}</span>
          )}
        </div>
      </header>

      {error && (
        <div className="shrink-0 mb-4 px-4 py-3 rounded-option bg-wrong-fill text-wrong-ink text-xs flex items-center justify-between gap-3" role="alert">
          <span>{error}</span>
          <Button variant="surface" size="xs" className="bg-canvas text-ink-primary" onClick={() => setRetryCount((value) => value + 1)}>
            {messages.common.retry}
          </Button>
        </div>
      )}

      {/* Mobile single-column tabbed view */}
      <div className="lg:hidden shrink-0 flex flex-col">
        <div
          role="tablist"
          aria-label={messages.leaderboard.tabsAria}
          className="relative grid grid-cols-3 p-1 rounded-control bg-surface mb-2.5"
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
                className={`relative z-10 h-9 px-2 rounded-micro inline-flex items-center justify-center text-meta border-0 bg-transparent cursor-pointer select-none transition-colors duration-tactile ${
                  selected ? 'font-semibold text-ink-primary' : 'font-medium text-ink-secondary hover:text-ink-primary'
                }`}
              >
                <span className="truncate">{messages.leaderboard.tabs[tabKind].shortLabel}</span>
              </button>
            )
          })}
        </div>

        <p className="m-0 mb-4 px-0.5 text-xs text-ink-secondary leading-relaxed">
          {mobileSubtitle}
        </p>

        <div
          id={`leaderboard-panel-${kind}`}
          role="tabpanel"
          aria-labelledby={`leaderboard-tab-${kind}`}
          className="flex flex-col pb-4"
        >
          {activeMe && (
            <MobileStandingCard
              me={activeMe}
              kind={kind}
              minAttempts={minAttempts}
              onSelectKind={setKind}
            />
          )}

          {loading && !data ? (
            <p className="py-12 text-center text-sm text-ink-muted" role="status">{messages.common.loading}</p>
          ) : !error || activeEntries.length > 0 ? (
            <div key={kind} className="animate-view-enter">
              <LeaderboardRows
                entries={activeEntries}
                kind={kind}
                listAria={messages.leaderboard.tabs[kind].listAria}
                emptyText={emptyBoardText(kind, minAttempts)}
              />
            </div>
          ) : null}
        </div>
      </div>

      {/* Desktop three-column panoramic view */}
      <div className="hidden lg:flex lg:flex-1 lg:min-h-0 lg:flex-col">
        {loading && !data ? (
          <p className="py-16 text-center text-sm text-ink-muted" role="status">{messages.common.loading}</p>
        ) : data ? (
          <>
            <div className="shrink-0 grid grid-cols-3 gap-5 xl:gap-6 pb-3.5">
              {boardOrder.map((boardKind) => {
                const board = resolveBoard(data, boardKind)
                return (
                  <div key={boardKind} className="flex flex-col gap-3 min-w-0">
                    <div className="flex items-baseline justify-between gap-2 px-1">
                      <h2 className="font-serif m-0 text-section-title font-bold text-ink-primary">
                        {messages.leaderboard.tabs[boardKind].shortLabel}
                      </h2>
                    </div>
                    {board?.me && (
                      <DesktopStandingCard
                        me={board.me}
                        kind={boardKind}
                        minAttempts={minAttempts}
                      />
                    )}
                  </div>
                )
              })}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain no-scrollbar pb-6">
              <div className="grid grid-cols-3 gap-5 xl:gap-6 items-start">
                {boardOrder.map((boardKind) => {
                  const board = resolveBoard(data, boardKind)
                  const columnEntries = board?.entries.slice(0, topCount) ?? []
                  return (
                    <section key={boardKind} className="min-w-0" aria-label={messages.leaderboard.tabs[boardKind].listAria}>
                      <LeaderboardRows
                        entries={columnEntries}
                        kind={boardKind}
                        listAria={messages.leaderboard.tabs[boardKind].listAria}
                        emptyText={emptyBoardText(boardKind, minAttempts)}
                        compact
                      />
                    </section>
                  )
                })}
              </div>
            </div>
          </>
        ) : null}
      </div>
    </section>
  )
}
