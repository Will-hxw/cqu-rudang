import 'server-only'
import { siteConfig } from '@/config/site'
import { authorEmail, isSiteAuthor, type VerifiedUser } from '@/features/auth/server'
import { detectAvatarImageType } from '@/features/chat/avatar-validation'
import { publicHumanAuthorNickname, type ChatProfile } from '@/features/chat/types'
import { publicHumanAuthorAvatar } from '@/ui-images'
import {
  compareLeaderboardTotals,
  computeAccuracyPercent,
  displayLeaderboardRank,
  leaderboardAccuracyMinAttempts,
  leaderboardTopLimit,
  rankLeaderboardRows,
  type LeaderboardKind,
  type LeaderboardRawTotals,
} from '@/features/study/leaderboard-rank'
import { chatAuthorKey, ensureChatProfile, ensureChatProfiles, presentChatProfile } from './chat'
import { isLoopbackDatabase, query } from './db'

export { leaderboardAccuracyMinAttempts, leaderboardTopLimit, type LeaderboardKind }
export const leaderboardRefreshIntervalMs = 10 * 60 * 1000

const leaderboardKinds: readonly LeaderboardKind[] = ['attempts', 'correct', 'accuracy']
const maxInlineAvatarBytes = 24 * 1024
const maxTotalInlineAvatarBytes = 180 * 1024

export type LeaderboardEntry = ChatProfile & {
  rank: number
  attempts: number
  correct: number
  accuracy: number
  mine: boolean
}

export type LeaderboardMe = ChatProfile & {
  rank: number | null
  attempts: number
  correct: number
  accuracy: number | null
}

export type LeaderboardBoard = {
  entries: LeaderboardEntry[]
  me: LeaderboardMe
}

export type LeaderboardResponse = {
  entries: LeaderboardEntry[]
  me: LeaderboardMe
  boards: Record<LeaderboardKind, LeaderboardBoard>
  topCount: number
  accuracyMinAttempts: number
  updatedAt: string
  nextRefreshAt: string
  refreshIntervalMs: number
}

type StoredIdentity = {
  userId: string
  nickname: string | null
  nicknameRevision: string | null
  defaultAvatar: number | null
  avatarImageId: string | null
  inlineAvatarUrl?: string | null
}

type StoredRankedEntry = LeaderboardRawTotals & {
  rank: number
}

type CachedSnapshot = {
  topByKind: Record<LeaderboardKind, StoredRankedEntry[]>
  rankedByKind: Record<LeaderboardKind, LeaderboardRawTotals[]>
  rankIndexByKind: Record<LeaderboardKind, Map<string, number>>
  totalsByUser: Map<string, LeaderboardRawTotals>
  identities: Map<string, StoredIdentity>
  topUserIds: string[]
  updatedAt: number
  expiresAt: number
}

let cachedSnapshot: CachedSnapshot | null = null
let pendingRefresh: Promise<CachedSnapshot> | null = null
let snapshotEpoch = 0

function inlineAvatarDataUrl(base64: string | null | undefined): string | null {
  if (!base64) return null
  const clean = base64.replace(/\s/g, '')
  if (!clean) return null
  const bytes = Buffer.from(clean, 'base64')
  if (bytes.byteLength === 0 || bytes.byteLength > maxInlineAvatarBytes) return null
  const detected = detectAvatarImageType(bytes)
  return `data:${detected?.mime ?? 'image/webp'};base64,${clean}`
}

export function buildInlineAvatarDataUrl(bytes: Uint8Array | Buffer): string | null {
  if (bytes.byteLength === 0 || bytes.byteLength > maxInlineAvatarBytes) return null
  const detected = detectAvatarImageType(bytes)
  return `data:${detected?.mime ?? 'image/webp'};base64,${Buffer.from(bytes).toString('base64')}`
}

export function updateLeaderboardCachedIdentity(
  userId: string,
  update: {
    nickname?: string
    nicknameRevision?: string
    avatarImageId?: string | null
    inlineAvatarUrl?: string | null
  },
) {
  if (!cachedSnapshot) return
  const existing = cachedSnapshot.identities.get(userId)
  if (!existing) return
  if (update.nickname !== undefined) existing.nickname = update.nickname
  if (update.nicknameRevision !== undefined) existing.nicknameRevision = update.nicknameRevision
  if (update.avatarImageId !== undefined) {
    existing.avatarImageId = update.avatarImageId
    if (update.avatarImageId === null) existing.inlineAvatarUrl = null
  }
  if (update.inlineAvatarUrl !== undefined) existing.inlineAvatarUrl = update.inlineAvatarUrl
}

export function getCachedLeaderboardTopUserIds(): string[] | null {
  if (isLoopbackDatabase() || !cachedSnapshot || cachedSnapshot.expiresAt <= Date.now()) return null
  return cachedSnapshot.topUserIds
}

export function invalidateLeaderboardCache() {
  snapshotEpoch += 1
  cachedSnapshot = null
  pendingRefresh = null
}

async function fetchLeaderboardSnapshot(): Promise<CachedSnapshot> {
  const rawRows = await query<{
    userId: string
    attempts: number
    correct: number
    lastActiveMs: number
    author: boolean
  }>(`
    WITH author_account AS (
      SELECT id::text FROM neon_auth."user" WHERE "emailVerified" AND email = $1
    ),
    totals AS (
      SELECT
        user_id,
        SUM(attempt_count)::integer AS attempts,
        SUM(correct_count)::integer AS correct,
        MAX(updated_at) AS last_active
      FROM question_progress
      WHERE attempt_count > 0
      GROUP BY user_id
      HAVING SUM(attempt_count) > 0
    )
    SELECT
      t.user_id AS "userId",
      t.attempts,
      t.correct,
      EXTRACT(EPOCH FROM t.last_active)::double precision * 1000 AS "lastActiveMs",
      (t.user_id = (SELECT id FROM author_account)) AS author
    FROM totals t
  `, [authorEmail])

  const totalsByUser = new Map<string, LeaderboardRawTotals>()
  for (const row of rawRows) totalsByUser.set(row.userId, row)

  const rankedByKind = {
    attempts: rankLeaderboardRows(rawRows, 'attempts', leaderboardAccuracyMinAttempts),
    correct: rankLeaderboardRows(rawRows, 'correct', leaderboardAccuracyMinAttempts),
    accuracy: rankLeaderboardRows(rawRows, 'accuracy', leaderboardAccuracyMinAttempts),
  } satisfies Record<LeaderboardKind, LeaderboardRawTotals[]>

  const topByKind = {} as Record<LeaderboardKind, StoredRankedEntry[]>
  const rankIndexByKind = {} as Record<LeaderboardKind, Map<string, number>>
  const topIdSet = new Set<string>()
  const nonAuthorTopIds = new Set<string>()

  for (const kind of leaderboardKinds) {
    const ranked = rankedByKind[kind]
    const indexMap = new Map<string, number>()
    for (let i = 0; i < ranked.length; i++) indexMap.set(ranked[i].userId, i + 1)
    rankIndexByKind[kind] = indexMap
    const top = ranked.slice(0, leaderboardTopLimit).map((row, i) => ({ ...row, rank: i + 1 }))
    topByKind[kind] = top
    for (const entry of top) {
      topIdSet.add(entry.userId)
      if (!entry.author) nonAuthorTopIds.add(entry.userId)
    }
  }

  const topUserIds = [...topIdSet]
  const identities = new Map<string, StoredIdentity>()
  if (topUserIds.length > 0) {
    const ensured = await ensureChatProfiles([...nonAuthorTopIds])
    const profileRows = await query<{
      userId: string
      nickname: string | null
      nicknameRevision: string | null
      defaultAvatar: number | null
      avatarImageId: string | null
      avatarBytes: number | null
      inlineAvatarBase64: string | null
    }>(`
      SELECT
        u.id AS "userId",
        p.nickname,
        p.nickname_revision::text AS "nicknameRevision",
        p.default_avatar AS "defaultAvatar",
        a.id::text AS "avatarImageId",
        octet_length(a.image)::integer AS "avatarBytes",
        CASE WHEN a.image IS NOT NULL AND octet_length(a.image) <= $2
          THEN encode(a.image, 'base64')
        END AS "inlineAvatarBase64"
      FROM unnest($1::text[]) AS u(id)
      LEFT JOIN chat_profiles p ON p.user_id = u.id
      LEFT JOIN chat_avatars a ON a.user_id = u.id
    `, [topUserIds, maxInlineAvatarBytes])

    let inlineBudgetUsed = 0
    for (const row of profileRows) {
      const persisted = ensured.get(row.userId)
      let inlineAvatarUrl: string | null = null
      if (row.inlineAvatarBase64 && row.avatarBytes && inlineBudgetUsed + row.avatarBytes <= maxTotalInlineAvatarBytes) {
        inlineAvatarUrl = inlineAvatarDataUrl(row.inlineAvatarBase64)
        if (inlineAvatarUrl) inlineBudgetUsed += row.avatarBytes
      }
      identities.set(row.userId, {
        userId: row.userId,
        nickname: row.nickname ?? persisted?.nickname ?? null,
        nicknameRevision: row.nicknameRevision ?? persisted?.nicknameRevision ?? null,
        defaultAvatar: row.defaultAvatar ?? persisted?.defaultAvatar ?? null,
        avatarImageId: row.avatarImageId,
        inlineAvatarUrl,
      })
    }
  }

  const refreshedAt = Date.now()
  return {
    topByKind,
    rankedByKind,
    rankIndexByKind,
    totalsByUser,
    identities,
    topUserIds,
    updatedAt: refreshedAt,
    expiresAt: refreshedAt + leaderboardRefreshIntervalMs,
  }
}

async function loadLeaderboardSnapshot(): Promise<CachedSnapshot> {
  if (isLoopbackDatabase()) {
    return fetchLeaderboardSnapshot()
  }
  const now = Date.now()
  if (cachedSnapshot && cachedSnapshot.expiresAt > now) return cachedSnapshot
  if (pendingRefresh) return pendingRefresh
  const epoch = snapshotEpoch
  const request = fetchLeaderboardSnapshot().then((next) => {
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
  defaultAvatar: number | null
  avatarImageId: string | null
  inlineAvatarUrl?: string | null
  author: boolean
}): ChatProfile {
  const base = presentChatProfile(row.userId, {
    nickname: row.nickname,
    nicknameRevision: row.nicknameRevision,
    defaultAvatar: row.defaultAvatar,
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
      avatarUrl: row.inlineAvatarUrl || `${siteConfig.api.chatAvatar(row.avatarImageId)}&scope=leaderboard`,
    }
  }
  return base
}

async function readOwnIdentityAndTotals(user: VerifiedUser, hasSnapshotTotals: boolean): Promise<{
  identity: StoredIdentity
  totals: LeaderboardRawTotals | null
}> {
  const author = isSiteAuthor(user)
  const [row] = await query<{
    nickname: string | null
    nicknameRevision: string | null
    defaultAvatar: number | null
    avatarImageId: string | null
    inlineAvatarBase64: string | null
    attempts: number | null
    correct: number | null
    lastActiveMs: number | null
  }>(`
    SELECT
      p.nickname,
      p.nickname_revision::text AS "nicknameRevision",
      p.default_avatar AS "defaultAvatar",
      a.id::text AS "avatarImageId",
      CASE WHEN a.image IS NOT NULL AND octet_length(a.image) <= $3
        THEN encode(a.image, 'base64')
      END AS "inlineAvatarBase64",
      CASE WHEN $2::boolean THEN NULL ELSE t.attempts END AS attempts,
      CASE WHEN $2::boolean THEN NULL ELSE t.correct END AS correct,
      CASE WHEN $2::boolean THEN NULL ELSE t.last_active_ms END AS "lastActiveMs"
    FROM (SELECT $1::text AS user_id) u
    LEFT JOIN chat_profiles p ON p.user_id = u.user_id
    LEFT JOIN chat_avatars a ON a.user_id = u.user_id
    LEFT JOIN LATERAL (
      SELECT
        COALESCE(SUM(attempt_count), 0)::integer AS attempts,
        COALESCE(SUM(correct_count), 0)::integer AS correct,
        EXTRACT(EPOCH FROM MAX(updated_at))::double precision * 1000 AS last_active_ms
      FROM question_progress
      WHERE user_id = u.user_id AND attempt_count > 0
    ) t ON NOT $2::boolean
  `, [user.id, hasSnapshotTotals, maxInlineAvatarBytes])

  let nickname = row?.nickname ?? null
  let nicknameRevision = row?.nicknameRevision ?? null
  let defaultAvatar = row?.defaultAvatar ?? null
  if (!author && nickname === null) {
    const ensured = await ensureChatProfile(user.id)
    nickname = ensured.nickname
    nicknameRevision = ensured.nicknameRevision
    defaultAvatar = ensured.defaultAvatar
  }

  const identity: StoredIdentity = {
    userId: user.id,
    nickname,
    nicknameRevision,
    defaultAvatar,
    avatarImageId: row?.avatarImageId ?? null,
    inlineAvatarUrl: inlineAvatarDataUrl(row?.inlineAvatarBase64),
  }
  const totals: LeaderboardRawTotals | null = !hasSnapshotTotals && row && (row.attempts ?? 0) > 0
    ? {
      userId: user.id,
      attempts: row.attempts ?? 0,
      correct: row.correct ?? 0,
      lastActiveMs: row.lastActiveMs ?? Date.now(),
      author,
    }
    : null
  return { identity, totals }
}

function estimateRankAgainstSnapshot(
  kind: LeaderboardKind,
  ranked: readonly LeaderboardRawTotals[],
  candidate: LeaderboardRawTotals,
): number | null {
  if (kind === 'attempts' && candidate.attempts <= 0) return null
  if (kind === 'correct' && candidate.correct <= 0) return null
  if (kind === 'accuracy' && candidate.attempts < leaderboardAccuracyMinAttempts) return null
  let higher = 0
  for (const row of ranked) {
    if (row.userId === candidate.userId) continue
    if (compareLeaderboardTotals(kind, row, candidate) < 0) higher += 1
  }
  return higher + 1
}

export async function studyLeaderboard(user: VerifiedUser): Promise<LeaderboardResponse> {
  const snapshot = await loadLeaderboardSnapshot()
  const author = isSiteAuthor(user)
  const snapshotTotals = snapshot.totalsByUser.get(user.id) ?? null
  const cachedIdentity = snapshot.identities.get(user.id)

  let ownIdentity = cachedIdentity
  let ownTotals = snapshotTotals
  if (!ownIdentity || !ownTotals) {
    const fetched = await readOwnIdentityAndTotals(user, ownTotals !== null)
    ownIdentity ??= fetched.identity
    ownTotals ??= fetched.totals
    if (!isLoopbackDatabase() && !cachedIdentity && snapshot.identities.size < 500) {
      snapshot.identities.set(user.id, fetched.identity)
    }
  }

  const ownProfile = presentLeaderboardProfile({
    userId: user.id,
    nickname: ownIdentity.nickname,
    nicknameRevision: ownIdentity.nicknameRevision,
    defaultAvatar: ownIdentity.defaultAvatar,
    avatarImageId: ownIdentity.avatarImageId,
    inlineAvatarUrl: ownIdentity.inlineAvatarUrl,
    author,
  })
  const ownAttempts = ownTotals?.attempts ?? 0
  const ownCorrect = ownTotals?.correct ?? 0
  const ownAccuracy = computeAccuracyPercent(ownCorrect, ownAttempts)

  const boards = {} as Record<LeaderboardKind, LeaderboardBoard>
  for (const kind of leaderboardKinds) {
    const entries: LeaderboardEntry[] = snapshot.topByKind[kind].map((row) => {
      const identity = snapshot.identities.get(row.userId)
      return {
        ...presentLeaderboardProfile({
          userId: row.userId,
          nickname: identity?.nickname ?? null,
          nicknameRevision: identity?.nicknameRevision ?? null,
          defaultAvatar: identity?.defaultAvatar ?? null,
          avatarImageId: identity?.avatarImageId ?? null,
          inlineAvatarUrl: identity?.inlineAvatarUrl ?? null,
          author: row.author,
        }),
        rank: row.rank,
        attempts: row.attempts,
        correct: row.correct,
        accuracy: computeAccuracyPercent(row.correct, row.attempts) ?? 0,
        mine: row.userId === user.id,
      }
    })

    const indexedRank = snapshot.rankIndexByKind[kind].get(user.id) ?? null
    const realRank = indexedRank ?? (ownTotals ? estimateRankAgainstSnapshot(kind, snapshot.rankedByKind[kind], ownTotals) : null)
    const me: LeaderboardMe = {
      ...ownProfile,
      attempts: ownAttempts,
      correct: ownCorrect,
      accuracy: ownAccuracy,
      rank: realRank === null ? null : displayLeaderboardRank(realRank, leaderboardTopLimit),
    }

    boards[kind] = { entries, me }
  }

  return {
    entries: boards.attempts.entries,
    me: boards.attempts.me,
    boards,
    topCount: leaderboardTopLimit,
    accuracyMinAttempts: leaderboardAccuracyMinAttempts,
    updatedAt: new Date(snapshot.updatedAt).toISOString(),
    nextRefreshAt: new Date(snapshot.expiresAt).toISOString(),
    refreshIntervalMs: leaderboardRefreshIntervalMs,
  }
}
