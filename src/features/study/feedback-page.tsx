'use client'

import Image from 'next/image'
import { type ChangeEvent, type ClipboardEvent, type FormEvent, type MouseEventHandler, useEffect, useRef, useState } from 'react'
import { createUuid, withTimeoutSignal } from '@/browser-compat'
import { CrossIcon, ImagePlusIcon, MailboxIcon } from '@/components/icons'
import { ActionLink, Badge, Button, TextArea, UnreadDot } from '@/components/ui'
import { messages } from '@/config/messages'
import { siteConfig } from '@/config/site'
import { messageTime } from '@/features/chat/chat-page'
import { authorChatHash, unreadDescriptionId } from '@/features/chat/types'
import type { StoredFeedbackItem } from '@/app/api/feedback/route'
import { useTabDraft } from '@/use-tab-draft'
import { requestJson, StudyRequestError } from './api'
import {
  detectFeedbackImageType,
  feedbackImageAccept,
  feedbackMaxImageBytes,
  feedbackMaxImages,
  feedbackMaxLength,
  feedbackMaxTotalImageBytes,
  feedbackRatings,
} from './feedback'

export { MailboxIcon }

type FeedbackDraft = { rating: typeof feedbackRatings[number] | ''; message: string }
type FeedbackAttachment = {
  id: string
  previewUrl: string
  blob: Blob
  filename: string
  size: number
}

const emptyDraft: FeedbackDraft = { rating: '', message: '' }
const maxRawFileBytes = 25 * 1024 * 1024
const losslessThresholdBytes = 400 * 1024

function readFeedbackDraft(value: unknown): FeedbackDraft | null {
  const draft = value as Partial<FeedbackDraft> | null
  if (typeof draft?.message !== 'string') return null
  return { rating: feedbackRatings.find((rating) => rating === draft.rating) ?? '', message: draft.message.slice(0, feedbackMaxLength) }
}

function revokeObjectUrl(url: string) {
  if (url.startsWith('blob:')) URL.revokeObjectURL(url)
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new window.Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Failed to decode image'))
    image.src = src
  })
}

function canvasToJpegBlob(image: HTMLImageElement, maxEdge: number, quality: number): Promise<Blob | null> {
  const sourceWidth = image.naturalWidth || image.width
  const sourceHeight = image.naturalHeight || image.height
  if (!sourceWidth || !sourceHeight) return Promise.resolve(null)
  const scale = Math.min(1, maxEdge / Math.max(sourceWidth, sourceHeight))
  const width = Math.max(1, Math.round(sourceWidth * scale))
  const height = Math.max(1, Math.round(sourceHeight * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return Promise.resolve(null)
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, width, height)
  context.drawImage(image, 0, 0, width, height)
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality)
  })
}

async function prepareFeedbackImage(file: File): Promise<FeedbackAttachment> {
  const maxSingleMb = Math.round(feedbackMaxImageBytes / (1024 * 1024))
  if (file.size === 0) throw new Error(messages.feedback.imageReadError)
  if (file.size > maxRawFileBytes) throw new Error(messages.feedback.imageTooLargeError(maxSingleMb))

  const rawBytes = new Uint8Array(await file.arrayBuffer())
  const detectedRaw = detectFeedbackImageType(rawBytes)
  const rawBlob = detectedRaw ? new Blob([rawBytes], { type: detectedRaw.mime }) : file
  const objectUrl = URL.createObjectURL(rawBlob)
  let handoffUrl = false

  try {
    try {
      const image = await loadImageElement(objectUrl)
      const longestEdge = Math.max(image.naturalWidth || image.width, image.naturalHeight || image.height)

      if (detectedRaw && ((detectedRaw.ext === 'gif' && file.size <= feedbackMaxImageBytes)
        || (file.size <= losslessThresholdBytes && longestEdge <= 1600))) {
        handoffUrl = true
        return {
          id: createUuid(),
          previewUrl: objectUrl,
          blob: rawBlob,
          filename: `feedback.${detectedRaw.ext}`,
          size: rawBytes.byteLength,
        }
      }

      let encoded = await canvasToJpegBlob(image, 1600, 0.82)
      if (encoded && encoded.size > feedbackMaxImageBytes) {
        encoded = await canvasToJpegBlob(image, 1280, 0.68)
      }
      if (encoded && encoded.size <= feedbackMaxImageBytes) {
        const encodedBytes = new Uint8Array(await encoded.arrayBuffer())
        if (detectFeedbackImageType(encodedBytes)?.ext === 'jpg') {
          return {
            id: createUuid(),
            previewUrl: URL.createObjectURL(encoded),
            blob: encoded,
            filename: 'feedback.jpg',
            size: encoded.size,
          }
        }
      }
    } catch {
      // Fall back to validating original image bytes when Canvas/Image decoding is unavailable.
    }

    if (file.size > feedbackMaxImageBytes) {
      throw new Error(messages.feedback.imageTooLargeError(maxSingleMb))
    }
    if (!detectedRaw) throw new Error(messages.feedback.imageReadError)
    handoffUrl = true
    return {
      id: createUuid(),
      previewUrl: objectUrl,
      blob: rawBlob,
      filename: `feedback.${detectedRaw.ext}`,
      size: rawBytes.byteLength,
    }
  } finally {
    if (!handoffUrl) revokeObjectUrl(objectUrl)
  }
}

function AuthorFeedbackInbox({ userId }: { userId: string }) {
  const [items, setItems] = useState<StoredFeedbackItem[]>([])
  const [loaded, setLoaded] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)

  useEffect(() => {
    let active = true
    void requestJson<{ items: StoredFeedbackItem[] }>(siteConfig.api.feedback, {
      headers: { [siteConfig.api.accountHeader]: userId },
    }).then((res) => {
      if (!active) return
      setItems(res.items)
      setError('')
      setLoaded(true)
      setRefreshing(false)
    }, (failure: unknown) => {
      if (!active) return
      setError(failure instanceof StudyRequestError ? failure.message : '加载反馈列表失败，请重试。')
      setLoaded(true)
      setRefreshing(false)
    })
    return () => { active = false }
  }, [refreshTick, userId])

  if (!loaded && items.length === 0) {
    return <p className="py-10 text-center text-sm text-ink-muted" role="status">{messages.common.loading}</p>
  }

  return (
    <div className="flex flex-col gap-3.5 pb-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-ink-muted">共 {items.length} 条站内反馈</span>
        <Button
          variant="surface"
          size="xs"
          disabled={refreshing}
          onClick={() => {
            setRefreshing(true)
            setRefreshTick((value) => value + 1)
          }}
        >
          {refreshing ? '刷新中…' : '刷新'}
        </Button>
      </div>
      {error && <p className="m-0 text-xs text-wrong-ink" role="alert">{error}</p>}
      {items.length === 0 ? (
        <p className="py-10 text-center text-sm text-ink-muted">暂无收到的站内反馈</p>
      ) : (
        items.map((item) => (
          <article key={item.id} className="p-4 rounded-option bg-surface flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge tone="selected" size="status">#{item.id} · {item.rating}</Badge>
                <span className="text-xs font-semibold text-ink-primary">{item.nickname || '未设昵称'}</span>
                <span className="text-xs text-ink-muted break-all">{item.userEmail}</span>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={item.mailStatus === 'sent' ? 'correct' : 'missed'} size="status">
                  {item.mailStatus === 'sent' ? '邮件已发' : item.mailStatus === 'pending' ? '邮件发送中' : '邮件未发'}
                </Badge>
                <time className="text-micro text-ink-muted" dateTime={item.createdAt}>{messageTime(item.createdAt)}</time>
              </div>
            </div>
            {item.message ? (
              <p className="m-0 text-body text-ink-primary leading-relaxed whitespace-pre-wrap">{item.message}</p>
            ) : (
              <p className="m-0 text-xs text-ink-muted">（仅评分，未填写文字）</p>
            )}
            {item.images.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {item.images.map((image) => {
                  const src = `${siteConfig.api.feedback}?imageId=${encodeURIComponent(image.id)}`
                  return (
                    <a key={image.id} href={src} target="_blank" rel="noreferrer" className="block w-24 h-24 rounded-compact overflow-hidden bg-canvas">
                      <Image src={src} alt={image.filename} width={96} height={96} unoptimized className="w-full h-full object-cover" />
                    </a>
                  )
                })}
              </div>
            )}
          </article>
        ))
      )}
    </div>
  )
}

export function FeedbackPage({ pathname, userId, author = false, active, unread, onBack, warmAuthorChat, onOpenAuthorChat }: {
  pathname: string
  userId: string
  author?: boolean
  active: boolean
  unread: boolean
  onBack: MouseEventHandler<HTMLAnchorElement>
  warmAuthorChat: () => void
  onOpenAuthorChat: MouseEventHandler<HTMLAnchorElement>
}) {
  const [authorTab, setAuthorTab] = useState<'inbox' | 'form'>('inbox')
  const heading = useRef<HTMLHeadingElement>(null)
  const messageInput = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const resizeStart = useRef<{ y: number; height: number } | null>(null)
  const [messageHeight, setMessageHeight] = useState<number>()
  const { value, snapshot, save, clear } = useTabDraft(siteConfig.storageKeys.feedbackDraft(userId), readFeedbackDraft)
  const draft = value ?? emptyDraft
  const { rating, message } = draft
  const [images, setImages] = useState<FeedbackAttachment[]>([])
  const imagesRef = useRef<FeedbackAttachment[]>([])
  const [preparingImages, setPreparingImages] = useState(false)
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent'>('idle')
  const [error, setError] = useState('')

  useEffect(() => {
    imagesRef.current = images
  }, [images])

  useEffect(() => () => {
    for (const item of imagesRef.current) revokeObjectUrl(item.previewUrl)
  }, [])

  useEffect(() => {
    if (!active) return
    heading.current?.focus({ preventScroll: true })
  }, [active])

  function resizeMessage(height: number) {
    const maximum = (window.visualViewport?.height ?? window.innerHeight) * 0.65
    setMessageHeight(Math.round(Math.max(112, Math.min(maximum, height))))
  }

  async function addFiles(fileList: File[]) {
    if (!fileList.length || status === 'sending') return
    const remainingSlots = feedbackMaxImages - images.length
    if (remainingSlots <= 0) {
      setError(messages.feedback.imageLimitNotice(feedbackMaxImages))
      return
    }

    const overflow = fileList.length > remainingSlots
    const picked = fileList.slice(0, remainingSlots)
    setPreparingImages(true)
    setError('')

    const added: FeedbackAttachment[] = []
    let runningBytes = images.reduce((sum, item) => sum + item.size, 0)
    let issue = overflow ? messages.feedback.imageLimitNotice(feedbackMaxImages) : ''
    const maxTotalMb = Math.round(feedbackMaxTotalImageBytes / (1024 * 1024))

    for (const file of picked) {
      try {
        const prepared = await prepareFeedbackImage(file)
        if (runningBytes + prepared.size > feedbackMaxTotalImageBytes) {
          revokeObjectUrl(prepared.previewUrl)
          issue = messages.feedback.imageTotalTooLargeError(maxTotalMb)
          break
        }
        runningBytes += prepared.size
        added.push(prepared)
      } catch (failure) {
        issue = failure instanceof Error && failure.message ? failure.message : messages.feedback.imageReadError
      }
    }

    if (added.length) {
      setImages((previous) => [...previous, ...added].slice(0, feedbackMaxImages))
    }
    if (issue) setError(issue)
    setPreparingImages(false)
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const files = event.currentTarget.files ? Array.from(event.currentTarget.files) : []
    event.currentTarget.value = ''
    if (files.length) void addFiles(files)
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (status === 'sending' || preparingImages) return
    const files = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith('image/'))
    if (!files.length) return
    event.preventDefault()
    void addFiles(files)
  }

  function removeImage(id: string) {
    if (status === 'sending') return
    setImages((previous) => {
      const removed = previous.find((item) => item.id === id)
      if (removed) revokeObjectUrl(removed.previewUrl)
      return previous.filter((item) => item.id !== id)
    })
    setError('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (status !== 'idle' || preparingImages) return
    const content = message.trim()
    if (!rating) {
      setError(messages.feedback.pickRatingError)
      return
    }

    setError('')
    setStatus('sending')
    const timeoutMs = images.length > 0
      ? siteConfig.timings.feedbackWithImagesTimeoutMs
      : siteConfig.timings.feedbackTimeoutMs
    const { signal, cleanup } = withTimeoutSignal(timeoutMs)

    try {
      if (images.length > 0) {
        const formData = new FormData()
        formData.append('rating', rating)
        formData.append('message', content)
        for (const item of images) {
          formData.append('images', item.blob, item.filename)
        }
        await requestJson(siteConfig.api.feedback, {
          method: 'POST',
          headers: { [siteConfig.api.accountHeader]: userId },
          body: formData,
          signal,
        })
      } else {
        await requestJson(siteConfig.api.feedback, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', [siteConfig.api.accountHeader]: userId },
          body: JSON.stringify({ rating, message: content }),
          signal,
        })
      }
      clear(snapshot)
      for (const item of images) revokeObjectUrl(item.previewUrl)
      setImages([])
      setStatus('sent')
    } catch (failure) {
      setError(failure instanceof StudyRequestError ? failure.message : messages.feedback.submitFallbackError)
      setStatus('idle')
    } finally {
      cleanup()
    }
  }

  const busy = status === 'sending' || preparingImages

  return (
    <section className="max-w-feedback w-full mx-auto py-2 flex flex-1 min-h-0 flex-col overflow-y-auto overscroll-contain no-scrollbar px-1" aria-labelledby="feedback-title">
      <ActionLink variant="surface" size="sm" className="mb-5 self-start shrink-0" href={pathname} onClick={onBack}>
        {messages.common.backToPractice}
      </ActionLink>

      <div className="shrink-0 flex items-start justify-between gap-3 flex-wrap mb-6">
        <div className="flex items-center gap-2.5">
          <MailboxIcon size={siteConfig.limits.mailboxHeaderSize} />
          <h1 id="feedback-title" ref={heading} tabIndex={-1} className="font-serif m-0 text-page-title font-bold outline-none">
            {messages.feedback.title}
          </h1>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {author && (
            <Button
              variant={authorTab === 'inbox' ? 'cta' : 'surface'}
              size="md"
              onClick={() => setAuthorTab((prev) => (prev === 'inbox' ? 'form' : 'inbox'))}
            >
              {authorTab === 'inbox' ? '切到提交页' : '收到的反馈'}
            </Button>
          )}
          <ActionLink
            variant="surface"
            size="md"
            className="relative"
            href={authorChatHash}
            aria-describedby={unread ? unreadDescriptionId : undefined}
            onPointerEnter={warmAuthorChat}
            onPointerDown={warmAuthorChat}
            onFocus={warmAuthorChat}
            onClick={onOpenAuthorChat}
          >
            {messages.feedback.authorChat}
            {unread && <UnreadDot />}
          </ActionLink>
        </div>
      </div>

      {author && authorTab === 'inbox' ? (
        <AuthorFeedbackInbox userId={userId} />
      ) : (
      <>

      <p className="shrink-0 m-0 mb-7 text-control text-ink-secondary">
        紧急情况请联系 QQ 邮箱：<a className="text-ink-secondary underline underline-offset-2 hover:text-ink-primary" href={`mailto:${siteConfig.feedbackEmail}`}>{siteConfig.feedbackEmail}</a>
      </p>

      <div
        className={status === 'sent' ? 'p-6 rounded-option bg-correct-fill text-correct-ink' : 'sr-only'}
        role="status"
      >
        {status === 'sent' && (
          <>
            <p className="m-0 text-action font-semibold">{messages.feedback.sentTitle}</p>
            <p className="m-0 mt-1.5 text-control">{messages.feedback.sentSubtitle}</p>
            <Button variant="surface" size="sm" className="mt-4" onClick={() => setStatus('idle')}>
              {messages.feedback.writeAnother}
            </Button>
          </>
        )}
      </div>
      {status !== 'sent' && (
        <form className="flex flex-1 flex-col gap-5" onSubmit={(event) => void submit(event)}>
          <fieldset className="m-0 min-w-0 p-0 border-0" disabled={status === 'sending'}>
            <legend className="text-body font-medium text-ink-primary">{messages.feedback.ratingLabel}</legend>
            <div className="relative isolate mt-3 grid grid-cols-5">
              <span aria-hidden="true" className="absolute top-4 left-1/10 right-1/10 h-px bg-progress-track" />
              {feedbackRatings.map((option) => (
                <label key={option} className="relative flex min-h-12 cursor-pointer flex-col items-center gap-1.5 py-2 text-meta text-ink-secondary">
                  <input type="radio" name="rating" value={option} checked={rating === option} required
                    className="m-0 h-4 w-4 accent-black dark:accent-white"
                    onChange={() => { setError(''); save({ ...draft, rating: option }) }} />
                  <span lang={option === 'NPC' ? 'en' : undefined} className={rating === option ? 'font-semibold text-ink-primary' : ''}>{option}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="flex flex-1 flex-col">
            <label htmlFor="feedback-message" className="block mb-2.5 text-body font-medium text-ink-primary">
              {messages.feedback.messageLabel}<span className="ml-2 text-xs font-normal text-ink-secondary">选填</span>
            </label>
            <TextArea ref={messageInput} id="feedback-message" name="message" rows={5}
              className={`block !resize-none ${messageHeight === undefined ? 'flex-1' : ''}`}
              style={messageHeight === undefined ? undefined : { height: messageHeight }}
              maxLength={feedbackMaxLength}
              placeholder={messages.feedback.messagePlaceholder} value={message} readOnly={status === 'sending'}
              onPaste={handlePaste}
              onChange={(event) => save({ ...draft, message: event.target.value })} />
            <div
              role="separator"
              tabIndex={0}
              aria-label="调整意见输入框高度"
              aria-controls="feedback-message"
              className="self-end grid place-items-center w-11 h-8 cursor-ns-resize touch-none text-ink-secondary"
              onPointerDown={(event) => {
                if (event.button !== 0 || !messageInput.current) return
                resizeStart.current = { y: event.clientY, height: messageInput.current.offsetHeight }
                event.currentTarget.setPointerCapture(event.pointerId)
              }}
              onPointerMove={(event) => {
                const start = resizeStart.current
                if (start) resizeMessage(start.height + event.clientY - start.y)
              }}
              onLostPointerCapture={() => { resizeStart.current = null }}
              onKeyDown={(event) => {
                if (!messageInput.current || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
                event.preventDefault()
                resizeMessage(messageInput.current.offsetHeight + (event.key === 'ArrowUp' ? -24 : 24))
              }}
            >
              <span aria-hidden="true" className="w-5 h-1 rounded-full bg-handle" />
            </div>
          </div>

          <div className="flex flex-col gap-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <label htmlFor="feedback-images" className="text-body font-medium text-ink-primary">
                {messages.feedback.imagesLabel}
                <span className="ml-2 text-xs font-normal text-ink-secondary">
                  {messages.feedback.imagesOptionalHint(feedbackMaxImages)}
                </span>
              </label>
              <span className="text-xs tabular-nums text-ink-secondary">
                {preparingImages ? messages.feedback.processingImages : `${images.length} / ${feedbackMaxImages}`}
              </span>
            </div>

            <input
              ref={fileInput}
              id="feedback-images"
              type="file"
              accept={feedbackImageAccept}
              multiple
              className="sr-only"
              disabled={busy || images.length >= feedbackMaxImages}
              onChange={handleFileChange}
            />

            <div className="flex flex-wrap items-center gap-2.5">
              {images.map((item, index) => (
                <div key={item.id} className="relative w-22 h-22 rounded-control overflow-hidden bg-surface shrink-0">
                  <Image
                    src={item.previewUrl}
                    alt={messages.feedback.imagePreviewAlt(index + 1)}
                    width={88}
                    height={88}
                    unoptimized
                    className="w-full h-full object-cover"
                  />
                  <button
                    type="button"
                    disabled={status === 'sending'}
                    aria-label={messages.feedback.removeImageAria(index + 1)}
                    onClick={() => removeImage(item.id)}
                    className="tactile absolute top-1 right-1 w-6 h-6 rounded-full bg-cta text-cta-ink flex items-center justify-center opacity-90 hover:opacity-100"
                  >
                    <CrossIcon />
                  </button>
                </div>
              ))}

              {images.length < feedbackMaxImages && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => fileInput.current?.click()}
                  className="btn-surface w-22 h-22 rounded-control flex flex-col items-center justify-center gap-1 text-xs font-medium text-ink-secondary shrink-0"
                >
                  <ImagePlusIcon />
                  <span>{messages.feedback.addImagesButton}</span>
                </button>
              )}
            </div>
          </div>

          {error && <p className="m-0 text-meta text-wrong-ink" role="alert">{error}</p>}

          <div className="mt-auto flex items-center justify-between gap-3">
            <span className="text-meta tabular-nums text-ink-secondary">{message.length} / {feedbackMaxLength}</span>
            <Button type="submit" variant="cta" size="lg" className="px-7" disabled={busy} aria-busy={status === 'sending'}>
              {status === 'sending' ? messages.feedback.submitting : messages.feedback.submitButton}
            </Button>
          </div>
        </form>
      )}
      </>
      )}
    </section>
  )
}
