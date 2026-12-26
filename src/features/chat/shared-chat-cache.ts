import { lastItem } from '@/browser-compat'
import { siteConfig } from '@/config/site'
import { requestJson } from '@/features/study/api'
import { chatPageSize, type ChatAnnouncement, type ChatAuthor, type ChatRoom, type ChatUpdates } from './types'

export const sharedChatPath = '/api/chat'
const maxAge = 60_000
let sharedRoom: { userId: string; expiresAt: number; pending: Promise<ChatRoom>; data?: ChatRoom } | undefined
const warmedChatAvatars = new Set<string>()

function warmChatAvatars(room: ChatRoom) {
  if (typeof window === 'undefined' || !navigator.onLine) return
  const urls = new Set<string>()
  const add = (profile: Pick<ChatRoom['profile'], 'avatar' | 'avatarUrl' | 'avatarImageId'>) => {
    if (urls.size >= 16) return
    const src = profile.avatarUrl ?? (profile.avatarImageId ? siteConfig.api.chatAvatar(profile.avatarImageId) : siteConfig.api.chatAvatarFallback(profile.avatar))
    if (!src.startsWith('data:') && !warmedChatAvatars.has(src)) urls.add(src)
  }
  add(room.profile)
  for (let i = room.messages.length - 1; i >= 0 && urls.size < 16; i--) {
    add(room.messages[i])
  }
  for (const src of urls) {
    warmedChatAvatars.add(src)
    const img = new window.Image()
    img.decoding = 'async'
    img.src = src
  }
}

export function invalidateSharedChat() {
  sharedRoom = undefined
}

export function currentSharedRoom(userId: string) {
  return sharedRoom?.userId === userId && sharedRoom.expiresAt > Date.now() ? sharedRoom : undefined
}

export function warmSharedChat(userId: string) {
  const warmed = currentSharedRoom(userId)
  if (warmed) return warmed.pending
  const entry: NonNullable<typeof sharedRoom> = {
    userId, expiresAt: Date.now() + maxAge,
    pending: requestJson<ChatRoom>(sharedChatPath, { headers: { 'X-Study-Account': userId } }).then((room) => {
      entry.data = room
      warmChatAvatars(room)
      return room
    }).catch((error: unknown) => {
      if (sharedRoom === entry) sharedRoom = undefined
      throw error
    }),
  }
  sharedRoom = entry
  return entry.pending
}

export function refreshSharedChatSnapshot(userId: string, page: ChatUpdates) {
  const entry = sharedRoom
  if (!entry?.data || entry.userId !== userId) return
  entry.expiresAt = Date.now() + maxAge
  const announcementChanged = page.latestAnnouncement !== undefined
    && page.latestAnnouncement?.id !== entry.data.latestAnnouncement?.id
  if (!page.messages.length && !page.nicknames.length && !announcementChanged) return
  const recent = new Map(entry.data.messages.map((message) => [message.id, message]))
  for (const message of page.messages) recent.set(message.id, message)
  const nicknames = new Map(page.nicknames.map((author) => [author.authorKey, author]))
  function update<T extends ChatAuthor>(original: T): T {
    const latest = nicknames.get(original.authorKey)
    return latest && BigInt(latest.nicknameRevision) > BigInt(original.nicknameRevision) ? { ...original, ...latest } : original
  }
  const messages = [...recent.values()].sort((left, right) => BigInt(left.id) < BigInt(right.id) ? -1 : 1)
  const nextLatest = page.latestAnnouncement !== undefined ? page.latestAnnouncement : entry.data.latestAnnouncement
  const lastReadAnn = entry.data.lastReadAnnouncementId ?? '0'
  entry.data = {
    ...entry.data,
    messages: messages.slice(-chatPageSize).map(update),
    hasMore: entry.data.hasMore || messages.length > chatPageSize,
    profile: update(entry.data.profile),
    nicknameCursor: lastItem(page.nicknames)?.nicknameRevision ?? entry.data.nicknameCursor,
    latestAnnouncement: nextLatest,
    announcementUnread: Boolean(nextLatest && BigInt(nextLatest.id) > BigInt(lastReadAnn)),
  }
  entry.pending = Promise.resolve(entry.data)
}

export function updateSharedChatAnnouncement(
  userId: string,
  latest: ChatAnnouncement | null | undefined,
  lastReadAnnouncementId?: string,
) {
  const entry = sharedRoom
  if (!entry?.data || entry.userId !== userId) return
  const nextLatest = latest === undefined ? entry.data.latestAnnouncement : latest
  const nextRead = lastReadAnnouncementId ?? entry.data.lastReadAnnouncementId ?? '0'
  entry.data = {
    ...entry.data,
    latestAnnouncement: nextLatest,
    lastReadAnnouncementId: nextRead,
    announcementUnread: Boolean(nextLatest && BigInt(nextLatest.id) > BigInt(nextRead)),
  }
  entry.pending = Promise.resolve(entry.data)
}

export function updateSharedChatAvatar(userId: string, profile: Pick<ChatRoom['profile'], 'avatar' | 'avatarImageId'>) {
  const entry = sharedRoom
  if (!entry?.data || entry.userId !== userId) return
  const nextAvatarImageId = profile.avatarImageId
  entry.data = {
    ...entry.data,
    profile: {
      ...entry.data.profile,
      avatar: profile.avatar,
      avatarImageId: nextAvatarImageId,
    },
    messages: entry.data.messages.map((message) => (
      message.mine && !message.aiReplyTo
        ? { ...message, avatar: profile.avatar, avatarImageId: nextAvatarImageId }
        : message
    )),
  }
  entry.pending = Promise.resolve(entry.data)
}

export function dismissSharedChatMention(userId: string, id: string) {
  const entry = sharedRoom
  if (!entry?.data || entry.userId !== userId || !entry.data.unreadMentions?.length) return
  const next = entry.data.unreadMentions.filter((item) => item.id !== id)
  if (next.length === entry.data.unreadMentions.length) return
  entry.data = { ...entry.data, unreadMentions: next }
  entry.pending = Promise.resolve(entry.data)
}

export function clearSharedChatMentions(userId: string) {
  const entry = sharedRoom
  if (!entry?.data || entry.userId !== userId || !entry.data.unreadMentions?.length) return
  entry.data = { ...entry.data, unreadMentions: [] }
  entry.pending = Promise.resolve(entry.data)
}

export function updateSharedChatNickname(userId: string, profile: ChatAuthor) {
  const entry = sharedRoom
  if (!entry?.data || entry.userId !== userId) return
  const nextRevision = BigInt(profile.nicknameRevision)
  const apply = <T extends ChatAuthor>(target: T): T => (
    target.authorKey === profile.authorKey && nextRevision >= BigInt(target.nicknameRevision)
      ? { ...target, nickname: profile.nickname, nicknameRevision: profile.nicknameRevision }
      : target
  )
  const currentCursor = BigInt(entry.data.nicknameCursor || '0')
  entry.data = {
    ...entry.data,
    profile: apply(entry.data.profile),
    messages: entry.data.messages.map(apply),
    nicknameCursor: nextRevision > currentCursor ? profile.nicknameRevision : entry.data.nicknameCursor,
  }
  entry.pending = Promise.resolve(entry.data)
}
