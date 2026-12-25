import { siteConfig } from '@/config/site'
import type { LeaderboardResponse } from '@/server/leaderboard'
import { requestJson } from './api'

type CachedEntry = {
  userId: string
  expiresAt: number
  pending: Promise<LeaderboardResponse>
  data?: LeaderboardResponse
}

let sharedLeaderboard: CachedEntry | undefined
const warmedAvatarUrls = new Set<string>()

function warmLeaderboardAvatars(data: LeaderboardResponse) {
  if (typeof window === 'undefined' || !navigator.onLine) return
  const urls = new Set<string>()
  const boards = data.boards
    ? [data.boards.attempts, data.boards.correct, data.boards.accuracy]
    : [{ entries: data.entries, me: data.me }]
  for (const board of boards) {
    for (const entry of board.entries.slice(0, 8)) {
      const src = entry.avatarUrl ?? (entry.avatarImageId ? siteConfig.api.chatAvatar(entry.avatarImageId) : siteConfig.api.chatAvatarFallback(entry.avatar))
      if (!src.startsWith('data:') && !warmedAvatarUrls.has(src)) {
        urls.add(src)
        if (urls.size >= 18) break
      }
    }
    if (urls.size >= 18) break
  }
  for (const src of urls) {
    warmedAvatarUrls.add(src)
    const img = new window.Image()
    img.decoding = 'async'
    img.src = src
  }
}

export function currentSharedLeaderboard(userId: string): LeaderboardResponse | undefined {
  if (!sharedLeaderboard || sharedLeaderboard.userId !== userId || sharedLeaderboard.expiresAt <= Date.now()) {
    return undefined
  }
  return sharedLeaderboard.data
}

export function setSharedLeaderboard(userId: string, data: LeaderboardResponse) {
  const parsedNext = Date.parse(data.nextRefreshAt)
  const fallbackExpiry = Date.now() + (data.refreshIntervalMs || siteConfig.timings.leaderboardRefreshMs)
  const expiresAt = Number.isFinite(parsedNext) ? Math.max(Date.now() + 15_000, parsedNext) : fallbackExpiry
  sharedLeaderboard = {
    userId,
    expiresAt,
    pending: Promise.resolve(data),
    data,
  }
  warmLeaderboardAvatars(data)
}

export function invalidateSharedLeaderboard() {
  sharedLeaderboard = undefined
}

export function warmSharedLeaderboard(userId: string): Promise<LeaderboardResponse> {
  if (sharedLeaderboard && sharedLeaderboard.userId === userId && sharedLeaderboard.expiresAt > Date.now()) {
    return sharedLeaderboard.pending
  }
  const entry: CachedEntry = {
    userId,
    expiresAt: Date.now() + siteConfig.timings.leaderboardRefreshMs,
    pending: requestJson<LeaderboardResponse>(siteConfig.api.leaderboard, {
      headers: { [siteConfig.api.accountHeader]: userId },
    }).then((data) => {
      entry.data = data
      const parsedNext = Date.parse(data.nextRefreshAt)
      if (Number.isFinite(parsedNext)) entry.expiresAt = Math.max(Date.now() + 15_000, parsedNext)
      warmLeaderboardAvatars(data)
      return data
    }).catch((error: unknown) => {
      if (sharedLeaderboard === entry) sharedLeaderboard = undefined
      throw error
    }),
  }
  sharedLeaderboard = entry
  return entry.pending
}
