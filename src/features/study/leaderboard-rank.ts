export const leaderboardTopLimit = 40
export const leaderboardAccuracyMinAttempts = 100

export type LeaderboardKind = 'attempts' | 'correct' | 'accuracy'

export type LeaderboardRawTotals = {
  userId: string
  attempts: number
  correct: number
  lastActiveMs: number
  author: boolean
}

export function displayLeaderboardRank(rank: number, topCount = leaderboardTopLimit) {
  return rank > topCount ? 3 * rank - 2 * topCount - 2 : rank
}

export function computeAccuracyPercent(correct: number, attempts: number): number | null {
  if (attempts <= 0) return null
  const clamped = Math.max(0, Math.min(correct, attempts))
  return Math.round((clamped / attempts) * 1000) / 10
}

export function formatAccuracyPercent(accuracy: number | null): string {
  return accuracy === null ? '—' : `${accuracy.toFixed(1)}%`
}

function compareUserIds(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0
}

export function compareLeaderboardTotals(kind: LeaderboardKind, a: LeaderboardRawTotals, b: LeaderboardRawTotals): number {
  if (kind === 'attempts') {
    return (b.attempts - a.attempts)
      || (a.lastActiveMs - b.lastActiveMs)
      || compareUserIds(a.userId, b.userId)
  }
  if (kind === 'correct') {
    return (b.correct - a.correct)
      || (a.attempts - b.attempts)
      || (a.lastActiveMs - b.lastActiveMs)
      || compareUserIds(a.userId, b.userId)
  }
  // Exact cross-multiplication avoids floating-point tie rounding errors.
  const left = BigInt(b.correct) * BigInt(a.attempts)
  const right = BigInt(a.correct) * BigInt(b.attempts)
  if (left !== right) return left > right ? 1 : -1
  return (b.attempts - a.attempts)
    || (a.lastActiveMs - b.lastActiveMs)
    || compareUserIds(a.userId, b.userId)
}

export function rankLeaderboardRows(
  rows: readonly LeaderboardRawTotals[],
  kind: LeaderboardKind,
  accuracyMinAttempts = leaderboardAccuracyMinAttempts,
): LeaderboardRawTotals[] {
  const eligible = rows.filter((row) => {
    if (kind === 'attempts') return row.attempts > 0
    if (kind === 'correct') return row.correct > 0
    return row.attempts >= accuracyMinAttempts
  })
  return eligible.sort((a, b) => compareLeaderboardTotals(kind, a, b))
}
