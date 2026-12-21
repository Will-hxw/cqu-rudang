import { findLastItem } from '../../browser-compat.ts'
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
