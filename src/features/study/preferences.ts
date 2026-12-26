'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { siteConfig } from '@/config/site'
import { questionUrl, requestJson, StudyRequestError } from './api'
import type { LibraryList, LibraryView } from './library-view'
export { libraryPageSizes, readLibraryView, type LibraryList, type LibraryView } from './library-view'

export type StudyPreferences = Record<string, unknown>

function libraryFields(value: unknown) {
  return (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>
}

function mergePreferences(values: StudyPreferences, edits: StudyPreferences): StudyPreferences {
  const merged = { ...values }
  for (const [name, value] of Object.entries(edits)) {
    merged[name] = name.startsWith('library:') ? { ...libraryFields(merged[name]), ...libraryFields(value) } : value
  }
  return merged
}

export function libraryPath(list: LibraryList, view: LibraryView, q = view.search.trim()) {
  const status = list === 'all' ? view.status : list
  return questionUrl({
    topic: view.topic,
    type: view.type,
    q: list === 'all' ? q : '',
    status,
    practice: list === 'all' && Boolean(status),
    offset: view.page ? view.page * view.limit : undefined,
    limit: view.limit,
  })
}

const subscribe = () => () => {}
const client = () => true
const server = () => false

export function useStudyPreferencesReady() {
  return useSyncExternalStore(subscribe, client, server)
}

export function readStudyPreference(key: string): unknown {
  try {
    const text = localStorage.getItem(key)
    return text === null ? undefined : JSON.parse(text)
  } catch { return undefined }
}

export function writeStudyPreference(key: string, value: unknown) {
  try {
    if (value === undefined) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
  } catch { /* The current view keeps its in-memory settings. */ }
}

export function useAccountStudyPreferences(userId: string, remote: StudyPreferences | undefined, loading: boolean) {
  const key = siteConfig.storageKeys.studyPreferences(userId)
  const hydrated = useStudyPreferencesReady()
  const [stored] = useState(() => readStudyPreference(key) as { values?: StudyPreferences; pending?: StudyPreferences } | undefined)
  const [confirmed, setConfirmed] = useState<StudyPreferences>({})
  const [lastRemote, setLastRemote] = useState(remote)
  const [pending, setPending] = useState<StudyPreferences>(stored?.pending ?? {})
  const [syncFailed, setSyncFailed] = useState(false)
  const queue = useRef<StudyPreferences>(stored?.pending ?? {})
  const cache = useRef<StudyPreferences>(stored?.values ?? remote ?? {})
  const active = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  if (remote && remote !== lastRemote) {
    setLastRemote(remote)
    setConfirmed((previous) => Object.fromEntries(Object.entries(previous).filter(([name]) => !name.startsWith('library:'))))
  }

  const persist = useCallback(() => writeStudyPreference(key, { values: cache.current, pending: queue.current }), [key])
  const flush = useCallback(async (keepalive = false) => {
    if (active.current || !navigator.onLine || !Object.keys(queue.current).length) return
    active.current = true
    try {
      while (Object.keys(queue.current).length) {
        const batch = Object.fromEntries(Object.entries(queue.current).slice(0, 32))
        let saved: { preferences?: StudyPreferences }
        try {
          saved = await requestJson<{ preferences?: StudyPreferences }>('/api/me/preferences', {
            method: 'PUT', keepalive, headers: { 'Content-Type': 'application/json', 'X-Study-Account': userId },
            body: JSON.stringify(batch),
          })
        } catch (error) {
          if (!(error instanceof StudyRequestError) || error.status !== 400) throw error
          // Drop unrecoverable 400 preference entries so subsequent healthy edits keep syncing.
          for (const [name, value] of Object.entries(batch)) {
            if (Object.keys(batch).length === 1) {
              if (queue.current[name] === value) delete queue.current[name]
              continue
            }
            try {
              const single = await requestJson<{ preferences?: StudyPreferences }>('/api/me/preferences', {
                method: 'PUT', keepalive, headers: { 'Content-Type': 'application/json', 'X-Study-Account': userId },
                body: JSON.stringify({ [name]: value }),
              })
              const acknowledged = single.preferences ?? { [name]: value }
              cache.current = mergePreferences(mergePreferences(cache.current, acknowledged), queue.current)
              setConfirmed((previous) => mergePreferences(previous, acknowledged))
            } catch (singleError) {
              if (!(singleError instanceof StudyRequestError) || singleError.status !== 400) throw singleError
            }
            if (queue.current[name] === value) delete queue.current[name]
            else if (name.startsWith('library:')) {
              const sent = libraryFields(value)
              const rest = Object.fromEntries(Object.entries(libraryFields(queue.current[name])).filter(([field, next]) => next !== sent[field]))
              if (Object.keys(rest).length) queue.current[name] = rest
              else delete queue.current[name]
            }
          }
          setPending({ ...queue.current })
          persist()
          continue
        }
        for (const [name, value] of Object.entries(batch)) {
          if (queue.current[name] === value) delete queue.current[name]
          else if (name.startsWith('library:')) {
            const sent = libraryFields(value)
            const rest = Object.fromEntries(Object.entries(libraryFields(queue.current[name])).filter(([field, next]) => next !== sent[field]))
            if (Object.keys(rest).length) queue.current[name] = rest
            else delete queue.current[name]
          }
        }
        const acknowledged = saved.preferences ?? batch
        cache.current = mergePreferences(mergePreferences(cache.current, acknowledged), queue.current)
        setConfirmed((previous) => mergePreferences(previous, acknowledged))
        setPending({ ...queue.current })
        persist()
      }
      setSyncFailed(false)
    } catch {
      setSyncFailed(true)
    } finally {
      active.current = false
    }
  }, [persist, userId])

  useEffect(() => {
    if (!remote) return
    cache.current = mergePreferences(mergePreferences(remote, confirmed), queue.current)
    persist()
  }, [confirmed, persist, remote])

  useEffect(() => {
    const retry = () => { void flush() }
    const leave = () => { void flush(true) }
    const onVisibilityChange = () => {
      if (document.hidden) void flush(true)
    }
    const initial = setTimeout(retry, 0)
    window.addEventListener('online', retry)
    window.addEventListener('focus', retry)
    window.addEventListener('pagehide', leave)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      clearTimeout(initial)
      if (timer.current) {
        clearTimeout(timer.current)
        timer.current = null
      }
      if (Object.keys(queue.current).length > 0) void flush(true)
      window.removeEventListener('online', retry)
      window.removeEventListener('focus', retry)
      window.removeEventListener('pagehide', leave)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [flush])

  const save = useCallback((edits: StudyPreferences) => {
    queue.current = mergePreferences(queue.current, edits)
    cache.current = mergePreferences(cache.current, edits)
    setPending({ ...queue.current })
    persist()
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => { void flush() }, 4000)
  }, [flush, persist])

  return {
    values: hydrated ? mergePreferences(mergePreferences(remote ?? stored?.values ?? {}, confirmed), pending) : (remote ?? {}),
    ready: hydrated && (stored?.values !== undefined || remote !== undefined || !loading),
    save, syncFailed, retry: flush,
  }
}

const scrollViews: Record<string, string> = { '/': 'practice', '/questions': 'questions', '/wrong': 'wrong', '/favorites': 'favorites', '/exam': 'exam' }
const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

export function useAccountStudyScroll(pathname: string, userId: string, ready: boolean) {
  const positions = useRef(new Map<string, number>())
  const activeView = useRef<{ view: string; storageKey: string } | null>(null)
  const restoringRef = useRef(false)

  const capture = useCallback(() => {
    const current = activeView.current
    if (!current || restoringRef.current || document.querySelector('[data-study-panel]')) return
    const position = Math.min(1_000_000, Math.max(0, Math.round(window.scrollY)))
    positions.current.set(current.view, position)
    writeStudyPreference(current.storageKey, position)
  }, [])

  useIsoLayoutEffect(() => {
    const view = scrollViews[pathname]
    if (!ready || !view) {
      activeView.current = null
      restoringRef.current = false
      return
    }
    const storageKey = `cqu-study-scroll:${userId}:${view}`
    activeView.current = { view, storageKey }
    const memorized = positions.current.get(view)
    const saved = memorized !== undefined ? memorized : readStudyPreference(storageKey)
    const target = typeof saved === 'number' && saved > 0 ? saved : 0
    let restoring = target > 0
    restoringRef.current = restoring
    let debounce: ReturnType<typeof setTimeout> | undefined
    let last = target
    positions.current.set(view, target)
    const observer = restoring && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => restore()) : null
    const finish = () => {
      restoring = false
      restoringRef.current = false
      observer?.disconnect()
    }
    function restore() {
      if (!restoring || document.documentElement.scrollHeight - window.innerHeight < target) return
      window.scrollTo(0, target)
      finish()
    }
    function persistPosition() {
      // Never let layout collapse during route switch or overlay opening clobber the previous view's scroll.
      if (restoring
        || activeView.current?.view !== view
        || window.location.pathname !== pathname
        || Boolean(window.location.hash)
        || document.querySelector('[data-study-panel]')) return
      const position = Math.min(1_000_000, Math.max(0, Math.round(window.scrollY)))
      if (position === last) return
      last = position
      positions.current.set(view, position)
      clearTimeout(debounce)
      debounce = setTimeout(() => {
        debounce = undefined
        writeStudyPreference(storageKey, last)
      }, 180)
    }
    const timeout = restoring ? setTimeout(finish, 2000) : undefined
    if (restoring) {
      observer?.observe(document.body)
      restore()
    } else if (window.scrollY > 0) {
      window.scrollTo(0, 0)
    }
    window.addEventListener('scroll', persistPosition, { passive: true })
    if (restoring) {
      window.addEventListener('wheel', finish, { passive: true })
      window.addEventListener('touchmove', finish, { passive: true })
    }
    return () => {
      if (timeout !== undefined) clearTimeout(timeout)
      if (debounce) {
        clearTimeout(debounce)
        writeStudyPreference(storageKey, last)
      }
      observer?.disconnect()
      window.removeEventListener('scroll', persistPosition)
      window.removeEventListener('wheel', finish)
      window.removeEventListener('touchmove', finish)
    }
  }, [pathname, ready, userId])

  return { capture }
}
