'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { lastItem, withTimeoutSignal } from '@/browser-compat'
import { siteConfig } from '@/config/site'
import { requestJson, StudyRequestError, writeJson } from '@/features/study/api'
import {
  clearSharedChatMentions,
  currentSharedRoom,
  dismissSharedChatMention,
  refreshSharedChatSnapshot,
  sharedChatPath as chatPath,
  updateSharedChatAnnouncement,
  updateSharedChatAvatar,
  updateSharedChatNickname,
  warmSharedChat,
} from './shared-chat-cache'
import {
  authorChatPath,
  type AuthorChatPeer,
  type AuthorChatRoom,
  type ChatAnnouncement,
  type ChatAuthor,
  type ChatMentionNotice,
  type ChatMessage,
  type ChatPage,
  type ChatProfile,
  type ChatUpdates,
} from './types'

export function chatError(error: unknown, fallback: string) {
  return error instanceof StudyRequestError ? error.message : fallback
}

export function useChatRoom(userId: string, direct?: { threadId?: string; contact?: string; allowCreate?: boolean }) {
  const privateRoom = direct !== undefined
  const requestedThread = direct?.threadId
  const shouldOpen = Boolean(direct?.contact || direct?.allowCreate)
  const openPath = direct?.contact ? `${authorChatPath}?contact=${encodeURIComponent(direct.contact)}` : authorChatPath
  const [cached] = useState(() => privateRoom ? undefined : currentSharedRoom(userId)?.data)
  const [profile, setProfile] = useState<ChatProfile | undefined>(cached?.profile)
  const [peer, setPeer] = useState<AuthorChatPeer>()
  const [authorAvatar, setAuthorAvatar] = useState(cached?.authorAvatar)
  const [authorAvatarMime, setAuthorAvatarMime] = useState(cached?.authorAvatarMime)
  const [authors, setAuthors] = useState(() => new Map<string, ChatAuthor>())
  const [messages, setMessages] = useState<ChatMessage[]>(cached?.messages ?? [])
  const [pendingMentions, setPendingMentions] = useState<ChatMentionNotice[]>(() => cached?.unreadMentions ?? [])
  const [latestAnnouncement, setLatestAnnouncement] = useState<ChatAnnouncement | null>(cached?.latestAnnouncement ?? null)
  const [announcementUnread, setAnnouncementUnread] = useState<boolean>(Boolean(cached?.announcementUnread))
  const lastReadAnnouncementId = useRef<string>(cached?.lastReadAnnouncementId ?? '0')
  const [hasOlder, setHasOlder] = useState(cached?.hasMore ?? false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [readError, setReadError] = useState('')
  const [historyError, setHistoryError] = useState('')
  const [revision, setRevision] = useState(0)
  const cursor = useRef<string | null>(cached ? lastItem(cached.messages)?.id ?? '0' : null)
  const nicknameCursor = useRef(cached?.nicknameCursor ?? '0')
  const [thread, setThread] = useState(requestedThread)
  const threadRef = useRef(requestedThread)
  const historyPending = useRef(false)
  const refreshNow = useRef<() => void>(() => {})
  const activeUntil = useRef(0)
  const headers = { 'X-Study-Account': userId }

  const mergeAuthors = useCallback((incoming: ChatAuthor[]) => {
    if (!incoming.length) return
    setAuthors((previous) => {
      let next = previous
      for (const author of incoming) {
        if (!author.authorKey) continue
        const current = next.get(author.authorKey)
        if (!current || BigInt(author.nicknameRevision) > BigInt(current.nicknameRevision)) {
          if (next === previous) next = new Map(previous)
          next.set(author.authorKey, author)
        }
      }
      return next
    })
  }, [])

  function displayNickname(author: ChatAuthor) {
    return authors.get(author.authorKey)?.nickname ?? author.nickname
  }

  const merge = useCallback((incoming: ChatMessage[]) => {
    if (!incoming.length) return
    mergeAuthors(incoming)
    setMessages((previous) => {
      const combined = new Map(previous.map((message) => [message.id, message]))
      for (const item of incoming) combined.set(item.id, item)
      return [...combined.values()].sort((a, b) => BigInt(a.id) < BigInt(b.id) ? -1 : 1)
    })
  }, [mergeAuthors])

  const enqueueMentions = useCallback((items: ChatMentionNotice[]) => {
    if (!items.length) return
    setPendingMentions((previous) => {
      const seen = new Set(previous.map((item) => item.id))
      const added = items.filter((item) => !seen.has(item.id))
      if (!added.length) return previous
      return [...previous, ...added].sort((a, b) => BigInt(a.id) < BigInt(b.id) ? -1 : 1)
    })
  }, [])

  const dismissMention = useCallback((id: string) => {
    setPendingMentions((previous) => previous.filter((item) => item.id !== id))
    if (!privateRoom) dismissSharedChatMention(userId, id)
  }, [privateRoom, userId])

  const clearMentions = useCallback(() => {
    setPendingMentions([])
    if (!privateRoom) clearSharedChatMentions(userId)
  }, [privateRoom, userId])

  useEffect(() => {
    const stop = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let fetching = false
    let halted = false
    let emptyPolls = 0
    let lastCheckedAt = 0

    function idleDelay() {
      if (Date.now() < activeUntil.current) return 3000
      if (emptyPolls <= 2) return 8000
      if (emptyPolls <= 5) return 15_000
      return 25_000
    }

    async function refresh() {
      clearTimeout(timer)
      if (fetching || halted || stop.signal.aborted || document.hidden || !navigator.onLine) return
      fetching = true
      lastCheckedAt = Date.now()
      let delay = idleDelay()
      const { signal, cleanup } = withTimeoutSignal(12_000, stop.signal)
      try {
        const after = cursor.current
        const options = {
          headers: { 'X-Study-Account': userId },
          signal,
        }
        if (after === null) {
          const initial = privateRoom
            ? await (threadRef.current
              ? requestJson<AuthorChatRoom>(`${authorChatPath}?thread=${threadRef.current}`, options)
              : shouldOpen
                ? requestJson<AuthorChatRoom>(openPath, { ...options, method: 'POST' })
                : requestJson<AuthorChatRoom>(`${authorChatPath}?mine=1`, options))
            : await warmSharedChat(userId)
          if (stop.signal.aborted) return
          setProfile(initial.profile)
          if ('conversationId' in initial) {
            const room = initial as AuthorChatRoom
            threadRef.current = room.conversationId
            setThread(room.conversationId)
            setPeer(room.peer)
          } else {
            if (initial.unreadMentions?.length) enqueueMentions(initial.unreadMentions)
            if (initial.latestAnnouncement !== undefined) {
              setLatestAnnouncement(initial.latestAnnouncement ?? null)
              const readId = initial.lastReadAnnouncementId ?? '0'
              lastReadAnnouncementId.current = readId
              setAnnouncementUnread(Boolean(initial.announcementUnread))
            }
          }
          setAuthorAvatar(initial.authorAvatar)
          setAuthorAvatarMime(initial.authorAvatarMime)
          mergeAuthors([initial.profile])
          setHasOlder(initial.hasMore)
          merge(initial.messages)
          cursor.current = lastItem(initial.messages)?.id ?? '0'
          nicknameCursor.current = initial.nicknameCursor ?? '0'
          emptyPolls = 0
          delay = idleDelay()
        } else {
          const page = privateRoom
            ? await requestJson<AuthorChatRoom>(`${authorChatPath}?thread=${threadRef.current}&after=${after}`, options)
            : await requestJson<ChatUpdates>(`${chatPath}?after=${after}&nicknamesAfter=${nicknameCursor.current}`, options)
          if (stop.signal.aborted) return
          const nicknames = 'nicknames' in page ? page.nicknames : [page.profile, page.peer]
          merge(page.messages)
          if (!privateRoom) {
            const freshMentions = page.messages
              .filter((item) => item.mentionedMe)
              .map((item) => ({
                id: item.id,
                isAll: Boolean(item.mentionAll),
                senderNickname: item.nickname,
              }))
            if (freshMentions.length) enqueueMentions(freshMentions)
            if ('latestAnnouncement' in page && page.latestAnnouncement !== undefined) {
              const nextAnn = page.latestAnnouncement ?? null
              setLatestAnnouncement(nextAnn)
              setAnnouncementUnread(Boolean(nextAnn && BigInt(nextAnn.id) > BigInt(lastReadAnnouncementId.current)))
            }
          }
          const hasUpdates = page.messages.length > 0 || ('nicknames' in page && page.nicknames.length > 0)
          if (hasUpdates) {
            emptyPolls = 0
            activeUntil.current = Date.now() + 18_000
            delay = 3000
          } else {
            emptyPolls += 1
            delay = idleDelay()
          }
          mergeAuthors(nicknames)
          cursor.current = lastItem(page.messages)?.id ?? after
          if ('nicknames' in page) {
            nicknameCursor.current = lastItem(nicknames)?.nicknameRevision ?? nicknameCursor.current
            refreshSharedChatSnapshot(userId, page)
          }
          if (page.hasMore || ('hasMoreNicknames' in page && page.hasMoreNicknames)) delay = 0
        }
        setReadError('')
      } catch (error) {
        if (stop.signal.aborted) return
        halted = error instanceof StudyRequestError && [401, 403, 404, 409].includes(error.status)
        setReadError(chatError(error, '消息暂未同步，请检查网络。'))
        delay = 10000
      } finally {
        cleanup()
        fetching = false
        if (!stop.signal.aborted && !halted && !document.hidden && navigator.onLine) {
          timer = setTimeout(refresh, delay)
        }
      }
    }

    function wake() {
      if (document.hidden || !navigator.onLine) return
      emptyPolls = 0
      if (Date.now() - lastCheckedAt < 5000) return
      void refresh()
    }

    function offline() {
      clearTimeout(timer)
      setReadError('网络已断开，联网后会自动同步。')
    }

    refreshNow.current = () => {
      emptyPolls = 0
      void refresh()
    }
    if (navigator.onLine) void refresh()
    else offline()
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('focus', wake)
    window.addEventListener('online', wake)
    window.addEventListener('offline', offline)
    return () => {
      stop.abort()
      refreshNow.current = () => {}
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('focus', wake)
      window.removeEventListener('online', wake)
      window.removeEventListener('offline', offline)
    }
  }, [userId, revision, merge, mergeAuthors, enqueueMentions, privateRoom, shouldOpen, openPath])

  const path = thread ? `${authorChatPath}?thread=${thread}` : chatPath

  async function loadOlder(beforePrepend: () => void) {
    const before = messages[0]?.id
    if (!before || !hasOlder || historyPending.current) return
    historyPending.current = true
    setLoadingOlder(true)
    setHistoryError('')
    try {
      const page = await requestJson<ChatPage>(`${path}${thread ? '&' : '?'}before=${before}`, { headers })
      if (page.messages.length) beforePrepend()
      merge(page.messages)
      setHasOlder(page.hasMore)
    } catch (error) {
      setHistoryError(chatError(error, '聊天记录暂未加载，请重试。'))
    } finally {
      setLoadingOlder(false)
      historyPending.current = false
    }
  }

  async function loadAround(targetId: string) {
    if (privateRoom) return false
    try {
      const page = await requestJson<ChatPage>(`${chatPath}?around=${encodeURIComponent(targetId)}`, { headers })
      if (page.messages.length) {
        merge(page.messages)
        setHasOlder(page.hasMore)
        return true
      }
      return false
    } catch {
      return false
    }
  }

  async function send(message: string, clientId: string) {
    const sent = await writeJson<{ message: ChatMessage }>(path, userId, 'POST', { message, clientId }, true)
    merge([sent.message])
    activeUntil.current = Date.now() + 12_000
    refreshNow.current()
  }

  async function rename(nickname: string) {
    const updated = await writeJson<{ profile: ChatProfile }>(chatPath, userId, 'PUT', { nickname })
    mergeAuthors([updated.profile])
    if (!privateRoom) updateSharedChatNickname(userId, updated.profile)
  }

  const updateAvatar = useCallback((updated: ChatProfile) => {
    setProfile((previous) => (previous ? { ...previous, avatar: updated.avatar, avatarImageId: updated.avatarImageId } : updated))
    setMessages((previous) => previous.map((message) => (
      message.mine && !message.aiReplyTo
        ? { ...message, avatar: updated.avatar, avatarImageId: updated.avatarImageId }
        : message
    )))
    if (!privateRoom) updateSharedChatAvatar(userId, updated)
  }, [privateRoom, userId])

  const markAnnouncementRead = useCallback(async (announcementId: string) => {
    if (privateRoom) return { announcementUnread: false }
    const result = await writeJson<{ announcementUnread: boolean; lastReadAnnouncementId: string }>(
      siteConfig.api.chatAnnouncements, userId, 'PUT', { through: announcementId }, true,
    )
    lastReadAnnouncementId.current = result.lastReadAnnouncementId
    setAnnouncementUnread(result.announcementUnread)
    updateSharedChatAnnouncement(userId, undefined, result.lastReadAnnouncementId)
    return result
  }, [privateRoom, userId])

  const applyAnnouncementUpdate = useCallback((nextLatest: ChatAnnouncement | null, readId?: string, broadcast?: ChatMessage | null) => {
    setLatestAnnouncement(nextLatest)
    if (readId !== undefined) lastReadAnnouncementId.current = readId
    setAnnouncementUnread(Boolean(nextLatest && BigInt(nextLatest.id) > BigInt(lastReadAnnouncementId.current)))
    updateSharedChatAnnouncement(userId, nextLatest, readId)
    if (broadcast) {
      merge([broadcast])
      activeUntil.current = Date.now() + 12_000
      refreshNow.current()
    }
  }, [merge, userId])

  const readPath = privateRoom ? path : `${chatPath}/read`
  const markRead = useCallback((through: string) => writeJson<{ unread: boolean }>(
    readPath, userId, 'PUT', { through }, true,
  ), [readPath, userId])

  return {
    profile: profile && { ...profile, nickname: displayNickname(profile) },
    peer: peer && { ...peer, nickname: displayNickname(peer) },
    authorAvatar,
    authorAvatarMime,
    messages,
    pendingMentions,
    dismissMention,
    clearMentions,
    latestAnnouncement,
    announcementUnread,
    markAnnouncementRead,
    applyAnnouncementUpdate,
    displayNickname,
    markRead: !privateRoom || thread ? markRead : undefined,
    hasOlder,
    loadingOlder,
    readError,
    historyError,
    loadOlder,
    loadAround,
    send,
    rename,
    updateAvatar,
    retry: () => setRevision((key) => key + 1),
  }
}
