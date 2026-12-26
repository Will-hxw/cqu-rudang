'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { withTimeoutSignal } from '@/browser-compat'
import { requestJson } from '@/features/study/api'
import { authorChatPath } from './types'

const studyPollBackoffMs = [60_000, 120_000, 180_000, 300_000] as const
const feedbackPollMs = 45_000
const focusCooldownMs = 45_000

export function useChatUnread(userId: string, inFeedback: boolean, paused = false) {
  const [unread, setUnread] = useState(false)
  const [sharedUnread, setSharedUnread] = useState(false)
  const [sharedMentionUnread, setSharedMentionUnread] = useState(false)
  const [announcementUnread, setAnnouncementUnread] = useState(false)
  const version = useRef(0)
  const sharedVersion = useRef(0)
  const announcementVersion = useRef(0)
  const allUnreadShown = unread && sharedUnread && sharedMentionUnread && announcementUnread

  const updateUnread = useCallback((next: boolean) => {
    version.current += 1
    setUnread(next)
  }, [])

  const updateSharedUnread = useCallback((next: boolean) => {
    sharedVersion.current += 1
    setSharedUnread(next)
    if (!next) setSharedMentionUnread(false)
  }, [])

  const updateAnnouncementUnread = useCallback((next: boolean) => {
    announcementVersion.current += 1
    setAnnouncementUnread(next)
  }, [])

  useEffect(() => {
    if (paused || (!inFeedback && allUnreadShown)) return
    const stop = new AbortController()
    let polling = false
    let quietPolls = 0
    let lastCheckedAt = 0
    let lastSignature: string | undefined
    let timer: ReturnType<typeof setTimeout>
    function nextDelay() {
      if (inFeedback) return feedbackPollMs
      return studyPollBackoffMs[Math.min(quietPolls, studyPollBackoffMs.length - 1)]
    }
    async function refresh() {
      clearTimeout(timer)
      if (polling || stop.signal.aborted || document.hidden || !navigator.onLine) return
      polling = true
      lastCheckedAt = Date.now()
      const revision = version.current
      const sharedRevision = sharedVersion.current
      const annRevision = announcementVersion.current
      let stopPolling = false
      const { signal, cleanup } = withTimeoutSignal(12_000, stop.signal)
      try {
        const result = await requestJson<{
          unread: boolean
          sharedUnread: boolean
          sharedMessageUnread?: boolean
          sharedMentionUnread?: boolean
          announcementUnread?: boolean
        }>(`${authorChatPath}?withShared=1`, {
          headers: { 'X-Study-Account': userId },
          signal,
        })
        if (stop.signal.aborted) return
        const messageUnread = result.sharedMessageUnread ?? result.sharedUnread
        if (version.current === revision) setUnread(result.unread)
        if (sharedVersion.current === sharedRevision) {
          setSharedUnread(messageUnread)
          setSharedMentionUnread(Boolean(result.sharedMentionUnread))
        }
        if (announcementVersion.current === annRevision) {
          setAnnouncementUnread(Boolean(result.announcementUnread))
        }
        const signature = `${result.unread}:${messageUnread}:${Boolean(result.sharedMentionUnread)}:${Boolean(result.announcementUnread)}`
        const isFirst = lastSignature === undefined
        const changed = !isFirst && signature !== lastSignature
        lastSignature = signature
        if (!inFeedback && result.unread && messageUnread && result.sharedMentionUnread && result.announcementUnread) {
          stopPolling = true
        } else {
          quietPolls = isFirst || changed ? 0 : quietPolls + 1
        }
      } catch {
        quietPolls += 1
      } finally {
        cleanup()
        polling = false
        if (!stopPolling && !stop.signal.aborted && !document.hidden && navigator.onLine) {
          timer = setTimeout(refresh, nextDelay())
        }
      }
    }
    function wake() {
      if (document.hidden || !navigator.onLine) return
      quietPolls = 0
      if (Date.now() - lastCheckedAt < focusCooldownMs) return
      void refresh()
    }
    if (inFeedback) void refresh()
    else timer = setTimeout(refresh, 2800)
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('focus', wake)
    window.addEventListener('online', wake)
    return () => {
      stop.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('focus', wake)
      window.removeEventListener('online', wake)
    }
  }, [allUnreadShown, inFeedback, paused, userId])

  return {
    unread,
    sharedUnread: sharedUnread || sharedMentionUnread || announcementUnread,
    sharedMentionUnread,
    announcementUnread,
    updateUnread,
    updateSharedUnread,
    updateAnnouncementUnread,
  }
}
