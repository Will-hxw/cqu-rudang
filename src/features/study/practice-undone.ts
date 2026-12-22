import { findLastItem } from '../../browser-compat.ts'
import { addPracticeBookmark, findPracticeBookmark, restorePracticeHistory, type PracticeBookmark } from './practice-history.ts'
import { randomStepIsFocus } from './practice-random.ts'

export const practiceUndonePreference = 'practice-only-undone'

export function supportsUndoneMode(mode: string) {
  return mode === 'topic' || mode === 'random' || mode === 'topic-random'
}

/** `focus` is present for bank-wide lists so weighted random practice can prefer the focus topics. */
export type PracticePosition = { id: string; position: number; focus?: boolean }

function seededOrder(candidates: PracticePosition[], seed: string) {
  return [...candidates].sort((a, b) => Number(a.id < seed) - Number(b.id < seed) || a.id.localeCompare(b.id))
}

function seededAfter(seed: string, current: Pick<PracticePosition, 'id'>) {
  return ({ id }: PracticePosition) => (id < seed) === (current.id < seed) ? id > current.id : id < seed
}

function seededNext(candidates: PracticePosition[], current: Pick<PracticePosition, 'id'>, seed: string) {
  const ordered = seededOrder(candidates, seed)
  return ordered.find(seededAfter(seed, current)) ?? ordered.find(({ id }) => id !== current.id)
}

function focusPools(candidates: PracticePosition[], preferFocus: boolean) {
  const focus = candidates.filter((candidate) => candidate.focus !== false)
  const other = candidates.filter((candidate) => candidate.focus === false)
  return preferFocus ? [focus, other] : [other, focus]
}

export function initialUndonePosition(candidates: PracticePosition[], saved: number | null, seed?: string, weighted = false) {
  if (seed) {
    const resumed = candidates.find(({ position }) => position === saved)
    if (resumed) return resumed.position
    if (weighted) {
      for (const pool of focusPools(candidates, randomStepIsFocus(seed, seed))) {
        if (pool.length) return seededOrder(pool, seed)[0].position
      }
      return null
    }
    // Match the bank's seeded start when there is no saved unattempted question.
    return seededOrder(candidates, seed)[0]?.position ?? null
  }
  return (candidates.find(({ position }) => position >= (saved ?? 0)) ?? candidates[0])?.position ?? null
}

export function stepUndonePosition(
  candidates: PracticePosition[],
  current: PracticePosition,
  direction: 'previous' | 'next',
  seed?: string,
  weighted = false,
) {
  if (seed) {
    if (weighted && direction === 'next') {
      // Pick the pool first (≈90% focus topics), then continue that pool's seeded rotation.
      for (const pool of focusPools(candidates, randomStepIsFocus(seed, current.id))) {
        const next = seededNext(pool, current, seed)
        if (next) return next.position
      }
      return null
    }
    if (direction === 'next') return seededNext(candidates, current, seed)?.position ?? null
    const ordered = seededOrder(candidates, seed)
    const after = seededAfter(seed, current)
    return findLastItem(ordered, (candidate) => candidate.id !== current.id && !after(candidate))?.position ?? null
  }
  if (direction === 'next') {
    return (candidates.find(({ position }) => position > current.position)
      ?? candidates.find(({ position }) => position < current.position))?.position ?? null
  }
  return findLastItem(candidates, ({ position }) => position < current.position)?.position ?? null
}

export function eligibleUndoneBookmarks(positions?: PracticePosition[]) {
  if (!positions) return () => true
  const ids = new Set(positions.map(({ id }) => id))
  const order = new Set(positions.map(({ position }) => position))
  return (entry: PracticeBookmark) => entry.id ? ids.has(entry.id) : !entry.seed && order.has(entry.position)
}

export function buildPracticeTrail(
  saved: unknown,
  start: PracticeBookmark,
  onlyUndone: boolean,
  available: PracticePosition[] | undefined,
  undoneSeed: string | undefined,
  weighted: boolean,
) {
  const restored = restorePracticeHistory(saved, start)
  const active = restored.entries[restored.cursor]
  const history = { ...restored, filtered: onlyUndone, empty: false }
  if (available && !available.length) return { ...history, empty: true }
  // 「只刷未做」 only decides where a session starts and which new questions are drawn;
  // once a question is in the trail, 上一题/下一题 replay it even after it has been answered.
  const eligible = eligibleUndoneBookmarks(available)
  if (!available || (restored.filtered && !restored.empty) || eligible(active)) return history
  const next = findPracticeBookmark(history, 'next', eligible)
  if (next >= 0) return { ...history, cursor: next }
  const position = initialUndonePosition(available, active.seed ? null : active.position, undoneSeed, weighted)
  if (position === null) return { ...history, empty: true }
  // Replace an unvisited placeholder (no loaded question id yet) so 上一题 never jumps to a phantom question.
  if (!active.id) {
    return { ...history, entries: history.entries.map((entry, at) => at === history.cursor ? { position } : entry), empty: false }
  }
  return addPracticeBookmark(history, { position }, 'next')
}

export function weightedNextPool(available: PracticePosition[], currentId: string, entries: readonly PracticeBookmark[]) {
  const trailIds = new Set(entries.flatMap(({ id }) => id ? [id] : []))
  const unvisited = available.filter(({ id }) => id === currentId || !trailIds.has(id))
  return unvisited.some(({ id }) => id !== currentId) ? unvisited : available
}
