import 'server-only'
import { siteConfig } from '@/config/site'
import { authorEmail, isSiteAuthor, type VerifiedUser } from '@/features/auth/server'
import { publicHumanAuthorNickname, type ChatProfile } from '@/features/chat/types'
import { publicHumanAuthorAvatar } from '@/ui-images'
import { displayLeaderboardRank } from '@/features/study/leaderboard-rank'
import { chatAuthorKey, presentChatProfile } from './chat'
import { isLoopbackDatabase, query } from './db'

export const leaderboardTopLimit = 30
export const leaderboardRefreshIntervalMs = 10 * 60 * 1000

export type LeaderboardEntry = ChatProfile & {
  rank: number
  attempts: number
  mine: boolean
}

export type LeaderboardMe = ChatProfile & {
  rank: number | null
  attempts: number
}

export type LeaderboardResponse = {
  entries: LeaderboardEntry[]
  me: LeaderboardMe
  topCount: number
  updatedAt: string
  nextRefreshAt: string
  refreshIntervalMs: number
}

type StoredLeaderboardRow = {
  userId: string
  attempts: number
  nickname: string | null
  nicknameRevision: string | null
  avatarImageId: string | null
  author: boolean
}

type CachedSnapshot = {
  rows: StoredLeaderboardRow[]
  updatedAt: number
  expiresAt: number
}

let cachedSnapshot: CachedSnapshot | null = null
let pendingRefresh: Promise<CachedSnapshot> | null = null
let snapshotEpoch = 0

export function updateLeaderboardCachedIdentity(
  userId: string,
  update: { nickname?: string; nicknameRevision?: string; avatarImageId?: string | null },
) {
  if (!cachedSnapshot) return
  for (const row of cachedSnapshot.rows) {
    if (row.userId !== userId) continue
    if (update.nickname !== undefined) row.nickname = update.nickname
    if (update.nicknameRevision !== undefined) row.nicknameRevision = update.nicknameRevision
    if (update.avatarImageId !== undefined) row.avatarImageId = update.avatarImageId
  }
}

export function getCachedLeaderboardTopUserIds(): string[] | null {
  if (isLoopbackDatabase() || !cachedSnapshot || cachedSnapshot.expiresAt <= Date.now()) return null
  return cachedSnapshot.rows.map((row) => row.userId)
}

export function invalidateLeaderboardCache() {
  snapshotEpoch += 1
  cachedSnapshot = null
  pendingRefresh = null
}

async function fetchLeaderboardRows(): Promise<StoredLeaderboardRow[]> {
  return query<StoredLeaderboardRow>(`
    WITH author_account AS (
      SELECT id::text FROM neon_auth."user" WHERE "emailVerified" AND email = $1
    ),
    totals AS (
      SELECT user_id, SUM(attempt_count)::integer AS attempts, MAX(updated_at) AS last_active
      FROM question_progress
      WHERE attempt_count > 0
      GROUP BY user_id
      HAVING SUM(attempt_count) > 0
    )
    SELECT t.user_id AS "userId", t.attempts,
      p.nickname, p.nickname_revision::text AS "nicknameRevision",
      a.id::text AS "avatarImageId",
      (t.user_id = (SELECT id FROM author_account)) AS author
    FROM totals t
    LEFT JOIN chat_profiles p ON p.user_id = t.user_id
    LEFT JOIN chat_avatars a ON a.user_id = t.user_id
    ORDER BY t.attempts DESC, t.last_active ASC, t.user_id ASC
    LIMIT $2
  `, [authorEmail, leaderboardTopLimit])
}

async function loadLeaderboardSnapshot(): Promise<CachedSnapshot> {
  if (isLoopbackDatabase()) {
    const now = Date.now()
    return { rows: await fetchLeaderboardRows(), updatedAt: now, expiresAt: now + leaderboardRefreshIntervalMs }
  }
  const now = Date.now()
  if (cachedSnapshot && cachedSnapshot.expiresAt > now) return cachedSnapshot
  if (pendingRefresh) return pendingRefresh
  const epoch = snapshotEpoch
  const request = fetchLeaderboardRows().then((rows) => {
    const refreshedAt = Date.now()
    const next: CachedSnapshot = {
      rows,
      updatedAt: refreshedAt,
      expiresAt: refreshedAt + leaderboardRefreshIntervalMs,
    }
    if (epoch === snapshotEpoch) cachedSnapshot = next
    return next
  }).finally(() => {
    if (pendingRefresh === request) pendingRefresh = null
  })
  pendingRefresh = request
  return request
}

function presentLeaderboardProfile(row: {
  userId: string
  nickname: string | null
  nicknameRevision: string | null
  avatarImageId: string | null
  author: boolean
}): ChatProfile {
  const base = presentChatProfile(row.userId, {
    nickname: row.nickname,
    nicknameRevision: row.nicknameRevision,
    avatarImageId: row.author ? null : row.avatarImageId,
  }, row.author)
  if (row.author) {
    return {
      ...base,
      authorKey: chatAuthorKey(row.userId),
      author: true,
      nickname: publicHumanAuthorNickname,
      avatarUrl: publicHumanAuthorAvatar,
    }
  }
  if (row.avatarImageId) {
    return {
      ...base,
      avatarUrl: `${siteConfig.api.chatAvatar(row.avatarImageId)}&scope=leaderboard`,
    }
  }
  return base
}

async function readOwnLeaderboardStatus(user: VerifiedUser): Promise<LeaderboardMe> {
  const author = isSiteAuthor(user)
  const [row] = await query<{
    attempts: number
    nickname: string | null
    nicknameRevision: string | null
    avatarImageId: string | null
    higherCount: number
  }>(`
    WITH own_total AS (
      SELECT COALESCE(SUM(attempt_count), 0)::integer AS attempts, MAX(updated_at) AS last_active
      FROM question_progress
      WHERE user_id = $1 AND attempt_count > 0
    )
    SELECT o.attempts,
      p.nickname, p.nickname_revision::text AS "nicknameRevision",
      a.id::text AS "avatarImageId",
      CASE WHEN o.attempts > 0 THEN (
        SELECT count(*)::integer FROM (
          SELECT user_id, SUM(attempt_count)::integer AS attempts, MAX(updated_at) AS last_active
          FROM question_progress
          WHERE attempt_count > 0
          GROUP BY user_id
          HAVING SUM(attempt_count) > 0
        ) ranked
        WHERE ranked.attempts > o.attempts
          OR (ranked.attempts = o.attempts AND (ranked.last_active < o.last_active
            OR (ranked.last_active = o.last_active AND ranked.user_id < $1)))
      ) ELSE -1 END AS "higherCount"
    FROM own_total o
    LEFT JOIN chat_profiles p ON p.user_id = $1
    LEFT JOIN chat_avatars a ON a.user_id = $1
  `, [user.id])

  const attempts = row?.attempts ?? 0
  const profile = presentLeaderboardProfile({
    userId: user.id,
    nickname: row?.nickname ?? null,
    nicknameRevision: row?.nicknameRevision ?? null,
    avatarImageId: row?.avatarImageId ?? null,
    author,
  })
  const realRank = attempts > 0 && row && row.higherCount >= 0 ? row.higherCount + 1 : null
  return {
    ...profile,
    attempts,
    rank: realRank === null ? null : displayLeaderboardRank(realRank, leaderboardTopLimit),
  }
}

export async function studyLeaderboard(user: VerifiedUser): Promise<LeaderboardResponse> {
  const snapshot = await loadLeaderboardSnapshot()
  const entries: LeaderboardEntry[] = snapshot.rows.map((row, index) => ({
    ...presentLeaderboardProfile(row),
    rank: index + 1,
    attempts: row.attempts,
    mine: row.userId === user.id,
  }))

  const ownEntry = entries.find((entry) => entry.mine)
  const me: LeaderboardMe = ownEntry
    ? {
      authorKey: ownEntry.authorKey,
      nickname: ownEntry.nickname,
      nicknameRevision: ownEntry.nicknameRevision,
      avatar: ownEntry.avatar,
      ...(ownEntry.avatarImageId ? { avatarImageId: ownEntry.avatarImageId } : {}),
      ...(ownEntry.avatarUrl ? { avatarUrl: ownEntry.avatarUrl } : {}),
      ...(ownEntry.author ? { author: true } : {}),
      rank: displayLeaderboardRank(ownEntry.rank, leaderboardTopLimit),
      attempts: ownEntry.attempts,
    }
    : await readOwnLeaderboardStatus(user)

  return {
    entries,
    me,
    topCount: leaderboardTopLimit,
    updatedAt: new Date(snapshot.updatedAt).toISOString(),
    nextRefreshAt: new Date(snapshot.expiresAt).toISOString(),
    refreshIntervalMs: leaderboardRefreshIntervalMs,
  }
}
