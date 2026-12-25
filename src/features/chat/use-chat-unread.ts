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
  const version = useRef(0)
  const sharedVersion = useRef(0)
  const allUnreadShown = unread && sharedUnread
  const updateUnread = useCallback((next: boolean) => {
    version.current += 1
    setUnread(next)
  }, [])
  const updateSharedUnread = useCallback((next: boolean) => {
    sharedVersion.current += 1
    setSharedUnread(next)
  }, [])

  useEffect(() => {
    if (paused || (!inFeedback && allUnreadShown)) return
    const stop = new AbortController()
    let polling = false
    let quietPolls = 0
    let lastCheckedAt = 0
    let lastUnread: boolean | undefined
    let lastSharedUnread: boolean | undefined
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
      let stopPolling = false
      const { signal, cleanup } = withTimeoutSignal(12_000, stop.signal)
      try {
        const result = await requestJson<{ unread: boolean; sharedUnread: boolean }>(`${authorChatPath}?withShared=1`, {
          headers: { 'X-Study-Account': userId },
          signal,
        })
        if (stop.signal.aborted) return
        if (version.current === revision) setUnread(result.unread)
        if (sharedVersion.current === sharedRevision) setSharedUnread(result.sharedUnread)
        const isFirst = lastUnread === undefined
        const changed = !isFirst && (result.unread !== lastUnread || result.sharedUnread !== lastSharedUnread)
        lastUnread = result.unread
        lastSharedUnread = result.sharedUnread
        if (!inFeedback && result.unread && result.sharedUnread) stopPolling = true
        else quietPolls = isFirst || changed ? 0 : quietPolls + 1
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

  return { unread, sharedUnread, updateUnread, updateSharedUnread }
}
