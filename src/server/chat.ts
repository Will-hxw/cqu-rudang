import 'server-only'
import { createHash, createHmac } from 'node:crypto'
import { authorEmail, isSiteAuthor, type VerifiedUser } from '@/features/auth/server'
import { broadcastImage } from '@/features/chat/announcement-format'
import {
  adjectives,
  avatarsPerCharacter,
  characterGroups,
  fallbackPrefixes,
  isReservedNickname,
  nicknameSeedPrefix,
  totalDefaultAvatars,
} from '@/features/chat/profile-defaults'
import {
  allMembersMention,
  announcementBodyLimit,
  announcementTitleLimit,
  authorNickname,
  chatPageSize,
  messageLimit,
  nicknameLimit,
  publicAuthorNickname,
  publicHumanAuthorNickname,
  type ChatAnnouncement,
  type ChatAuthor,
  type ChatMentionNotice,
  type ChatMessage,
  type ChatPage,
  type ChatProfile,
  type ChatRoom,
  type ChatUpdates,
} from '@/features/chat/types'
import { publicAuthorAvatar, publicHumanAuthorAvatar } from '@/ui-images'
import { isLoopbackDatabase, query } from './db'
import { HttpError, uuid } from './http'

export const chatProfileDefaults = {
  adjectives,
  characterGroups,
  seedPrefix: nicknameSeedPrefix,
  avatarsPerCharacter,
  totalDefaultAvatars,
}

export function chatAuthorKey(user: string) {
  const secret = process.env.NEON_AUTH_COOKIE_SECRET
  if (!secret) throw new Error('Missing chat identity secret')
  return createHmac('sha256', secret).update('eqb/chat-author:').update(user).digest('base64url')
}

function chatAiAuthorKey(user: string) {
  const secret = process.env.NEON_AUTH_COOKIE_SECRET
  if (!secret) throw new Error('Missing chat identity secret')
  return createHmac('sha256', secret).update('eqb/chat-ai-author:').update(user).digest('base64url')
}

type StoredAuthor = Omit<ChatAuthor, 'authorKey' | 'author'> & { authorUserId: string; author: boolean | null }
type StoredMessage = Omit<ChatMessage, 'authorKey' | 'author' | 'aiReplyTo' | 'avatarImageId' | 'avatarUrl' | 'clientId' | 'mentionAll' | 'mentionedMe'> & StoredAuthor & {
  avatarImageId: string | null
  aiReplyTo: string | null
  clientId: string | null
  mentionAll?: boolean | null
  mentionedMe?: boolean | null
}
type StoredAnnouncement = {
  id: string
  title: string
  body: string
  publishedByAi: boolean
  createdAt: string
}

export const authorIdSql = 'SELECT id::text FROM neon_auth."user" WHERE "emailVerified" AND email ='

export const mentionAllPattern = /(?<![A-Za-z0-9_.@])@全体成员(?![A-Za-z0-9_@])/u
const humanAuthorMentionPattern = /(?<![A-Za-z0-9_.@])@(?:(?:Hua[ \t]+Xiaowei|Xiaowei[ \t]+Hua)(?:[（(]作者[）)])?|作者|站长)(?![A-Za-z0-9_@])/i

export function hasMentionAllToken(text: string) {
  return mentionAllPattern.test(text)
}

function presentAuthor<T extends StoredAuthor>({ authorUserId, author, ...details }: T) {
  return { ...details, authorKey: chatAuthorKey(authorUserId),
    ...(author ? { author: true, nickname: publicHumanAuthorNickname } : {}) }
}

function avatarImage(avatarImageId: string | null) {
  return avatarImageId ? { avatarImageId } : {}
}

function presentAnnouncement(row: StoredAnnouncement | null | undefined): ChatAnnouncement | null {
  if (!row) return null
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    publishedByAi: Boolean(row.publishedByAi),
    createdAt: new Date(row.createdAt).toISOString(),
    avatarUrl: publicAuthorAvatar,
  }
}

function presentMessage({ avatarImageId, aiReplyTo, clientId, mentionAll, mentionedMe, ...message }: StoredMessage): ChatMessage {
  const mentionFlags = {
    ...(mentionAll ? { mentionAll: true } : {}),
    ...(mentionedMe ? { mentionedMe: true } : {}),
  }
  if (message.author) {
    const { authorUserId, author: _author, ...details } = message
    void _author
    if (aiReplyTo) {
      return {
        ...details,
        ...broadcastImage({ id: message.id, body: message.body, author: message.author, aiReplyTo }),
        authorKey: chatAiAuthorKey(authorUserId),
        author: true,
        nickname: publicAuthorNickname,
        avatarUrl: publicAuthorAvatar,
        aiReplyTo,
        ...mentionFlags,
        ...(clientId ? { clientId } : {}),
      }
    }
    return {
      ...details,
      authorKey: chatAuthorKey(authorUserId),
      author: true,
      nickname: publicHumanAuthorNickname,
      avatarUrl: publicHumanAuthorAvatar,
      ...mentionFlags,
      ...(clientId ? { clientId } : {}),
    }
  }
  return {
    ...presentAuthor(message),
    ...avatarImage(avatarImageId),
    ...(aiReplyTo ? { aiReplyTo } : {}),
    ...mentionFlags,
    ...(clientId ? { clientId } : {}),
  }
}

function candidateDefaultProfile(user: string, attempt = 0): { nickname: string; avatar: number } {
  const seed = createHash('sha256')
    .update(nicknameSeedPrefix)
    .update(user)
    .update(attempt > 0 ? `:${attempt}` : '')
    .digest()
  const avatar = seed.readUInt32BE(0) % totalDefaultAvatars
  const group = characterGroups[Math.floor(avatar / avatarsPerCharacter)] ?? characterGroups[0]
  const adjective = adjectives[seed.readUInt32BE(4) % adjectives.length]
  const variant = group.variants[seed.readUInt32BE(8) % group.variants.length]
  if (attempt < 24) {
    return { nickname: `${adjective}${variant}`, avatar }
  }
  if (attempt < 56) {
    const prefix = fallbackPrefixes[seed.readUInt32BE(12) % fallbackPrefixes.length]
    const combined = `${prefix}${adjective}${variant}`
    return { nickname: combined.slice(0, nicknameLimit), avatar }
  }
  const suffix = seed.toString('hex').slice(0, 4)
  return { nickname: `${adjective}${variant}${suffix}`.slice(0, nicknameLimit), avatar }
}

function defaultProfile(user: string): ChatProfile {
  const { nickname, avatar } = candidateDefaultProfile(user, 0)
  return { authorKey: chatAuthorKey(user), nickname, avatar, nicknameRevision: '0' }
}

export function presentChatProfile(user: string, stored: {
  nickname?: string | null
  nicknameRevision?: string | null
  defaultAvatar?: number | null
  avatarImageId: string | null
}, author = false): ChatProfile {
  const profile = defaultProfile(user)
  const avatar = typeof stored.defaultAvatar === 'number'
    && Number.isInteger(stored.defaultAvatar)
    && stored.defaultAvatar >= 0
    && stored.defaultAvatar < totalDefaultAvatars
    ? stored.defaultAvatar
    : profile.avatar
  return {
    ...profile,
    avatar,
    nickname: author ? authorNickname : stored.nickname ?? profile.nickname,
    nicknameRevision: stored.nicknameRevision ?? profile.nicknameRevision,
    ...avatarImage(stored.avatarImageId),
    ...(author ? { author: true } : {}),
  }
}

type PersistedChatIdentity = {
  userId: string
  nickname: string
  nicknameRevision: string
  defaultAvatar: number | null
}

async function allocateUniqueDefaultProfile(userId: string): Promise<PersistedChatIdentity> {
  for (let attempt = 0; attempt < 80; attempt++) {
    const candidate = candidateDefaultProfile(userId, attempt)
    const [inserted] = await query<PersistedChatIdentity>(`
      INSERT INTO chat_profiles (user_id, nickname, nickname_revision, default_avatar)
      VALUES ($1, $2, 0, $3)
      ON CONFLICT DO NOTHING
      RETURNING user_id AS "userId", nickname, nickname_revision::text AS "nicknameRevision", default_avatar AS "defaultAvatar"
    `, [userId, candidate.nickname, candidate.avatar])
    if (inserted) return inserted
    const [existing] = await query<PersistedChatIdentity>(`
      SELECT user_id AS "userId", nickname, nickname_revision::text AS "nicknameRevision", default_avatar AS "defaultAvatar"
      FROM chat_profiles WHERE user_id = $1
    `, [userId])
    if (existing) return existing
  }
  throw new HttpError(500, '暂时无法分配默认昵称，请重试。')
}

export async function ensureChatProfile(userId: string): Promise<PersistedChatIdentity> {
  const [existing] = await query<PersistedChatIdentity>(`
    SELECT user_id AS "userId", nickname, nickname_revision::text AS "nicknameRevision", default_avatar AS "defaultAvatar"
    FROM chat_profiles WHERE user_id = $1
  `, [userId])
  if (existing) return existing
  await query('INSERT INTO profiles (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [userId])
  return allocateUniqueDefaultProfile(userId)
}

export async function ensureChatProfiles(userIds: readonly string[]): Promise<Map<string, PersistedChatIdentity>> {
  const uniqueIds = [...new Set(userIds.filter(Boolean))]
  const result = new Map<string, PersistedChatIdentity>()
  if (uniqueIds.length === 0) return result

  const existingRows = await query<PersistedChatIdentity>(`
    SELECT user_id AS "userId", nickname, nickname_revision::text AS "nicknameRevision", default_avatar AS "defaultAvatar"
    FROM chat_profiles WHERE user_id = ANY($1::text[])
  `, [uniqueIds])
  for (const row of existingRows) result.set(row.userId, row)

  const missing = uniqueIds.filter((id) => !result.has(id))
  if (missing.length === 0) return result

  await query('INSERT INTO profiles (user_id) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING', [missing])
  for (const userId of missing) {
    result.set(userId, await allocateUniqueDefaultProfile(userId))
  }
  return result
}

export function readChatText(value: unknown, limit: number, label: string, multiline: boolean) {
  const text = typeof value === 'string' ? value.replaceAll('\r\n', '\n').trim() : ''
  const controls = multiline
    ? /[\x00-\x08\x0b-\x1f\x7f\u00ad\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff\ud800-\udfff]/u
    : /[\x00-\x1f\x7f\u00ad\u200b-\u200f\u2028-\u202e\u2060\u2066-\u2069\ufeff\ud800-\udfff]/u
  if (!text || text.length > limit || controls.test(text)) {
    throw new HttpError(400, `${label}需为 1 至 ${limit} 字的有效文本。`)
  }
  return text
}

type RawPublicMessage = Omit<StoredMessage, 'mine' | 'mentionedMe'> & {
  mentionedUserIds?: string[] | null
}

type PublicChatSnapshot = {
  tail: RawPublicMessage[]
  hasMoreBeforeTail: boolean
  latestMessageId: bigint
  oldestCachedMessageId: bigint | null
  latestNicknameRevision: bigint
  latestAnnouncement: ChatAnnouncement | null
  expiresAt: number
}

const PUBLIC_CHAT_CACHE_TTL_MS = 2500
let publicChatSnapshot: PublicChatSnapshot | null = null
let publicChatRefresh: Promise<PublicChatSnapshot> | null = null
let publicChatEpoch = 0

export function invalidatePublicChatCache() {
  publicChatEpoch += 1
  publicChatSnapshot = null
  publicChatRefresh = null
}

function projectPublicMessage(raw: RawPublicMessage, viewerId: string): ChatMessage {
  const mine = raw.authorUserId === viewerId && !raw.aiReplyTo
  const mentionedIds = raw.mentionedUserIds ?? []
  const mentionedMe = !mine && (Boolean(raw.mentionAll) || mentionedIds.includes(viewerId))
  const { mentionedUserIds: _omit, ...rest } = raw
  void _omit
  return presentMessage({
    ...rest,
    sentAt: new Date(raw.sentAt).toISOString(),
    mine,
    mentionedMe,
    clientId: mine ? raw.clientId : null,
  })
}

async function loadPublicChatSnapshot(): Promise<PublicChatSnapshot | null> {
  if (isLoopbackDatabase()) return null
  if (publicChatSnapshot && publicChatSnapshot.expiresAt > Date.now()) return publicChatSnapshot
  if (publicChatRefresh) return publicChatRefresh
  const epoch = publicChatEpoch
  const request = (async () => {
    const [row] = await query<{
      messages: RawPublicMessage[]
      nicknameCursor: string
      latestAnnouncement: StoredAnnouncement | null
    }>(`
      WITH author_account AS (${authorIdSql} $1), recent AS (
        SELECT m.id::text AS id, m.user_id AS "authorUserId", COALESCE(p.nickname, m.nickname) AS nickname,
          COALESCE(p.nickname_revision, 0)::text AS "nicknameRevision",
          COALESCE(p.default_avatar, m.avatar) AS avatar, a.id AS "avatarImageId", m.body,
          m.sent_at AS "sentAt", m.ai_reply_to::text AS "aiReplyTo", m.client_id::text AS "clientId",
          m.mention_all AS "mentionAll",
          COALESCE((SELECT array_agg(cm.mentioned_user_id) FROM chat_message_mentions cm WHERE cm.message_id = m.id), '{}'::text[]) AS "mentionedUserIds",
          (m.user_id = (SELECT id FROM author_account)) AS author
        FROM chat_messages m
        LEFT JOIN chat_profiles p ON p.user_id = m.user_id
        LEFT JOIN chat_avatars a ON a.user_id = m.user_id
        ORDER BY m.id DESC LIMIT ${chatPageSize + 1}
      )
      SELECT (SELECT coalesce(jsonb_agg(recent ORDER BY recent.id::bigint ASC), '[]') FROM recent) AS messages,
        (SELECT COALESCE(max(nickname_revision), 0)::text FROM chat_profiles WHERE nickname_revision > 0) AS "nicknameCursor",
        (SELECT jsonb_build_object(
          'id', ann.id::text, 'title', ann.title, 'body', ann.body,
          'publishedByAi', ann.published_by_ai, 'createdAt', ann.created_at
        ) FROM chat_announcements ann ORDER BY ann.id DESC LIMIT 1) AS "latestAnnouncement"
    `, [authorEmail])
    const all = row?.messages ?? []
    const hasMoreBeforeTail = all.length > chatPageSize
    const tail = hasMoreBeforeTail ? all.slice(all.length - chatPageSize) : all
    const snapshot: PublicChatSnapshot = {
      tail,
      hasMoreBeforeTail,
      latestMessageId: tail.length ? BigInt(tail.at(-1)!.id) : 0n,
      oldestCachedMessageId: tail.length ? BigInt(tail[0].id) : null,
      latestNicknameRevision: BigInt(row?.nicknameCursor ?? '0'),
      latestAnnouncement: presentAnnouncement(row?.latestAnnouncement),
      expiresAt: Date.now() + PUBLIC_CHAT_CACHE_TTL_MS,
    }
    if (epoch === publicChatEpoch) publicChatSnapshot = snapshot
    return snapshot
  })().finally(() => {
    if (publicChatRefresh === request) publicChatRefresh = null
  })
  publicChatRefresh = request
  return request
}

export async function recordChatMentions(
  messageId: string,
  senderUserId: string,
  body: string,
  options: { canMentionAll: boolean; forceMentionAll?: boolean; isAi?: boolean },
): Promise<{ mentionAll: boolean; mentionedUserIds: string[] }> {
  const mentionAll = options.canMentionAll && (Boolean(options.forceMentionAll) || hasMentionAllToken(body))
  if (mentionAll) {
    await query('UPDATE chat_messages SET mention_all = true WHERE id = $1', [messageId])
  }
  const mentioned = new Set<string>()
  if (body.includes('@')) {
    const rows = await query<{ userId: string }>(`
      SELECT user_id AS "userId", nickname
      FROM chat_profiles
      WHERE strpos($1, '@' || nickname) > 0
      ORDER BY length(nickname) DESC
      LIMIT 30
    `, [body])
    for (const row of rows) {
      if (!options.isAi && row.userId === senderUserId) continue
      mentioned.add(row.userId)
    }
    if (humanAuthorMentionPattern.test(body)) {
      const [author] = await query<{ id: string }>(`${authorIdSql} $1`, [authorEmail])
      if (author && (options.isAi || author.id !== senderUserId)) {
        mentioned.add(author.id)
      }
    }
  }
  const mentionedUserIds = [...mentioned]
  if (mentionedUserIds.length > 0) {
    await query(`
      INSERT INTO chat_message_mentions (message_id, mentioned_user_id)
      SELECT $1::bigint, p.user_id
      FROM unnest($2::text[]) u(id)
      JOIN profiles p ON p.user_id = u.id
      ON CONFLICT DO NOTHING
    `, [messageId, mentionedUserIds])
  }
  if (mentionAll || mentionedUserIds.length > 0) invalidatePublicChatCache()
  return { mentionAll, mentionedUserIds }
}

export async function readUserChatProfile(user: VerifiedUser): Promise<ChatProfile> {
  const author = isSiteAuthor(user)
  const [row] = await query<{
    nickname: string | null
    nicknameRevision: string | null
    defaultAvatar: number | null
    avatarImageId: string | null
  }>(`
    SELECT p.nickname, p.nickname_revision::text AS "nicknameRevision",
      p.default_avatar AS "defaultAvatar", a.id::text AS "avatarImageId"
    FROM (SELECT $1::text AS id) viewer
    LEFT JOIN chat_profiles p ON p.user_id = viewer.id
    LEFT JOIN chat_avatars a ON a.user_id = viewer.id
  `, [user.id])
  let nickname = row?.nickname ?? null
  let nicknameRevision = row?.nicknameRevision ?? null
  let defaultAvatar = row?.defaultAvatar ?? null
  if (!author && nickname === null) {
    const ensured = await ensureChatProfile(user.id)
    nickname = ensured.nickname
    nicknameRevision = ensured.nicknameRevision
    defaultAvatar = ensured.defaultAvatar
  }
  const profile = presentChatProfile(user.id, {
    nickname,
    nicknameRevision,
    defaultAvatar,
    avatarImageId: author ? null : row?.avatarImageId ?? null,
  }, author)
  return author
    ? { ...profile, nickname: publicHumanAuthorNickname, avatarUrl: publicHumanAuthorAvatar }
    : profile
}

export async function saveUserUploadedAvatar(user: VerifiedUser, image: Buffer): Promise<ChatProfile> {
  const ensured = isSiteAuthor(user) ? null : await ensureChatProfile(user.id)
  if (!ensured) await query('INSERT INTO profiles (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [user.id])
  const [row] = await query<{
    avatarImageId: string
    nickname: string | null
    nicknameRevision: string | null
    defaultAvatar: number | null
  }>(`
    WITH saved AS (
      INSERT INTO chat_avatars (user_id, id, image)
      VALUES ($1, gen_random_uuid(), $2)
      ON CONFLICT (user_id) DO UPDATE SET id = gen_random_uuid(), image = EXCLUDED.image
      RETURNING id::text AS avatar_image_id
    )
    SELECT saved.avatar_image_id AS "avatarImageId",
      p.nickname, p.nickname_revision::text AS "nicknameRevision", p.default_avatar AS "defaultAvatar"
    FROM saved
    LEFT JOIN chat_profiles p ON p.user_id = $1
  `, [user.id, image])
  invalidatePublicChatCache()
  return presentChatProfile(user.id, {
    nickname: row?.nickname ?? ensured?.nickname,
    nicknameRevision: row?.nicknameRevision ?? ensured?.nicknameRevision,
    defaultAvatar: row?.defaultAvatar ?? ensured?.defaultAvatar,
    avatarImageId: row?.avatarImageId ?? null,
  })
}

export async function resetUserUploadedAvatar(user: VerifiedUser): Promise<ChatProfile> {
  await query('DELETE FROM chat_avatars WHERE user_id = $1', [user.id])
  invalidatePublicChatCache()
  return readUserChatProfile(user)
}

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const candidate = error as { code?: unknown; cause?: { code?: unknown } }
  return candidate.code === '23505' || candidate.cause?.code === '23505'
}

export async function saveChatNickname(user: string, value: unknown): Promise<ChatProfile> {
  const nickname = readChatText(value, nicknameLimit, '昵称', false)
  if (isReservedNickname(nickname)) {
    throw new HttpError(400, '这是站点专用昵称，请换一个。')
  }
  await query('INSERT INTO profiles (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [user])
  const fallbackAvatar = candidateDefaultProfile(user, 0).avatar
  try {
    const [saved] = await query<{
      taken: boolean
      nicknameRevision: string | null
      defaultAvatar: number | null
      avatarImageId: string | null
    }>(`
      WITH locked AS MATERIALIZED (SELECT pg_advisory_xact_lock(hashtext('eqb/chat-nicknames'))),
      conflict AS (
        SELECT EXISTS (
          SELECT 1 FROM chat_profiles, locked
          WHERE normalize_chat_nickname(nickname) = normalize_chat_nickname($2)
            AND user_id <> $1
        ) AS taken
      ),
      upserted AS (
        INSERT INTO chat_profiles (user_id, nickname, nickname_revision, default_avatar)
        SELECT $1, $2, nextval('chat_nickname_revision'), $3
        FROM conflict WHERE NOT taken
        ON CONFLICT (user_id) DO UPDATE SET
          nickname = EXCLUDED.nickname,
          nickname_revision = EXCLUDED.nickname_revision,
          default_avatar = COALESCE(chat_profiles.default_avatar, EXCLUDED.default_avatar)
        RETURNING nickname_revision::text AS "nicknameRevision", default_avatar AS "defaultAvatar"
      )
      SELECT
        c.taken,
        u."nicknameRevision",
        u."defaultAvatar",
        (SELECT id::text FROM chat_avatars WHERE user_id = $1) AS "avatarImageId"
      FROM conflict c
      LEFT JOIN upserted u ON true
    `, [user, nickname, fallbackAvatar])

    if (!saved || saved.taken || saved.nicknameRevision === null) {
      throw new HttpError(409, '这个昵称已被其他同学使用，请换一个。')
    }
    invalidatePublicChatCache()
    return presentChatProfile(user, {
      nickname,
      nicknameRevision: saved.nicknameRevision,
      defaultAvatar: saved.defaultAvatar,
      avatarImageId: saved.avatarImageId,
    })
  } catch (error) {
    if (error instanceof HttpError) throw error
    if (isUniqueViolation(error)) {
      throw new HttpError(409, '这个昵称已被其他同学使用，请换一个。')
    }
    throw error
  }
}

const messageFields = `m.id::text AS id, m.user_id AS "authorUserId", COALESCE(p.nickname, m.nickname) AS nickname,
  COALESCE(p.nickname_revision, 0)::text AS "nicknameRevision",
  COALESCE(p.default_avatar, m.avatar) AS avatar, a.id AS "avatarImageId", m.body,
  m.sent_at AS "sentAt", (m.user_id = $1 AND m.ai_reply_to IS NULL) AS mine, m.ai_reply_to::text AS "aiReplyTo",
  m.mention_all AS "mentionAll",
  (
    NOT (m.user_id = $1 AND m.ai_reply_to IS NULL)
    AND (
      m.mention_all
      OR EXISTS (
        SELECT 1 FROM chat_message_mentions cm
        WHERE cm.message_id = m.id AND cm.mentioned_user_id = $1
      )
    )
  ) AS "mentionedMe",
  CASE WHEN m.user_id = $1 AND m.ai_reply_to IS NULL THEN m.client_id::text END AS "clientId"`

export function validChatCursor(value: string) {
  return /^(?:0|[1-9][0-9]{0,18})$/.test(value) && BigInt(value) <= 9223372036854775807n
}

function unreadAfter(cursor: string) {
  return `EXISTS (SELECT 1 FROM chat_messages WHERE id > ${cursor} AND user_id <> $1)`
}

export const sharedChatUnreadSql = unreadAfter('coalesce((SELECT last_read_id FROM chat_reads WHERE user_id = $1), 0)')

export const sharedChatMentionUnreadSql = `EXISTS (
  SELECT 1 FROM chat_messages m
  WHERE m.id > coalesce((SELECT last_read_id FROM chat_reads WHERE user_id = $1), 0)
    AND NOT (m.user_id = $1 AND m.ai_reply_to IS NULL)
    AND (
      m.mention_all
      OR EXISTS (
        SELECT 1 FROM chat_message_mentions cm
        WHERE cm.message_id = m.id AND cm.mentioned_user_id = $1
      )
    )
)`

export const sharedAnnouncementUnreadSql = `COALESCE((SELECT max(id) FROM chat_announcements), 0) > COALESCE((SELECT last_read_announcement_id FROM chat_announcement_reads WHERE user_id = $1), 0)`

export async function markSharedChatRead(userId: string, through: unknown) {
  if (typeof through !== 'string' || through === '0' || !validChatCursor(through)) {
    throw new HttpError(400, '消息位置无效。')
  }
  const [result] = await query<{ unread: boolean }>(`
    WITH viewed AS (SELECT id FROM chat_messages WHERE id = $2 AND (user_id <> $1 OR ai_reply_to IS NOT NULL)),
    profile AS (INSERT INTO profiles (user_id) SELECT $1 FROM viewed ON CONFLICT DO NOTHING),
    read_chat AS (
      INSERT INTO chat_reads (user_id, last_read_id) SELECT $1, id FROM viewed
      ON CONFLICT (user_id) DO UPDATE SET last_read_id = greatest(chat_reads.last_read_id, EXCLUDED.last_read_id)
      RETURNING last_read_id
    )
    SELECT ${unreadAfter('last_read_id')} AS unread FROM read_chat
  `, [userId, through])
  if (!result) throw new HttpError(404, '消息不存在。')
  return result
}

export async function listChatAnnouncements(userId: string) {
  const [row] = await query<{
    announcements: StoredAnnouncement[]
    lastReadAnnouncementId: string
  }>(`
    SELECT
      COALESCE((
        SELECT jsonb_agg(item ORDER BY item.id::bigint DESC)
        FROM (
          SELECT id::text AS id, title, body, published_by_ai AS "publishedByAi", created_at AS "createdAt"
          FROM chat_announcements
          ORDER BY id DESC LIMIT 10
        ) item
      ), '[]'::jsonb) AS announcements,
      COALESCE((SELECT last_read_announcement_id FROM chat_announcement_reads WHERE user_id = $1), 0)::text AS "lastReadAnnouncementId"
  `, [userId])
  const announcements = (row?.announcements ?? []).map((item) => presentAnnouncement(item)!).filter(Boolean)
  const lastReadAnnouncementId = row?.lastReadAnnouncementId ?? '0'
  const latestId = announcements[0]?.id ?? '0'
  return {
    announcements,
    lastReadAnnouncementId,
    announcementUnread: BigInt(latestId) > BigInt(lastReadAnnouncementId),
  }
}

export async function getLatestAnnouncement(): Promise<ChatAnnouncement | null> {
  const [row] = await query<StoredAnnouncement>(`
    SELECT id::text AS id, title, body, published_by_ai AS "publishedByAi", created_at AS "createdAt"
    FROM chat_announcements
    ORDER BY id DESC LIMIT 1
  `)
  return presentAnnouncement(row)
}

export async function markAnnouncementRead(userId: string, through: unknown) {
  if (typeof through !== 'string' || through === '0' || !validChatCursor(through)) {
    throw new HttpError(400, '公告编号无效。')
  }
  const [result] = await query<{ announcementUnread: boolean; lastReadAnnouncementId: string }>(`
    WITH target AS (SELECT id FROM chat_announcements WHERE id = $2),
    profile AS (INSERT INTO profiles (user_id) SELECT $1 FROM target ON CONFLICT DO NOTHING),
    saved AS (
      INSERT INTO chat_announcement_reads (user_id, last_read_announcement_id)
      SELECT $1, id FROM target
      ON CONFLICT (user_id) DO UPDATE SET last_read_announcement_id = greatest(chat_announcement_reads.last_read_announcement_id, EXCLUDED.last_read_announcement_id)
      RETURNING last_read_announcement_id
    )
    SELECT
      (COALESCE((SELECT max(id) FROM chat_announcements), 0) > saved.last_read_announcement_id) AS "announcementUnread",
      saved.last_read_announcement_id::text AS "lastReadAnnouncementId"
    FROM saved
  `, [userId, through])
  if (!result) throw new HttpError(404, '公告不存在。')
  return result
}

export async function createAiAnnouncement(titleRaw: unknown, bodyRaw: unknown): Promise<ChatAnnouncement> {
  const title = readChatText(titleRaw, announcementTitleLimit, '公告标题', false)
  const body = readChatText(bodyRaw, announcementBodyLimit, '公告内容', true)
  const [row] = await query<StoredAnnouncement>(`
    INSERT INTO chat_announcements (title, body, published_by_ai)
    VALUES ($1, $2, true)
    RETURNING id::text AS id, title, body, published_by_ai AS "publishedByAi", created_at AS "createdAt"
  `, [title, body])
  invalidatePublicChatCache()
  return presentAnnouncement(row)!
}

export async function deleteChatAnnouncement(idRaw: unknown) {
  if (typeof idRaw !== 'string' || idRaw === '0' || !validChatCursor(idRaw)) {
    throw new HttpError(400, '公告编号无效。')
  }
  const rows = await query<{ id: string }>('DELETE FROM chat_announcements WHERE id = $1 RETURNING id::text AS id', [idRaw])
  if (!rows.length) throw new HttpError(404, '公告不存在。')
  invalidatePublicChatCache()
  return { deleted: true, id: rows[0].id }
}

export async function postAiPublicBroadcast(bodyRaw: string, mentionAll = true): Promise<ChatMessage | null> {
  const trimmed = bodyRaw.trim()
  if (!trimmed) return null
  const finalBody = mentionAll && !hasMentionAllToken(trimmed)
    ? `${allMembersMention} ${trimmed}`.slice(0, messageLimit)
    : trimmed.slice(0, messageLimit)
  const [author] = await query<{ id: string }>(`${authorIdSql} $1`, [authorEmail])
  if (!author) return null
  const avatar = presentChatProfile(author.id, { avatarImageId: null }, true).avatar
  const [inserted] = await query<StoredMessage>(`
    WITH locked AS MATERIALIZED (SELECT pg_advisory_xact_lock(hashtext('eqb/chat-room'))),
    profile AS (
      INSERT INTO profiles (user_id) SELECT $1 FROM locked
      ON CONFLICT DO NOTHING RETURNING user_id
    ),
    saved AS (
      INSERT INTO chat_messages (user_id, client_id, nickname, avatar, body, ai_reply_to, mention_all)
      SELECT $1, gen_random_uuid(), $2, $3, $4, NULL, $5 FROM locked
      WHERE EXISTS (SELECT 1 FROM profile) OR EXISTS (SELECT 1 FROM profiles WHERE user_id = $1)
      RETURNING *
    )
    SELECT m.id::text AS id, m.user_id AS "authorUserId", $2::text AS nickname,
      '0'::text AS "nicknameRevision", m.avatar, NULL::text AS "avatarImageId", m.body,
      m.sent_at AS "sentAt", false AS mine, '0'::text AS "aiReplyTo", m.mention_all AS "mentionAll",
      false AS "mentionedMe", NULL::text AS "clientId", true AS author
    FROM saved m
  `, [author.id, publicAuthorNickname, avatar, finalBody, mentionAll])
  if (!inserted) return null
  // Tag as AI-originated by storing a synthetic negative sentinel? Wait: chat_messages.ai_reply_to has no FK, only UNIQUE!
  // Let's keep ai_reply_to unique per broadcast using -m.id so AI broadcast always renders with AI avatar & tag!
  await query('UPDATE chat_messages SET ai_reply_to = -id WHERE id = $1 AND ai_reply_to IS NULL', [inserted.id])
  await recordChatMentions(inserted.id, author.id, finalBody, { canMentionAll: true, forceMentionAll: mentionAll, isAi: true })
  invalidatePublicChatCache()
  return presentMessage({ ...inserted, aiReplyTo: `-${inserted.id}`, sentAt: new Date(inserted.sentAt).toISOString() })
}

export async function chatRoom(user: VerifiedUser): Promise<ChatRoom> {
  const author = isSiteAuthor(user)
  const ensured = author ? null : await ensureChatProfile(user.id)
  const [room] = await query<{
    messages: StoredMessage[]
    unreadMentions: ChatMentionNotice[]
    latestAnnouncement: StoredAnnouncement | null
    lastReadAnnouncementId: string
    nickname: string | null
    nicknameRevision: string | null
    defaultAvatar: number | null
    avatarImageId: string | null
    nicknameCursor: string
  }>(`
    WITH author_account AS (${authorIdSql} $2),
    last_read AS (
      SELECT COALESCE((SELECT last_read_id FROM chat_reads WHERE user_id = $1), 0) AS id
    ),
    recent AS (
      SELECT ${messageFields}, (m.user_id = (SELECT id FROM author_account)) AS author
      FROM chat_messages m
      LEFT JOIN chat_profiles p ON p.user_id = m.user_id
      LEFT JOIN chat_avatars a ON a.user_id = m.user_id
      ORDER BY m.id DESC LIMIT ${chatPageSize + 1}
    ),
    mentions AS (
      SELECT m.id::text AS id,
        m.mention_all AS "isAll",
        CASE
          WHEN m.ai_reply_to IS NOT NULL THEN $3
          WHEN m.user_id = (SELECT id FROM author_account) THEN $4
          ELSE COALESCE(p.nickname, m.nickname)
        END AS "senderNickname"
      FROM chat_messages m
      LEFT JOIN chat_profiles p ON p.user_id = m.user_id
      WHERE m.id > (SELECT id FROM last_read)
        AND NOT (m.user_id = $1 AND m.ai_reply_to IS NULL)
        AND (
          m.mention_all
          OR EXISTS (
            SELECT 1 FROM chat_message_mentions cm
            WHERE cm.message_id = m.id AND cm.mentioned_user_id = $1
          )
        )
      ORDER BY m.id ASC
      LIMIT 20
    )
    SELECT
      (SELECT coalesce(jsonb_agg(recent ORDER BY recent.id::bigint DESC), '[]') FROM recent) AS messages,
      (SELECT coalesce(jsonb_agg(mentions ORDER BY mentions.id::bigint ASC), '[]') FROM mentions) AS "unreadMentions",
      (SELECT jsonb_build_object(
        'id', ann.id::text, 'title', ann.title, 'body', ann.body,
        'publishedByAi', ann.published_by_ai, 'createdAt', ann.created_at
      ) FROM chat_announcements ann ORDER BY ann.id DESC LIMIT 1) AS "latestAnnouncement",
      COALESCE((SELECT last_read_announcement_id FROM chat_announcement_reads WHERE user_id = $1), 0)::text AS "lastReadAnnouncementId",
      p.nickname, p.nickname_revision::text AS "nicknameRevision", p.default_avatar AS "defaultAvatar", a.id AS "avatarImageId",
      (SELECT COALESCE(max(nickname_revision), 0)::text
        FROM chat_profiles WHERE nickname_revision > 0) AS "nicknameCursor"
    FROM (SELECT $1::text AS id) viewer
    LEFT JOIN chat_profiles p ON p.user_id = viewer.id
    LEFT JOIN chat_avatars a ON a.user_id = viewer.id
  `, [user.id, authorEmail, publicAuthorNickname, publicHumanAuthorNickname])
  const messages = room.messages.slice(0, chatPageSize).reverse().map((message) => (
    presentMessage({ ...message, sentAt: new Date(message.sentAt).toISOString() })
  ))
  const profile = presentChatProfile(user.id, {
    nickname: room.nickname ?? ensured?.nickname,
    nicknameRevision: room.nicknameRevision ?? ensured?.nicknameRevision,
    defaultAvatar: room.defaultAvatar ?? ensured?.defaultAvatar,
    avatarImageId: author ? null : room.avatarImageId,
  }, author)
  const latestAnnouncement = presentAnnouncement(room.latestAnnouncement)
  const lastReadAnnouncementId = room.lastReadAnnouncementId ?? '0'
  const announcementUnread = Boolean(latestAnnouncement && BigInt(latestAnnouncement.id) > BigInt(lastReadAnnouncementId))
  return {
    messages,
    hasMore: room.messages.length > chatPageSize,
    profile: author ? { ...profile, nickname: publicHumanAuthorNickname, avatarUrl: publicHumanAuthorAvatar } : profile,
    nicknameCursor: room.nicknameCursor,
    unreadMentions: room.unreadMentions ?? [],
    latestAnnouncement,
    announcementUnread,
    lastReadAnnouncementId,
  }
}

export function chatCursor(params: URLSearchParams) {
  const cursors = [...params.getAll('before'), ...params.getAll('after')]
  const cursor = cursors[0]
  const forward = params.has('after')
  if (cursors.length > 1 || (cursor !== undefined && (!validChatCursor(cursor) || (!forward && cursor === '0')))) {
    throw new HttpError(400, '消息位置无效。')
  }
  return { cursor, forward }
}

export async function chatMessagesAround(user: string, targetId: string): Promise<ChatPage> {
  if (!validChatCursor(targetId) || targetId === '0') {
    throw new HttpError(400, '目标消息无效。')
  }
  const rows = await query<StoredMessage>(`
    WITH author_account AS (${authorIdSql} $2),
    older AS (
      SELECT ${messageFields}, (m.user_id = (SELECT id FROM author_account)) AS author
      FROM chat_messages m
      LEFT JOIN chat_profiles p ON p.user_id = m.user_id
      LEFT JOIN chat_avatars a ON a.user_id = m.user_id
      WHERE m.id <= $3
      ORDER BY m.id DESC
      LIMIT 16
    ),
    newer AS (
      SELECT ${messageFields}, (m.user_id = (SELECT id FROM author_account)) AS author
      FROM chat_messages m
      LEFT JOIN chat_profiles p ON p.user_id = m.user_id
      LEFT JOIN chat_avatars a ON a.user_id = m.user_id
      WHERE m.id > $3
      ORDER BY m.id ASC
      LIMIT 25
    )
    SELECT * FROM (SELECT * FROM older UNION ALL SELECT * FROM newer) combined
    ORDER BY combined.id::bigint ASC
  `, [user, authorEmail, targetId])
  const oldestId = rows[0]?.id
  let hasMore = false
  if (oldestId) {
    const [earlier] = await query<{ exists: boolean }>('SELECT EXISTS (SELECT 1 FROM chat_messages WHERE id < $1) AS exists', [oldestId])
    hasMore = Boolean(earlier?.exists)
  }
  return {
    messages: rows.map((message) => presentMessage({ ...message, sentAt: new Date(message.sentAt).toISOString() })),
    hasMore,
  }
}

export async function chatMessages(user: string, params: URLSearchParams): Promise<ChatPage> {
  if (params.has('around')) {
    const target = params.get('around') ?? ''
    return chatMessagesAround(user, target)
  }
  const { cursor, forward } = chatCursor(params)
  if (forward && cursor !== undefined) {
    const snapshot = await loadPublicChatSnapshot()
    if (snapshot) {
      const afterId = BigInt(cursor)
      if (afterId >= snapshot.latestMessageId) return { messages: [], hasMore: false }
      if (!snapshot.hasMoreBeforeTail || (snapshot.oldestCachedMessageId !== null && afterId >= snapshot.oldestCachedMessageId)) {
        const filtered = snapshot.tail.filter((item) => BigInt(item.id) > afterId)
        return {
          messages: filtered.slice(0, chatPageSize).map((item) => projectPublicMessage(item, user)),
          hasMore: filtered.length > chatPageSize,
        }
      }
    }
  }
  const rows = await query<StoredMessage>(`
    SELECT ${messageFields}, (m.user_id = (${authorIdSql} $2)) AS author FROM chat_messages m
    LEFT JOIN chat_profiles p ON p.user_id = m.user_id
    LEFT JOIN chat_avatars a ON a.user_id = m.user_id
    ${cursor ? `WHERE m.id ${forward ? '>' : '<'} $3` : ''}
    ORDER BY m.id ${forward ? 'ASC' : 'DESC'}
    LIMIT ${chatPageSize + 1}
  `, cursor ? [user, authorEmail, cursor] : [user, authorEmail])
  const messages = rows.slice(0, chatPageSize).map((message) => (
    presentMessage({ ...message, sentAt: new Date(message.sentAt).toISOString() })
  ))
  if (!forward) messages.reverse()
  return { messages, hasMore: rows.length > chatPageSize }
}

export async function chatPollUpdates(user: string, params: URLSearchParams): Promise<ChatUpdates> {
  const { cursor, forward } = chatCursor(params)
  const nicknameCursors = params.getAll('nicknamesAfter')
  if (nicknameCursors.length !== 1 || !validChatCursor(nicknameCursors[0])) {
    throw new HttpError(400, '昵称同步位置无效。')
  }
  const nicknameCursor = nicknameCursors[0]
  if (forward && cursor !== undefined) {
    const snapshot = await loadPublicChatSnapshot()
    if (snapshot) {
      const afterId = BigInt(cursor)
      const afterNick = BigInt(nicknameCursor)
      const messagesCovered = afterId >= snapshot.latestMessageId
        || !snapshot.hasMoreBeforeTail
        || (snapshot.oldestCachedMessageId !== null && afterId >= snapshot.oldestCachedMessageId)
      if (messagesCovered && afterNick >= snapshot.latestNicknameRevision) {
        const filtered = afterId >= snapshot.latestMessageId
          ? []
          : snapshot.tail.filter((item) => BigInt(item.id) > afterId)
        return {
          messages: filtered.slice(0, chatPageSize).map((item) => projectPublicMessage(item, user)),
          hasMore: filtered.length > chatPageSize,
          nicknames: [],
          hasMoreNicknames: false,
          latestAnnouncement: snapshot.latestAnnouncement,
        }
      }
    }
  }

  const [combined] = await query<{
    messages: StoredMessage[]
    nicknames: StoredAuthor[]
    latestAnnouncement: StoredAnnouncement | null
  }>(`
    WITH author_account AS (${authorIdSql} $2),
    msg_rows AS (
      SELECT ${messageFields}, (m.user_id = (SELECT id FROM author_account)) AS author
      FROM chat_messages m
      LEFT JOIN chat_profiles p ON p.user_id = m.user_id
      LEFT JOIN chat_avatars a ON a.user_id = m.user_id
      ${cursor ? `WHERE m.id ${forward ? '>' : '<'} $4` : ''}
      ORDER BY m.id ${forward ? 'ASC' : 'DESC'}
      LIMIT ${chatPageSize + 1}
    ),
    nick_rows AS (
      SELECT user_id AS "authorUserId", nickname, nickname_revision::text AS "nicknameRevision",
        (user_id = (SELECT id FROM author_account)) AS author
      FROM chat_profiles
      WHERE nickname_revision > 0 AND nickname_revision > $3
        AND (user_id = $1 OR EXISTS (SELECT 1 FROM chat_messages m WHERE m.user_id = chat_profiles.user_id))
      ORDER BY nickname_revision
      LIMIT ${chatPageSize + 1}
    )
    SELECT
      (SELECT coalesce(jsonb_agg(msg_rows ORDER BY msg_rows.id::bigint ${forward ? 'ASC' : 'DESC'}), '[]') FROM msg_rows) AS messages,
      (SELECT coalesce(jsonb_agg(nick_rows ORDER BY nick_rows."nicknameRevision"::bigint ASC), '[]') FROM nick_rows) AS nicknames,
      (SELECT jsonb_build_object(
        'id', ann.id::text, 'title', ann.title, 'body', ann.body,
        'publishedByAi', ann.published_by_ai, 'createdAt', ann.created_at
      ) FROM chat_announcements ann ORDER BY ann.id DESC LIMIT 1) AS "latestAnnouncement"
  `, cursor ? [user, authorEmail, nicknameCursor, cursor] : [user, authorEmail, nicknameCursor])

  const rawMessages = combined?.messages ?? []
  const messages = rawMessages.slice(0, chatPageSize).map((message) => (
    presentMessage({ ...message, sentAt: new Date(message.sentAt).toISOString() })
  ))
  if (!forward) messages.reverse()
  const rawNicknames = combined?.nicknames ?? []
  return {
    messages,
    hasMore: rawMessages.length > chatPageSize,
    nicknames: rawNicknames.slice(0, chatPageSize).map(presentAuthor),
    hasMoreNicknames: rawNicknames.length > chatPageSize,
    latestAnnouncement: presentAnnouncement(combined?.latestAnnouncement),
  }
}

export async function postChatMessage(user: VerifiedUser, body: Record<string, unknown>) {
  const clientId = uuid(body.clientId)
  const content = readChatText(body.message, messageLimit, '消息', true)
  const author = isSiteAuthor(user)
  const ensured = author ? null : await ensureChatProfile(user.id)
  const fallback = defaultProfile(user.id)
  const effectiveNickname = author ? publicHumanAuthorNickname : (ensured?.nickname ?? fallback.nickname)
  const effectiveAvatar = ensured?.defaultAvatar ?? fallback.avatar
  const [message] = await query<StoredMessage>(`
    SELECT ${messageFields}, $6::boolean AS author
    FROM send_chat_message($1, $2, $3, $4, $5::smallint) m
    LEFT JOIN chat_profiles p ON p.user_id = m.user_id
    LEFT JOIN chat_avatars a ON a.user_id = m.user_id
    WHERE m.id IS NOT NULL
  `, [user.id, clientId, content, effectiveNickname, effectiveAvatar, author])
  if (!message) throw new HttpError(429, '发得太快了，请稍后再试。')
  if (message.body !== content) throw new HttpError(409, '这条消息已发送，请重新输入。')
  const { mentionAll } = await recordChatMentions(message.id, user.id, content, { canMentionAll: author })
  invalidatePublicChatCache()
  return {
    message: presentMessage({
      ...message,
      mentionAll,
      mentionedMe: false,
      sentAt: new Date(message.sentAt).toISOString(),
    }),
  }
}
