'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createUuid } from '@/browser-compat'
import { type Attempt, StudyRequestError, writeJson } from './api'

type PendingAttempt = Attempt & { createdAt: number; correct?: boolean }
type AttemptResult = { eventId: string; status: 'saved' | 'unavailable' | 'invalid_options' | 'conflict'; correct?: boolean }

function queuePrefix(userId: string) {
  return `cqu-study-attempt:${userId}:`
}

function isPendingAttempt(value: unknown): value is PendingAttempt {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Record<string, unknown>
  return typeof candidate.eventId === 'string' && candidate.eventId.length > 0
    && typeof candidate.questionId === 'string' && candidate.questionId.length > 0
    && Array.isArray(candidate.optionIds) && candidate.optionIds.every((id) => typeof id === 'string')
    && candidate.mode === 'practice'
    && typeof candidate.createdAt === 'number' && Number.isFinite(candidate.createdAt)
    && (candidate.contentRevision === undefined || typeof candidate.contentRevision === 'string')
    && (candidate.correct === undefined || typeof candidate.correct === 'boolean')
}

function readQueue(prefix: string) {
  const items: PendingAttempt[] = []
  const corruptKeys: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (!key?.startsWith(prefix)) continue
    const text = localStorage.getItem(key)
    if (!text) {
      corruptKeys.push(key)
      continue
    }
    try {
      const parsed: unknown = JSON.parse(text)
      if (isPendingAttempt(parsed)) items.push(parsed)
      else corruptKeys.push(key)
    } catch {
      corruptKeys.push(key)
    }
  }
  for (const key of corruptKeys) {
    try { localStorage.removeItem(key) } catch { /* Ignore storage cleanup failure. */ }
  }
  return items.sort((a, b) => a.createdAt - b.createdAt || a.eventId.localeCompare(b.eventId))
}

export type SyncedAttemptItem = { questionId: string; correct?: boolean }

const attemptBatchFlushSize = 5
const attemptBatchFlushDelayMs = 5_000

export function useAttemptQueue(userId: string, onSynced: (synced?: SyncedAttemptItem[]) => void) {
  const prefix = queuePrefix(userId)
  const busy = useRef(false)
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const syncedQuestions = useRef(new Set<string>())
  const [status, setStatus] = useState<'idle' | 'pending' | 'synced' | 'error' | 'rejected'>('idle')
  const [rejections, setRejections] = useState<Record<string, string>>({})
  const [queueVersion, setQueueVersion] = useState(0)

  const flush = useCallback(async (keepalive = false) => {
    if (flushTimer.current) {
      clearTimeout(flushTimer.current)
      flushTimer.current = null
    }
    if (busy.current) return
    busy.current = true
    try {
      let queue = readQueue(prefix)
      if (!queue.length) return
      setStatus('pending')
      if (!navigator.onLine) return
      let rejected = false
      const syncedBatch: SyncedAttemptItem[] = []
      const sendBatch = async (batch: PendingAttempt[]) => {
        const events = batch.map(({ eventId, questionId, optionIds, mode, contentRevision }) => ({ eventId, questionId, optionIds, mode, contentRevision }))
        const { results } = await writeJson<{ results: AttemptResult[] }>('/api/attempts/batch', userId, 'POST', { ownerId: userId, events }, keepalive)
        const byId = new Map(results.map((result) => [result.eventId, result]))
        const failed: Record<string, string> = {}
        for (const item of batch) {
          const outcome = byId.get(item.eventId)
          if (!outcome) throw new Error('Attempt response incomplete')
          if (outcome.status !== 'saved') failed[item.eventId] = item.questionId
          else {
            syncedQuestions.current.add(item.questionId)
            syncedBatch.push({ questionId: item.questionId, correct: outcome.correct })
          }
          localStorage.removeItem(`${prefix}${item.eventId}`)
        }
        if (Object.keys(failed).length) {
          rejected = true
          setRejections((previous) => ({ ...previous, ...failed }))
        }
        setQueueVersion((value) => value + 1)
      }
      while (queue.length) {
        const batch = queue.slice(0, 20)
        try {
          await sendBatch(batch)
        } catch (error) {
          if (!(error instanceof StudyRequestError) || error.status !== 400) throw error
          const failed: Record<string, string> = {}
          for (const item of batch) {
            try {
              await sendBatch([item])
            } catch (singleError) {
              if (singleError instanceof StudyRequestError && singleError.status === 400) {
                failed[item.eventId] = item.questionId
                localStorage.removeItem(`${prefix}${item.eventId}`)
              } else {
                throw singleError
              }
            }
          }
          if (Object.keys(failed).length) {
            rejected = true
            setRejections((previous) => ({ ...previous, ...failed }))
            setQueueVersion((value) => value + 1)
          }
        }
        queue = readQueue(prefix)
      }
      setStatus(rejected ? 'rejected' : 'synced')
      onSynced(syncedBatch)
    } catch (error) {
      if (error instanceof StudyRequestError) setStatus('error')
      else setStatus(navigator.onLine ? 'error' : 'pending')
    } finally {
      busy.current = false
    }
  }, [onSynced, prefix, userId])

  useEffect(() => {
    const sync = () => { void flush() }
    const leave = () => { void flush(true) }
    const onVisibilityChange = () => {
      if (document.hidden) void flush(true)
    }
    const initialSync = setTimeout(sync, 0)
    window.addEventListener('online', sync)
    window.addEventListener('focus', sync)
    window.addEventListener('pagehide', leave)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      clearTimeout(initialSync)
      if (flushTimer.current) {
        clearTimeout(flushTimer.current)
        flushTimer.current = null
        void flush(true)
      }
      window.removeEventListener('online', sync)
      window.removeEventListener('focus', sync)
      window.removeEventListener('pagehide', leave)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [flush])

  function enqueue(questionId: string, optionIds: string[], contentRevision?: string, correct?: boolean) {
    const item: PendingAttempt = {
      eventId: createUuid(),
      mode: 'practice',
      questionId,
      optionIds,
      contentRevision,
      createdAt: Date.now(),
      ...(correct !== undefined ? { correct } : {}),
    }
    try {
      localStorage.setItem(`${prefix}${item.eventId}`, JSON.stringify(item))
    } catch {
      setStatus('error')
      return null
    }
    setStatus('pending')
    setQueueVersion((value) => value + 1)
    if (readQueue(prefix).length >= attemptBatchFlushSize) {
      void flush()
    } else {
      if (flushTimer.current) clearTimeout(flushTimer.current)
      flushTimer.current = setTimeout(() => { void flush() }, attemptBatchFlushDelayMs)
    }
    return item.eventId
  }

  const recentlyAttemptedIds = useCallback(() => {
    void queueVersion
    const ids = new Set(syncedQuestions.current)
    try {
      for (const item of readQueue(prefix)) ids.add(item.questionId)
    } catch { /* Answers already synced in this session are still available. */ }
    return ids
  }, [prefix, queueVersion])

  const pendingCounts = useCallback(() => {
    void queueVersion
    const counts = new Map<string, { attempts: number; correct: number }>()
    try {
      for (const item of readQueue(prefix)) {
        const current = counts.get(item.questionId) ?? { attempts: 0, correct: 0 }
        current.attempts += 1
        if (item.correct) current.correct += 1
        counts.set(item.questionId, current)
      }
    } catch { /* Ignore storage access errors. */ }
    return counts
  }, [prefix, queueVersion])

  return { enqueue, flush, status, rejections, queueVersion, recentlyAttemptedIds, pendingCounts }
}
