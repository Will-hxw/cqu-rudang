const chunkErrorPattern = /ChunkLoadError|Loading chunk [\w-]+ failed|Loading CSS chunk [\w-]+ failed|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i

export const chunkReloadStorageKey = 'cqu-study-chunk-reload-at'
export const chunkReloadCooldownMs = 30_000
export const practiceHistoryKeyPrefix = 'cqu-practice-history:'

function errorText(error: unknown) {
  if (error instanceof Error) return `${error.name}: ${error.message}`
  if (typeof error === 'string') return error
  if (error && typeof error === 'object') {
    const record = error as { name?: unknown; message?: unknown }
    const name = typeof record.name === 'string' ? record.name : ''
    const message = typeof record.message === 'string' ? record.message : ''
    return `${name}: ${message}`
  }
  return ''
}

export function isChunkLoadError(error: unknown) {
  return chunkErrorPattern.test(errorText(error))
}

export function shouldAutoReloadForError(
  error: unknown,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
  nowMs = Date.now(),
) {
  if (!isChunkLoadError(error)) return false
  if (!storage) return false
  try {
    const raw = storage.getItem(chunkReloadStorageKey)
    const last = raw ? Number(raw) : Number.NaN
    if (Number.isFinite(last) && nowMs - last < chunkReloadCooldownMs) return false
    storage.setItem(chunkReloadStorageKey, String(nowMs))
    return true
  } catch {
    return false
  }
}

export function formatErrorDiagnostic(error: unknown) {
  const name = isChunkLoadError(error)
    ? 'ChunkLoadError'
    : error instanceof Error && error.name && /^[A-Za-z0-9_$-]{1,40}$/.test(error.name)
      ? error.name
      : 'RuntimeError'
  const digest = error && typeof error === 'object' && 'digest' in error && typeof error.digest === 'string'
    ? error.digest.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24)
    : ''
  const rawMessage = error instanceof Error ? error.message : ''
  const hint = /Too many re-renders/i.test(rawMessage)
    ? 'RenderLoop'
    : /Hydration|did not match/i.test(rawMessage)
      ? 'Hydration'
      : ''
  return [name, hint, digest ? `#${digest}` : ''].filter(Boolean).join(' · ')
}

/**
 * Clears only ephemeral local practice navigation trails so corrupted bookmarks cannot trap
 * the practice view in a crash loop. Never touches offline attempt queues, exam drafts, or preferences.
 */
export function clearPracticeHistoryKeys(storage?: Pick<Storage, 'length' | 'key' | 'removeItem'> | null) {
  if (!storage) return 0
  try {
    const targets: string[] = []
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index)
      if (key && key.startsWith(practiceHistoryKeyPrefix)) targets.push(key)
    }
    for (const key of targets) storage.removeItem(key)
    return targets.length
  } catch {
    return 0
  }
}

export async function retryDynamicImport<T>(loader: () => Promise<T>): Promise<T> {
  try {
    return await loader()
  } catch (firstError) {
    if (!isChunkLoadError(firstError)) throw firstError
    await new Promise((resolve) => setTimeout(resolve, 250))
    try {
      return await loader()
    } catch (secondError) {
      if (typeof window !== 'undefined' && shouldAutoReloadForError(secondError, window.sessionStorage)) {
        window.location.reload()
        return await new Promise<T>(() => {})
      }
      throw secondError
    }
  }
}
