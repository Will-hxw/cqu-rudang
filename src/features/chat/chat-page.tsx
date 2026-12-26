'use client'

import Image from 'next/image'
import { type FormEvent, type MouseEventHandler, type PointerEvent, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BackArrowIcon, CameraIcon, EditPencilIcon, EmojiIcon, MegaphoneIcon, MentionIcon } from '@/components/icons'
import { createUuid, findLastItem, lastItem } from '@/browser-compat'
import { Button, TextInput, UnreadDot } from '@/components/ui'
import { messages } from '@/config/messages'
import { siteConfig } from '@/config/site'
import { requestJson, writeJson } from '@/features/study/api'
import { invalidateSharedLeaderboard } from '@/features/study/shared-leaderboard-cache'
import { useTabDraft } from '@/use-tab-draft'
import { announcementBoldToken, parseAnnouncementBlocks } from './announcement-format'
import { BroadcastImage } from './broadcast-image'
import { AvatarCropDrawer, useAvatarUploader } from './avatar-cropper'
import {
  allMembersMention,
  announcementBodyLimit,
  announcementTitleLimit,
  authorMention,
  messageLimit,
  nicknameLimit,
  publicAuthorMention,
  publicHumanAuthorMention,
  type ChatAnnouncement,
  type ChatMessage,
  type ChatProfile,
} from './types'
import { chatError, useChatRoom } from './use-chat-room'

const emojis = siteConfig.chatEmojis
const time = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const date = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' })
const mentionHighlightToken = /(@全体成员|@[^\s@]{1,48})/gu

function renderAnnouncementInline(line: string) {
  const parts = line.split(announcementBoldToken)
  if (parts.length <= 1) return line
  return parts.map((part, index) => {
    if (index % 2 === 0) return part
    return <strong key={index} className="font-bold text-ink-primary">{part.slice(2, -2)}</strong>
  })
}

function renderAnnouncementBody(body: string) {
  const blocks = parseAnnouncementBlocks(body)
  return (
    <div className="editorial-prose flex flex-col gap-3 text-body text-ink-body">
      {blocks.map((nodes, blockIndex) => (
        <div key={blockIndex} className="flex flex-col gap-1.5">
          {nodes.map((node, nodeIndex) => {
            if (node.kind === 'heading') {
              return (
                <p key={nodeIndex} className="editorial-title m-0 font-bold text-ink-primary">
                  {node.text}
                </p>
              )
            }
            if (node.kind === 'list') {
              return (
                <ul
                  key={nodeIndex}
                  className="m-0 pl-5 list-disc list-outside flex flex-col gap-1 marker:text-ink-secondary"
                >
                  {node.items.map((item, itemIndex) => (
                    <li key={itemIndex} className="pl-0.5 leading-relaxed">
                      {renderAnnouncementInline(item)}
                    </li>
                  ))}
                </ul>
              )
            }
            return (
              <p key={nodeIndex} className="m-0">
                {renderAnnouncementInline(node.text)}
              </p>
            )
          })}
        </div>
      ))}
    </div>
  )
}

export function messageTime(value: string) {
  const sent = new Date(value)
  return `${sent.toDateString() === new Date().toDateString() ? messages.chat.today : date.format(sent)} ${time.format(sent)}`
}

function renderMessageInline(text: string, mine: boolean, keyPrefix: string) {
  const parts = text.split(mentionHighlightToken)
  if (parts.length <= 1) return text
  return parts.map((part, index) => {
    if (index % 2 === 0) return part
    const isAll = part === allMembersMention
    const cls = mine
      ? 'font-semibold underline decoration-current/50 underline-offset-2'
      : isAll
        ? 'font-semibold text-missed-ink'
        : 'font-semibold text-selected-ink'
    return <span key={`${keyPrefix}-${index}`} className={cls}>{part}</span>
  })
}

function renderMessageBody(body: string, mine: boolean) {
  const segments = body.split(announcementBoldToken)
  if (segments.length <= 1) return renderMessageInline(body, mine, 'm')
  return segments.map((segment, index) => {
    if (index % 2 === 0) return <span key={`t-${index}`}>{renderMessageInline(segment, mine, `t-${index}`)}</span>
    const inner = segment.slice(2, -2)
    return (
      <strong key={`b-${index}`} className={mine ? 'font-bold' : 'font-semibold text-ink-primary'}>
        {renderMessageInline(inner, mine, `b-${index}`)}
      </strong>
    )
  })
}

export function Avatar({ profile, size, authorAvatar, authorAvatarMime = 'image/webp', loading = 'eager', className = '' }: {
  profile: ChatProfile; size: number; authorAvatar?: string; authorAvatarMime?: string; loading?: 'eager' | 'lazy'; className?: string
}) {
  const fallback = siteConfig.api.chatAvatarFallback(profile.avatar)
  const src = profile.avatarUrl ?? (profile.author && authorAvatar ? `data:${authorAvatarMime};base64,${authorAvatar.replace(/\s/g, '')}`
    : profile.avatarImageId ? siteConfig.api.chatAvatar(profile.avatarImageId) : fallback)
  return (
    <Image
      className={['rounded-full object-cover shrink-0 bg-surface', className].filter(Boolean).join(' ')}
      src={src}
      alt=""
      width={size}
      height={size}
      loading={loading}
      decoding="async"
      unoptimized
      onError={(event) => {
        if (event.currentTarget.getAttribute('src') !== fallback) event.currentTarget.src = fallback
      }}
    />
  )
}

function MentionAvatar({ message, nickname, authorAvatar, authorAvatarMime, onMention }: {
  message: ChatMessage
  nickname: string
  authorAvatar?: string
  authorAvatarMime?: string
  onMention: () => void
}) {
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null)
  const held = useRef(false)
  function clear() {
    if (press.current) clearTimeout(press.current.timer)
    press.current = null
  }
  useEffect(() => clear, [])

  function start(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return
    clear()
    held.current = false
    press.current = { x: event.clientX, y: event.clientY, timer: setTimeout(() => {
      held.current = true
      onMention()
    }, siteConfig.timings.mentionHoldMs) }
  }

  return (
    <button
      className="tactile p-0 bg-transparent shrink-0 rounded-full"
      type="button"
      aria-label={messages.chat.mentionAria(nickname)}
      title={messages.chat.mentionTitle(nickname)}
      onPointerDown={start}
      onPointerUp={clear}
      onPointerCancel={clear}
      onPointerLeave={clear}
      onPointerMove={(event) => {
        const origin = press.current
        if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 9) clear()
      }}
      onContextMenu={(event) => event.preventDefault()}
      onClick={(event) => {
        if (!held.current && (event.detail === 0 || window.matchMedia('(pointer: fine)').matches)) onMention()
        held.current = false
      }}
    >
      <Avatar profile={message} size={36} authorAvatar={authorAvatar} authorAvatarMime={authorAvatarMime} />
    </button>
  )
}

type OutgoingMessage = { id: string; body: string; sentAt: string; error?: string }

function Message({ message, nickname, previous, authorAvatar, authorAvatarMime, highlighted, onMention, delivery }: {
  message: ChatMessage
  nickname: string
  previous?: ChatMessage
  authorAvatar?: string
  authorAvatarMime?: string
  highlighted?: boolean
  onMention: () => void
  delivery?: ReactNode
}) {
  const gap = previous ? Date.parse(message.sentAt) - Date.parse(previous.sentAt) : Infinity
  const bubbleCls = message.mine
    ? 'bg-cta text-cta-ink'
    : message.aiReplyTo
      ? 'bg-selected-fill text-ink-primary'
      : 'bg-surface text-ink-primary'

  return (
    <li className="flex flex-col gap-2 animate-msg-in" data-message-id={message.id} data-mine={message.mine}>
      {gap >= 5 * 60 * 1000 && (
        <time className="text-center text-micro text-ink-muted my-1" dateTime={message.sentAt}>
          {messageTime(message.sentAt)}
        </time>
      )}
      <div className={`flex items-start gap-2.5 ${message.mine ? 'flex-row-reverse' : ''}`}>
        {message.mine ? (
          <Avatar profile={message} size={36} authorAvatar={authorAvatar} authorAvatarMime={authorAvatarMime} />
        ) : (
          <MentionAvatar message={message} nickname={nickname} authorAvatar={authorAvatar} authorAvatarMime={authorAvatarMime} onMention={onMention} />
        )}
        <div className={`flex min-w-0 flex-col gap-1 max-w-bubble ${message.mine ? 'items-end' : 'items-start'}`}>
          <span data-nickname="" className="max-w-full [overflow-wrap:anywhere] text-xs font-medium text-ink-secondary px-1">{nickname}</span>
          <p
            className={`m-0 px-3.75 py-2.75 rounded-option text-body max-w-full [overflow-wrap:anywhere] whitespace-pre-wrap ${bubbleCls} ${highlighted ? 'animate-mention-highlight' : ''}`}
            dir="auto"
          >
            {(message.aiReplyTo || message.author) && (
              <span className="inline-flex mr-1.5 px-1.5 py-0.5 rounded-tag bg-selected-badge text-white text-nano font-semibold align-middle">
                {message.aiReplyTo ? messages.chat.aiAutoTag : messages.chat.authorTag}
              </span>
            )}
            {message.mentionAll && (
              <span className="inline-flex mr-1.5 px-1.5 py-0.5 rounded-tag bg-missed-badge text-white text-nano font-semibold align-middle">
                {messages.chat.mentionedAllTag}
              </span>
            )}
            {renderMessageBody(message.body, message.mine)}
          </p>
          {message.image && <BroadcastImage image={message.image} />}
          {delivery}
        </div>
      </div>
    </li>
  )
}

function AnnouncementDialog({
  open,
  userId,
  isAuthor,
  latest,
  onClose,
  onPublished,
  onDeleted,
}: {
  open: boolean
  userId: string
  isAuthor: boolean
  latest: ChatAnnouncement | null
  onClose: () => void
  onPublished: (announcement: ChatAnnouncement, broadcast?: ChatMessage | null) => void
  onDeleted: (nextLatest: ChatAnnouncement | null) => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [items, setItems] = useState<ChatAnnouncement[]>(() => latest ? [latest] : [])
  const [fetchedOnce, setFetchedOnce] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [composerOpen, setComposerOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [useAi, setUseAi] = useState(true)
  const [notifyAll, setNotifyAll] = useState(true)
  const [publishing, setPublishing] = useState(false)
  const [publishError, setPublishError] = useState('')
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const loading = open && !fetchedOnce && items.length === 0 && !latest
  const aiAvatarSrc = items[0]?.avatarUrl ?? latest?.avatarUrl ?? siteConfig.assets.aiAvatar

  useEffect(() => {
    const el = dialogRef.current
    if (!el) return
    if (open) {
      if (!el.open) el.showModal()
    } else if (el.open) {
      el.close()
    }
  }, [open])

  useEffect(() => {
    if (!open || !userId) return
    let active = true
    void requestJson<{ announcements: ChatAnnouncement[] }>(siteConfig.api.chatAnnouncements, {
      headers: { 'X-Study-Account': userId },
    }).then((res) => {
      if (!active) return
      setItems(res.announcements)
      setLoadError('')
      setFetchedOnce(true)
    }, (error: unknown) => {
      if (!active) return
      setLoadError(chatError(error, messages.chat.announcementLoadError))
      setFetchedOnce(true)
    })
    return () => { active = false }
  }, [open, userId])

  async function handlePublish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (publishing || !body.trim() || (!useAi && !title.trim())) return
    setPublishing(true)
    setPublishError('')
    try {
      const result = await writeJson<{ announcement: ChatAnnouncement; broadcastMessage?: ChatMessage | null }>(
        siteConfig.api.chatAnnouncements,
        userId,
        'POST',
        { title: title.trim(), body: body.trim(), useAi, notifyAll },
      )
      setItems((previous) => [result.announcement, ...previous.filter((entry) => entry.id !== result.announcement.id)])
      onPublished(result.announcement, result.broadcastMessage)
      setTitle('')
      setBody('')
      setComposerOpen(false)
    } catch (error) {
      setPublishError(chatError(error, messages.chat.announcementPublishError))
    } finally {
      setPublishing(false)
    }
  }

  async function handleDelete(id: string) {
    if (deletingId) return
    setDeletingId(id)
    try {
      await writeJson(`${siteConfig.api.chatAnnouncements}?id=${encodeURIComponent(id)}`, userId, 'DELETE')
      const remaining = items.filter((entry) => entry.id !== id)
      setItems(remaining)
      onDeleted(remaining[0] ?? null)
    } catch (error) {
      setLoadError(chatError(error, '删除公告失败，请重试。'))
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="rounded-sheet bg-canvas text-ink-primary p-0 max-w-xl w-[min(92vw,560px)] max-h-[85dvh] shadow-desktop border-0 backdrop:bg-scrim overflow-hidden"
      aria-labelledby="chat-announcement-heading"
      onCancel={(event) => { event.preventDefault(); onClose() }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      <div className="flex flex-col max-h-[85dvh]">
        <header className="px-5 pt-5 pb-3.5 flex items-center justify-between gap-3 border-b border-0 border-solid border-surface-hover shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Image
              src={aiAvatarSrc}
              alt=""
              width={32}
              height={32}
              className="rounded-full object-cover shrink-0 bg-surface"
              unoptimized
            />
            <div className="min-w-0">
              <h2 id="chat-announcement-heading" className="font-serif m-0 text-drawer-title font-bold leading-tight">
                {messages.chat.announcementTitle}
              </h2>
              <p className="m-0 mt-0.5 text-xs text-ink-muted">{messages.chat.announcementByAi}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {isAuthor && (
              <Button
                variant={composerOpen ? 'selected' : 'surface'}
                size="xs"
                onClick={() => setComposerOpen((prev) => !prev)}
              >
                {composerOpen ? messages.common.cancel : '发新公告'}
              </Button>
            )}
            <Button variant="surface" size="sm" className="text-ink-secondary" onClick={onClose}>
              {messages.common.close}
            </Button>
          </div>
        </header>

        <div className="min-h-0 overflow-y-auto overscroll-contain no-scrollbar px-5 py-4 flex flex-col gap-4">
          {isAuthor && composerOpen && (
            <form className="p-4 rounded-option bg-surface flex flex-col gap-3" onSubmit={handlePublish}>
              <div className="text-xs font-semibold text-ink-primary">{messages.chat.announcementPublishHeading}</div>
              <TextInput
                className="h-10 bg-canvas text-sm"
                placeholder={messages.chat.announcementTitlePlaceholder}
                maxLength={announcementTitleLimit}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                required={!useAi}
              />
              <textarea
                className="textarea-flat bg-canvas min-h-28 text-sm"
                placeholder={messages.chat.announcementBodyPlaceholder}
                maxLength={announcementBodyLimit}
                value={body}
                onChange={(event) => setBody(event.target.value)}
                required
              />
              <div className="flex flex-col gap-1.5 text-xs text-ink-secondary">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={useAi} onChange={(event) => setUseAi(event.target.checked)} />
                  <span>{messages.chat.announcementUseAiPolish}</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={notifyAll} onChange={(event) => setNotifyAll(event.target.checked)} />
                  <span>{messages.chat.announcementNotifyAll}</span>
                </label>
              </div>
              {publishError && <p className="m-0 text-xs text-wrong-ink" role="alert">{publishError}</p>}
              <div className="flex justify-end">
                <Button variant="cta" size="sm" type="submit" disabled={publishing || !body.trim() || (!useAi && !title.trim())}>
                  {publishing ? messages.chat.announcementPublishing : messages.chat.announcementPublishAction}
                </Button>
              </div>
            </form>
          )}

          {loadError && <p className="m-0 text-xs text-wrong-ink" role="alert">{loadError}</p>}

          {loading && items.length === 0 && !latest ? (
            <p className="py-8 text-center text-sm text-ink-muted" role="status">{messages.common.loading}</p>
          ) : (() => {
            const visibleItems = items.length > 0
              ? (latest && !items.some((entry) => entry.id === latest.id) ? [latest, ...items] : items)
              : latest ? [latest] : []
            if (visibleItems.length === 0) {
              return <p className="py-8 text-center text-sm text-ink-muted">{messages.chat.announcementEmpty}</p>
            }
            return visibleItems.map((item, idx) => (
              <article
                key={item.id}
                className={`p-4 rounded-option flex flex-col gap-2.5 ${idx === 0 ? 'bg-surface' : 'bg-canvas border border-solid border-surface-hover'}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      {idx === 0 && (
                        <span className="px-1.5 py-0.5 rounded-tag bg-selected-badge text-white text-nano font-semibold">
                          最新
                        </span>
                      )}
                      <h3 className="editorial-title m-0 text-base font-bold text-ink-primary">{item.title}</h3>
                    </div>
                    <time className="block mt-1 text-micro text-ink-muted" dateTime={item.createdAt}>
                      {messageTime(item.createdAt)} · {messages.chat.announcementByAi}
                    </time>
                  </div>
                  {isAuthor && (
                    <Button
                      variant="ghost"
                      size="xs"
                      className="text-wrong-ink shrink-0"
                      disabled={deletingId === item.id}
                      onClick={() => void handleDelete(item.id)}
                    >
                      {messages.chat.announcementDelete}
                    </Button>
                  )}
                </div>
                {renderAnnouncementBody(item.body)}
              </article>
            ))
          })()}
        </div>
      </div>
    </dialog>
  )
}

export function ChatHeader({ title, backHref, backLabel, onBack, heading, leftSlot, children }: {
  title: string
  backHref: string
  backLabel: string
  onBack?: MouseEventHandler<HTMLAnchorElement>
  heading: RefObject<HTMLHeadingElement | null>
  leftSlot?: ReactNode
  children?: ReactNode
}) {
  return (
    <header className="flex shrink-0 items-center justify-between gap-1.5 sm:gap-2.5 flex-nowrap pb-2">
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <a
          className="btn-surface w-8 h-8 sm:w-9.5 sm:h-9.5 rounded-compact flex items-center justify-center shrink-0 no-underline"
          href={backHref}
          onClick={onBack}
          aria-label={backLabel}
          title={backLabel}
        >
          <BackArrowIcon />
        </a>
        <h1 id="chat-title" ref={heading} tabIndex={-1} className="font-serif m-0 text-base sm:text-sub-title font-bold outline-none shrink-0 whitespace-nowrap">
          {title}
        </h1>
        {leftSlot}
      </div>
      {children}
    </header>
  )
}

type ChatDraft = { text: string; clientId?: string }
const messageKey = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function readChatDraft(value: unknown): ChatDraft | null {
  const draft = value as Partial<ChatDraft> | null
  if (typeof draft?.text !== 'string') return null
  const clientId = typeof draft.clientId === 'string' && messageKey.test(draft.clientId)
    ? draft.clientId : undefined
  return { text: draft.text.slice(0, messageLimit), clientId }
}

function readOutbox(value: unknown) {
  if (!Array.isArray(value)) return null
  return value.filter((entry): entry is OutgoingMessage => typeof entry?.id === 'string' && messageKey.test(entry.id)
    && typeof entry.body === 'string' && entry.body.length > 0 && entry.body.length <= messageLimit
    && typeof entry.sentAt === 'string' && Number.isFinite(Date.parse(entry.sentAt))
    && (entry.error === undefined || typeof entry.error === 'string'))
}

export function PublicChat({ userId, backHref, onBack, onRead, onAnnouncementRead }: {
  userId: string
  backHref: string
  onBack: MouseEventHandler<HTMLAnchorElement>
  onRead: (unread: boolean) => void
  onAnnouncementRead?: (unread: boolean) => void
}) {
  const room = useChatRoom(userId)
  return (
    <ChatPage
      userId={userId}
      room={room}
      draftKey={siteConfig.storageKeys.chatDraft(userId, 'public')}
      backHref={backHref}
      onBack={onBack}
      onRead={onRead}
      onAnnouncementRead={onAnnouncementRead}
    />
  )
}

export default function ChatPage({ userId, backHref, backLabel = messages.common.backToPracticeLabel, direct = false, room, draftKey, onBack, onRead, onAnnouncementRead }: {
  userId?: string
  backHref: string
  backLabel?: string
  direct?: boolean
  room: ReturnType<typeof useChatRoom>
  draftKey: string
  onBack?: MouseEventHandler<HTMLAnchorElement>
  onRead?: (unread: boolean) => void
  onAnnouncementRead?: (unread: boolean) => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const emojiButton = useRef<HTMLButtonElement>(null)
  const emojiPanel = useRef<HTMLDivElement>(null)
  const nicknameInput = useRef<HTMLInputElement>(null)
  const nicknameButton = useRef<HTMLButtonElement>(null)
  const nearBottom = useRef(true)
  const prepend = useRef<{ element: HTMLElement; offset: number } | null>(null)
  const newestSeen = useRef<string | undefined>(undefined)
  const readThrough = useRef<string | undefined>(undefined)
  const sendingNow = useRef(false)
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [newMessages, setNewMessages] = useState(false)
  const [highlightedId, setHighlightedId] = useState<string | null>(null)
  const [jumpingMention, setJumpingMention] = useState(false)
  const [announcementOpen, setAnnouncementOpen] = useState(false)
  const [editingName, setEditingName] = useState(false)
  const [nickname, setNickname] = useState('')
  const [savingName, setSavingName] = useState(false)
  const [nameError, setNameError] = useState('')
  const { value: storedDraft, save } = useTabDraft(draftKey, readChatDraft)
  const draft = storedDraft?.text ?? ''
  const { value: outgoing, snapshot: outboxSnapshot, update: updateOutbox } = useTabDraft(`${draftKey}:outbox`, readOutbox)
  const [sendingId, setSendingId] = useState<string>()
  const sending = sendingId !== undefined
  const [showEmoji, setShowEmoji] = useState(false)
  const avatarInputRef = useRef<HTMLInputElement>(null)
  const avatarUpload = useAvatarUploader(userId ?? '', avatarInputRef, room.updateAvatar)

  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [])
  useEffect(() => () => { if (highlightTimer.current) clearTimeout(highlightTimer.current) }, [])
  useEffect(() => { if (editingName) nicknameInput.current?.focus() }, [editingName])
  useEffect(() => {
    if (!showEmoji) return
    function closeOutside(event: globalThis.PointerEvent) {
      const target = event.target
      if (!(target instanceof Node) || emojiButton.current?.contains(target) || emojiPanel.current?.contains(target)) return
      setShowEmoji(false)
    }
    document.addEventListener('pointerdown', closeOutside, true)
    return () => document.removeEventListener('pointerdown', closeOutside, true)
  }, [showEmoji])

  function scrollToLatest() {
    if (list.current) list.current.scrollTop = list.current.scrollHeight
    nearBottom.current = true
    setNewMessages(false)
  }

  useLayoutEffect(() => {
    const log = list.current
    if (!log) return
    const last = lastItem(room.messages)?.id
    const anchor = prepend.current
    prepend.current = null
    if (anchor && log.contains(anchor.element)) {
      log.scrollTop += anchor.element.getBoundingClientRect().top - anchor.offset
    } else if (nearBottom.current) {
      log.scrollTop = log.scrollHeight
    }
    if (last && last !== newestSeen.current && !nearBottom.current) {
      setNewMessages(true)
    }
    newestSeen.current = last
  }, [room.messages, outboxSnapshot])

  const newestIncoming = findLastItem(room.messages, (message) => !message.mine || Boolean(message.aiReplyTo))?.id
  const { markRead } = room
  useEffect(() => {
    if (!newestIncoming || !markRead || newMessages) return
    let active = true
    let inFlight = false
    let retry: ReturnType<typeof setTimeout>
    async function confirmRead() {
      if (!active || inFlight || !nearBottom.current || document.hidden || !navigator.onLine || readThrough.current === newestIncoming) return
      inFlight = true
      try {
        const result = await markRead!(newestIncoming!)
        if (active) {
          readThrough.current = newestIncoming
          onRead?.(result.unread)
        }
      } catch {
        if (active) retry = setTimeout(confirmRead, siteConfig.timings.chatReadRetryMs)
      } finally {
        inFlight = false
      }
    }
    void confirmRead()
    document.addEventListener('visibilitychange', confirmRead)
    window.addEventListener('online', confirmRead)
    return () => {
      active = false
      clearTimeout(retry)
      document.removeEventListener('visibilitychange', confirmRead)
      window.removeEventListener('online', confirmRead)
    }
  }, [markRead, newestIncoming, newMessages, onRead])

  async function jumpToNextMention() {
    const next = room.pendingMentions[0]
    if (!next || jumpingMention) return
    setJumpingMention(true)
    try {
      const log = list.current
      let target = log?.querySelector<HTMLElement>(`[data-message-id="${next.id}"]`) ?? null
      if (!target) {
        nearBottom.current = false
        await room.loadAround(next.id)
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        target = list.current?.querySelector<HTMLElement>(`[data-message-id="${next.id}"]`) ?? null
      }
      if (target) {
        nearBottom.current = false
        target.scrollIntoView({ behavior: 'smooth', block: 'center' })
        setHighlightedId(null)
        requestAnimationFrame(() => setHighlightedId(next.id))
        if (highlightTimer.current) clearTimeout(highlightTimer.current)
        highlightTimer.current = setTimeout(() => setHighlightedId(null), 2400)
      }
      room.dismissMention(next.id)
    } finally {
      setJumpingMention(false)
    }
  }

  function openAnnouncements() {
    setAnnouncementOpen(true)
    const latest = room.latestAnnouncement
    if (latest && room.announcementUnread) {
      void room.markAnnouncementRead(latest.id).then((res) => {
        onAnnouncementRead?.(res.announcementUnread)
      }).catch(() => {})
    }
  }

  function rememberHistoryPosition() {
    const log = list.current
    if (!log) return
    const top = log.getBoundingClientRect().top
    const firstVisible = [...log.querySelectorAll<HTMLElement>('[data-message-id]')]
      .find((item) => item.getBoundingClientRect().bottom > top)
    if (firstVisible) prepend.current = { element: firstVisible, offset: firstVisible.getBoundingClientRect().top }
  }

  function closeNickname() {
    setEditingName(false)
    nicknameButton.current?.focus()
  }

  async function saveNickname(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (savingName || !nickname.trim()) return
    setSavingName(true)
    setNameError('')
    try {
      await room.rename(nickname)
      invalidateSharedLeaderboard()
      closeNickname()
    } catch (error) {
      setNameError(chatError(error, messages.chat.saveNicknameError))
    } finally {
      setSavingName(false)
    }
  }

  function setDraft(text: string) {
    save(text ? { text, clientId: text.trim() === draft.trim() ? storedDraft?.clientId : undefined } : null)
  }

  async function deliver(message: OutgoingMessage) {
    if (sendingNow.current) return
    sendingNow.current = true
    setSendingId(message.id)
    updateOutbox((previous) => [
      ...(previous ?? []).filter(({ id }) => id !== message.id), { ...message, error: undefined },
    ])
    scrollToLatest()
    try {
      await room.send(message.body, message.id)
      updateOutbox((previous) => previous?.filter(({ id }) => id !== message.id) ?? null)
    } catch (error) {
      updateOutbox((previous) => previous?.map((item) => item.id === message.id
        ? { ...item, error: chatError(error, messages.chat.sendFallbackError) } : item) ?? null)
    } finally {
      sendingNow.current = false
      setSendingId(undefined)
    }
  }

  function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = draft.trim()
    if (!room.profile || !body || sendingNow.current) return
    setShowEmoji(false)
    void deliver({ body, id: storedDraft?.clientId ?? createUuid(), sentAt: new Date().toISOString() })
    save(null)
  }

  function insertText(text: string, mention = false) {
    const input = composer.current
    if (!input) return
    const { selectionStart, selectionEnd } = input
    const before = draft.slice(0, selectionStart)
    const insertion = mention && before && !/\s$/.test(before) ? ` ${text}` : text
    const next = before + insertion + draft.slice(selectionEnd)
    if (next.length > messageLimit) return
    setDraft(next)
    setShowEmoji(false)
    requestAnimationFrame(() => {
      input.focus()
      input.setSelectionRange(selectionStart + insertion.length, selectionStart + insertion.length)
    })
  }

  function mention(profile?: ChatProfile | ChatMessage) {
    if (!room.profile) return
    if (!profile) {
      insertText((direct ? authorMention : publicAuthorMention) + ' ', true)
      return
    }
    if (direct) {
      const name = profile.author ? authorMention : `@${room.displayNickname(profile)}`
      insertText(name + ' ', true)
      return
    }
    const isAiMessage = 'aiReplyTo' in profile && Boolean(profile.aiReplyTo)
    const name = isAiMessage
      ? publicAuthorMention
      : profile.author
        ? publicHumanAuthorMention
        : `@${room.displayNickname(profile)}`
    insertText(name + ' ', true)
  }

  const profile = room.profile
  const unconfirmed = outgoing?.filter((item) => !room.messages.some((message) => message.clientId === item.id)) ?? []
  const nextMention = room.pendingMentions[0]

  const announcementButton = !direct ? (
    <button
      type="button"
      className={`tactile relative h-8 sm:h-8.5 px-2 sm:px-2.5 rounded-micro inline-flex items-center gap-1 sm:gap-1.5 text-xs font-medium shrink-0 whitespace-nowrap ${
        room.announcementUnread
          ? 'bg-missed-fill text-missed-ink'
          : 'bg-surface text-ink-secondary hover:bg-surface-hover hover:text-ink-primary'
      }`}
      aria-label={room.announcementUnread ? `${messages.chat.announcementTitle}（${messages.chat.newAnnouncementNotice}）` : messages.chat.announcementTitle}
      title={room.latestAnnouncement?.title ?? messages.chat.announcementTitle}
      onClick={openAnnouncements}
    >
      <MegaphoneIcon size={13} />
      <span>{messages.chat.announcementLabel}</span>
      {room.announcementUnread && <UnreadDot size="sm" />}
    </button>
  ) : null

  return (
    <section className="chat-shell" aria-labelledby="chat-title">
      <ChatHeader
        title={direct ? messages.chat.authorTitle : messages.chat.publicTitle}
        backHref={backHref}
        backLabel={backLabel}
        onBack={onBack}
        heading={heading}
        leftSlot={announcementButton}
      >
        {direct && room.peer && (
          <div role="group" aria-label="对话对象" className="flex max-w-full min-w-0 items-center gap-2 bg-surface px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-control">
            <Avatar profile={room.peer} size={26} className="w-6 h-6 sm:w-7 sm:h-7" authorAvatar={room.authorAvatar} authorAvatarMime={room.authorAvatarMime} />
            <div className="min-w-0 flex flex-col leading-tight">
              <span className="truncate text-xs sm:text-meta font-medium" title={room.peer.nickname}>{room.peer.nickname}</span>
              {room.peer.email && <small className="truncate text-micro text-ink-muted" title={room.peer.email}>{room.peer.email}</small>}
            </div>
          </div>
        )}
        {!direct && room.profile?.author && (
          <div className="flex items-center gap-1.5 sm:gap-2 bg-surface h-8 sm:h-9.5 px-2 sm:px-3 rounded-compact text-xs sm:text-meta font-medium min-w-0" title={room.profile.nickname}>
            <Avatar profile={room.profile} size={26} className="w-5.5 h-5.5 sm:w-6.5 sm:h-6.5" authorAvatar={room.authorAvatar} authorAvatarMime={room.authorAvatarMime} />
            <span className="truncate">{room.profile.nickname}</span>
          </div>
        )}
        {!direct && room.profile && !room.profile.author && (
          <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
            <button
              type="button"
              className="btn-surface h-8 sm:h-9.5 px-2 sm:px-3 rounded-compact inline-flex items-center gap-1.5 sm:gap-2 text-xs sm:text-meta font-medium min-w-0"
              ref={nicknameButton}
              aria-label={messages.chat.editNicknameAria}
              aria-controls="chat-edit-name"
              aria-expanded={editingName}
              onClick={() => {
                if (editingName) {
                  if (!savingName) closeNickname()
                  return
                }
                setNickname(room.profile!.nickname)
                setNameError('')
                setEditingName(true)
              }}
            >
              <Avatar profile={room.profile} size={26} className="w-5.5 h-5.5 sm:w-6.5 sm:h-6.5" authorAvatar={room.authorAvatar} authorAvatarMime={room.authorAvatarMime} />
              <span className="min-w-0 sm:max-w-nickname truncate">{room.profile.nickname}</span>
              <span className="shrink-0 inline-flex"><EditPencilIcon size={13} /></span>
            </button>
            {userId && (
              <button
                type="button"
                className="btn-surface w-8 h-8 sm:w-9.5 sm:h-9.5 rounded-compact flex items-center justify-center shrink-0"
                aria-label={messages.chat.changeAvatarAria}
                title={messages.chat.changeAvatar}
                disabled={avatarUpload.uploading || avatarUpload.resetting}
                onClick={avatarUpload.openPicker}
              >
                <CameraIcon size={15} />
              </button>
            )}
          </div>
        )}
      </ChatHeader>

      {!direct && room.announcementUnread && (
        <button
          type="button"
          className="tactile shrink-0 w-full px-3.5 py-2 rounded-compact bg-missed-fill text-missed-ink text-xs font-medium flex items-center justify-between gap-2 text-left animate-badge-pop"
          onClick={openAnnouncements}
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <MegaphoneIcon size={14} />
            <span className="font-semibold shrink-0">{messages.chat.newAnnouncementNotice}</span>
            {room.latestAnnouncement?.title && (
              <span className="truncate opacity-85">· {room.latestAnnouncement.title}</span>
            )}
          </span>
          <span className="shrink-0 underline underline-offset-2">查看</span>
        </button>
      )}

      {!direct && userId && room.profile && !room.profile.author && (
        <input
          ref={avatarInputRef}
          type="file"
          accept="image/*"
          className="sr-only"
          onChange={(event) => void avatarUpload.onFileChange(event)}
        />
      )}

      {!direct && avatarUpload.error && !avatarUpload.source && (
        <p className="m-0 px-4 py-2 rounded-control bg-wrong-fill text-wrong-ink text-xs" role="alert">
          {avatarUpload.error}
        </p>
      )}

      {editingName && (
        <form
          id="chat-edit-name"
          className="p-3.5 rounded-option bg-surface shrink-0 flex flex-col gap-3"
          onSubmit={saveNickname}
          onKeyDown={(event) => { if (event.key === 'Escape' && !savingName && !event.nativeEvent.isComposing) closeNickname() }}
        >
          <div className="flex items-center gap-2 flex-wrap">
            <label htmlFor="chat-nickname" className="text-xs font-medium text-ink-secondary">{messages.chat.nicknameLabel}</label>
            <TextInput
              id="chat-nickname"
              ref={nicknameInput}
              className="h-9.5 flex-1 min-w-40 bg-canvas"
              value={nickname}
              onChange={(event) => setNickname(event.target.value)}
              maxLength={nicknameLimit}
              readOnly={savingName}
              required
            />
            <Button variant="surface" size="sm" className="h-9.5 px-3 bg-canvas text-xs" disabled={savingName} onClick={closeNickname}>
              {messages.common.cancel}
            </Button>
            <Button variant="cta" size="sm" type="submit" className="h-9.5 px-3.5 text-xs" disabled={savingName || !nickname.trim()}>
              {messages.common.save}
            </Button>
          </div>
          {userId && room.profile && !room.profile.author && (
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-0 border-solid border-surface-hover">
              <div className="flex items-center gap-2 text-xs text-ink-secondary">
                <Avatar profile={room.profile} size={28} authorAvatar={room.authorAvatar} authorAvatarMime={room.authorAvatarMime} />
                <span>{messages.chat.changeAvatar}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="surface"
                  size="xs"
                  className="bg-canvas"
                  disabled={avatarUpload.uploading || avatarUpload.resetting}
                  onClick={avatarUpload.openPicker}
                >
                  <CameraIcon size={13} />
                  {messages.chat.changeAvatar}
                </Button>
                {room.profile.avatarImageId && (
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={avatarUpload.uploading || avatarUpload.resetting}
                    onClick={() => void avatarUpload.resetAvatar()}
                  >
                    {messages.chat.resetAvatar}
                  </Button>
                )}
              </div>
            </div>
          )}
          {nameError && <p className="m-0 w-full text-xs text-wrong-ink" role="alert">{nameError}</p>}
        </form>
      )}

      {room.readError && (
        <div className="px-4 py-2.5 rounded-control bg-wrong-fill text-wrong-ink text-xs flex items-center justify-between" role="status">
          <span>{room.readError}</span>
          <Button variant="surface" size="xs" className="bg-canvas text-ink-primary" onClick={room.retry}>{messages.common.retry}</Button>
        </div>
      )}

      <div className="relative flex-1 min-h-0 flex flex-col">
        {!direct && nextMention && (
          <div className="absolute top-2 right-2 z-20 flex items-center gap-1 animate-badge-pop">
            <button
              type="button"
              disabled={jumpingMention}
              className="tactile h-8.5 pl-3 pr-2.5 rounded-full bg-selected-badge text-white text-xs font-semibold shadow-desktop inline-flex items-center gap-1.5"
              onClick={() => void jumpToNextMention()}
            >
              <span>
                {messages.chat.mentionedYou}
                {nextMention.isAll ? `（@${messages.chat.mentionedAllTag}）` : ''}
                {room.pendingMentions.length > 1 ? ` · ${room.pendingMentions.length}` : ''}
              </span>
              <span aria-hidden="true">↗</span>
            </button>
            <button
              type="button"
              className="tactile w-7 h-7 rounded-full bg-surface text-ink-secondary hover:bg-surface-hover text-xs flex items-center justify-center shadow-desktop"
              aria-label="关闭提醒"
              onClick={room.clearMentions}
            >
              ✕
            </button>
          </div>
        )}

        <div
          className="chat-log-viewport"
          ref={list}
          role="region"
          aria-label={messages.chat.messagesAria}
          tabIndex={0}
          onScroll={() => {
            const log = list.current
            if (!log) return
            nearBottom.current = log.scrollHeight - log.clientHeight - log.scrollTop < 64
            if (nearBottom.current) setNewMessages(false)
          }}
        >
          {room.hasOlder && (
            <div className="text-center py-1">
              <Button
                variant="surface"
                size="xs"
                className="h-8.5 px-3.5 rounded-micro"
                onClick={() => void room.loadOlder(rememberHistoryPosition)}
                disabled={room.loadingOlder}
              >
                {room.loadingOlder ? messages.common.loading : messages.chat.loadOlder}
              </Button>
              {room.historyError && <p className="m-0 mt-1 text-xs text-wrong-ink" role="alert">{room.historyError}</p>}
            </div>
          )}

          {room.messages.length > 0 || unconfirmed.length > 0 ? (
            <ol className="m-0 p-0 list-none flex flex-col gap-3">
              {room.messages.map((message, index) => (
                <Message
                  key={message.clientId ?? message.id}
                  message={message}
                  nickname={room.displayNickname(message)}
                  previous={room.messages[index - 1]}
                  authorAvatar={room.authorAvatar}
                  authorAvatarMime={room.authorAvatarMime}
                  highlighted={highlightedId === message.id}
                  onMention={() => mention(message)}
                />
              ))}
              {profile && unconfirmed.map((item) => (
                <Message
                  key={item.id}
                  message={{ ...profile, ...item, mine: true }}
                  nickname={profile.nickname}
                  previous={lastItem(room.messages)}
                  authorAvatar={room.authorAvatar}
                  authorAvatarMime={room.authorAvatarMime}
                  onMention={() => {}}
                  delivery={sendingId !== item.id ? (
                    <div className="flex items-center gap-2 text-xs text-wrong-ink mt-1" role="alert">
                      <span>{item.error ?? messages.chat.sendFallbackError}</span>
                      <button type="button" className="tactile underline" disabled={sending} onClick={() => void deliver(item)}>{messages.chat.resend}</button>
                      <button type="button" className="tactile underline" onClick={() => updateOutbox((before) => before?.filter(({ id }) => id !== item.id) ?? null)}>{messages.chat.remove}</button>
                    </div>
                  ) : (
                    <p className="m-0 text-xs text-ink-muted" role="status">{messages.chat.sendingStatus}</p>
                  )}
                />
              ))}
            </ol>
          ) : (
            !room.profile && !room.readError && (
              <p className="py-12 text-center text-sm text-ink-muted" role="status">{messages.chat.loadingMessages}</p>
            )
          )}
        </div>

        {newMessages && (
          <Button
            variant="cta"
            size="xs"
            className="animate-badge-pop absolute bottom-3 left-1/2 -translate-x-1/2 h-8.5 px-3.5 rounded-full shadow-desktop"
            onClick={scrollToLatest}
          >
            {messages.chat.jumpToLatest}
          </Button>
        )}
      </div>

      <form
        className="chat-composer-form"
        onSubmit={sendMessage}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && showEmoji) {
            setShowEmoji(false)
            emojiButton.current?.focus()
          }
        }}
      >
        <textarea
          ref={composer}
          className="chat-composer-input"
          aria-label={messages.chat.composerAria}
          placeholder={direct ? (room.profile?.author ? messages.chat.composerReplyPlaceholder : messages.chat.composerDirectPlaceholder) : messages.chat.composerPublicPlaceholder}
          rows={2}
          maxLength={messageLimit}
          value={draft}
          disabled={!room.profile}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing
              && window.matchMedia('(pointer: fine)').matches) {
              event.preventDefault()
              event.currentTarget.form?.requestSubmit()
            }
          }}
        />
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className="tactile w-9 h-9 rounded-micro bg-canvas text-ink-secondary hover:bg-surface-hover flex items-center justify-center"
              ref={emojiButton}
              title={messages.chat.insertEmoji}
              aria-label={messages.chat.insertEmoji}
              aria-expanded={showEmoji}
              aria-controls="chat-emoji-panel"
              disabled={!room.profile}
              onClick={() => setShowEmoji((open) => !open)}
            >
              <EmojiIcon />
            </button>
            <button
              className="tactile w-9 h-9 rounded-micro bg-canvas text-ink-secondary hover:bg-surface-hover flex items-center justify-center"
              type="button"
              aria-label={direct ? (room.peer && !room.peer.author ? messages.chat.mentionPeer : messages.chat.mentionAuthor) : messages.chat.mentionAi}
              disabled={!room.profile}
              onClick={() => mention(room.peer)}
            >
              <MentionIcon />
            </button>
            {!direct && room.profile?.author && (
              <button
                type="button"
                className="tactile h-9 px-2.5 rounded-micro bg-canvas text-missed-ink hover:bg-missed-fill text-xs font-semibold flex items-center justify-center"
                aria-label={messages.chat.mentionAllAria}
                title={messages.chat.mentionAllAria}
                disabled={!room.profile}
                onClick={() => insertText(`${allMembersMention} `, true)}
              >
                {messages.chat.mentionAllButton}
              </button>
            )}
            {draft.length >= messageLimit - 50 && (
              <span className="text-xs text-ink-muted tabular-nums ml-1">{draft.length}/{messageLimit}</span>
            )}
          </div>

          <Button variant="cta" size="md" className="px-4.5 rounded-micro text-control" type="submit" disabled={!room.profile || !draft.trim() || sending}>
            {messages.chat.send}
          </Button>
        </div>

        {showEmoji && (
          <div className="emoji-popover" ref={emojiPanel} id="chat-emoji-panel" aria-label={messages.chat.emojiPanelAria}>
            {emojis.map((emoji) => (
              <button key={emoji} type="button" className="tactile w-9 h-9 rounded-tag hover:bg-surface hover:scale-115 text-lg flex items-center justify-center" onClick={() => insertText(emoji)}>
                {emoji}
              </button>
            ))}
          </div>
        )}
      </form>
      <AvatarCropDrawer
        source={avatarUpload.source}
        uploading={avatarUpload.uploading}
        error={avatarUpload.error}
        onClose={avatarUpload.closeCropper}
        onRepick={avatarUpload.openPicker}
        onConfirm={(zoom, x, y) => void avatarUpload.confirmCrop(zoom, x, y)}
      />
      {!direct && userId && (
        <AnnouncementDialog
          open={announcementOpen}
          userId={userId}
          isAuthor={Boolean(room.profile?.author)}
          latest={room.latestAnnouncement}
          onClose={() => setAnnouncementOpen(false)}
          onPublished={(announcement, broadcast) => {
            room.applyAnnouncementUpdate(announcement, announcement.id, broadcast)
            void room.markAnnouncementRead(announcement.id).catch(() => {})
            onAnnouncementRead?.(false)
          }}
          onDeleted={(nextLatest) => {
            room.applyAnnouncementUpdate(nextLatest)
            if (!nextLatest) onAnnouncementRead?.(false)
          }}
        />
      )}
    </section>
  )
}
