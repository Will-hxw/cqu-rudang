import { createHash } from 'node:crypto'
import { NEON_AUTH_SESSION_COOKIE_NAME, validateSessionData } from '@neon/auth/server'
import { SignJWT } from 'jose'

export const SESSION_COOKIE_TTL_SECONDS = 60 * 60 * 24 * 30
const MEMORY_CACHE_TTL_MS = 2 * 60 * 60 * 1000
const MEMORY_CACHE_MAX_ENTRIES = 2000

export type VerifiedSessionUser = {
  id: string
  email: string
  name?: string
}

export type SessionRecord = {
  session: Record<string, unknown> & { token?: unknown; expiresAt?: unknown }
  user: Record<string, unknown> & { id?: unknown; email?: unknown; name?: unknown; emailVerified?: unknown }
}

type CachedEntry = {
  record: SessionRecord
  user: VerifiedSessionUser
  expiresAt: number
}

const encoder = new TextEncoder()
const memoryCache = new Map<string, CachedEntry>()
const inFlight = new Map<string, Promise<CachedEntry | null>>()

export function sessionTokenMatches(cookieToken: string, sessionToken: unknown): boolean {
  if (typeof sessionToken !== 'string' || !sessionToken) return false
  return cookieToken === sessionToken || cookieToken.startsWith(`${sessionToken}.`)
}

function parseTimestamp(value: unknown): number {
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'string' || typeof value === 'number') return new Date(value).getTime()
  return Number.NaN
}

function verifiedUserFromRecord(record: SessionRecord): VerifiedSessionUser | null {
  const { session, user } = record
  if (!session || !user || user.emailVerified !== true) return null
  if (typeof user.id !== 'string' || !user.id || typeof user.email !== 'string' || !user.email) return null
  const expiresAt = parseTimestamp(session.expiresAt)
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null
  return {
    id: user.id,
    email: user.email,
    name: typeof user.name === 'string' && user.name ? user.name : undefined,
  }
}

export function sessionRecordFromAuthPayload(
  payload: unknown,
  cookie: { value: string; maxAge?: number; expires?: Date },
): SessionRecord | null {
  if (!payload || typeof payload !== 'object') return null
  const body = payload as {
    token?: unknown
    session?: Record<string, unknown> & { token?: unknown; expiresAt?: unknown }
    user?: Record<string, unknown> & { id?: unknown; email?: unknown; name?: unknown; emailVerified?: unknown }
  }
  const user = body.user
  if (!user || typeof user !== 'object') return null
  const rawToken = typeof body.session?.token === 'string' && body.session.token
    ? body.session.token
    : typeof body.token === 'string' && body.token
      ? body.token
      : null
  if (!rawToken || !sessionTokenMatches(cookie.value, rawToken)) return null
  const rawExpiry = body.session?.expiresAt
    ?? (cookie.expires instanceof Date && Number.isFinite(cookie.expires.getTime()) ? cookie.expires.toISOString() : undefined)
    ?? (typeof cookie.maxAge === 'number' && cookie.maxAge > 0 ? new Date(Date.now() + cookie.maxAge * 1000).toISOString() : undefined)
  if (!rawExpiry) return null
  const record: SessionRecord = {
    session: { ...(body.session ?? {}), token: rawToken, expiresAt: rawExpiry },
    user,
  }
  return verifiedUserFromRecord(record) ? record : null
}

export function cacheVerifiedSession(secret: string, sessionToken: string, record: SessionRecord): void {
  const user = verifiedUserFromRecord(record)
  if (!user) return
  const sessionExpiresAt = parseTimestamp(record.session.expiresAt)
  if (!Number.isFinite(sessionExpiresAt) || sessionExpiresAt <= Date.now()) return
  writeMemorySession(sessionCacheKey(secret, sessionToken), {
    record,
    user,
    expiresAt: Math.min(sessionExpiresAt, Date.now() + MEMORY_CACHE_TTL_MS),
  })
}

export function sessionCacheKey(secret: string, sessionToken: string): string {
  return createHash('sha256').update(secret).update('\0').update(sessionToken).digest('base64url')
}

export async function readVerifiedCookieSession(
  sessionDataCookie: string | undefined,
  sessionToken: string,
  secret: string,
): Promise<VerifiedSessionUser | null> {
  if (!sessionDataCookie) return null
  const result = await validateSessionData(sessionDataCookie, secret)
  if (!result.valid || !result.payload?.session || !result.payload?.user) return null
  const payload = result.payload as unknown as SessionRecord
  if (!sessionTokenMatches(sessionToken, payload.session.token)) return null
  return verifiedUserFromRecord(payload)
}

export async function signVerifiedSessionCookie(
  record: SessionRecord,
  secret: string,
  ttlSeconds = SESSION_COOKIE_TTL_SECONDS,
): Promise<{ value: string; maxAge: number } | null> {
  const user = verifiedUserFromRecord(record)
  if (!user) return null
  const sessionExpiresAt = parseTimestamp(record.session.expiresAt)
  const expiresAt = Math.min(sessionExpiresAt, Date.now() + ttlSeconds * 1000)
  const maxAge = Math.floor((expiresAt - Date.now()) / 1000)
  if (maxAge <= 0) return null
  const value = await new SignJWT({ session: record.session, user: record.user })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuedAt()
    .setExpirationTime(Math.floor(expiresAt / 1000))
    .setSubject(user.id)
    .sign(encoder.encode(secret))
  return { value, maxAge }
}

function readMemorySession(key: string): CachedEntry | null {
  const entry = memoryCache.get(key)
  if (!entry) return null
  if (entry.expiresAt <= Date.now()) {
    memoryCache.delete(key)
    return null
  }
  memoryCache.delete(key)
  memoryCache.set(key, entry)
  return entry
}

function writeMemorySession(key: string, entry: CachedEntry) {
  memoryCache.delete(key)
  memoryCache.set(key, entry)
  if (memoryCache.size > MEMORY_CACHE_MAX_ENTRIES) {
    const oldest = memoryCache.keys().next().value
    if (oldest) memoryCache.delete(oldest)
  }
}

export async function resolveCachedSession({
  sessionToken,
  sessionDataCookie,
  secret,
  loadUpstream,
  onMintCookie,
}: {
  sessionToken: string
  sessionDataCookie?: string
  secret: string
  loadUpstream: () => Promise<SessionRecord | null>
  onMintCookie?: (cookie: { value: string; maxAge: number }) => void
}): Promise<VerifiedSessionUser | null> {
  const fromCookie = await readVerifiedCookieSession(sessionDataCookie, sessionToken, secret)
  if (fromCookie) return fromCookie

  const key = sessionCacheKey(secret, sessionToken)
  let entry = readMemorySession(key)
  if (!entry) {
    let pending = inFlight.get(key)
    if (!pending) {
      pending = (async () => {
        const record = await loadUpstream()
        if (!record) return null
        const user = verifiedUserFromRecord(record)
        if (!user) return null
        const sessionExpiresAt = parseTimestamp(record.session.expiresAt)
        const cached: CachedEntry = {
          record,
          user,
          expiresAt: Math.min(sessionExpiresAt, Date.now() + MEMORY_CACHE_TTL_MS),
        }
        writeMemorySession(key, cached)
        return cached
      })().finally(() => {
        if (inFlight.get(key) === pending) inFlight.delete(key)
      })
      inFlight.set(key, pending)
    }
    entry = await pending
  }

  if (!entry) return null

  if (onMintCookie) {
    const signed = await signVerifiedSessionCookie(entry.record, secret).catch(() => null)
    if (signed) onMintCookie(signed)
  }
  return entry.user
}

export function extractSessionTokenFromHeader(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim()
    const prefix = `${NEON_AUTH_SESSION_COOKIE_NAME}=`
    if (trimmed.startsWith(prefix)) {
      const raw = trimmed.slice(prefix.length)
      try {
        return decodeURIComponent(raw)
      } catch {
        return raw
      }
    }
  }
  return null
}

export function evictMemorySession(secret: string | undefined, cookieHeader: string | null) {
  if (!secret) return
  const token = extractSessionTokenFromHeader(cookieHeader)
  if (!token) return
  memoryCache.delete(sessionCacheKey(secret, token))
}

export async function fetchUpstreamSession(
  baseUrl: string,
  tokenCookiePair: string,
  retryDelayMs = 350,
): Promise<{ record: SessionRecord | null; setCookies: string[] }> {
  const url = `${baseUrl.replace(/\/+$/, '')}/get-session?disableCookieCache=true`
  const timeouts = [8_000, 10_000]
  let lastError: unknown

  for (let attempt = 0; attempt < timeouts.length; attempt++) {
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          Cookie: tokenCookiePair,
          Accept: 'application/json',
        },
        cache: 'no-store',
        signal: AbortSignal.timeout(timeouts[attempt]),
      })
      if (response.status === 401 || response.status === 403) {
        return { record: null, setCookies: [] }
      }
      if (!response.ok) {
        if (response.status >= 500 && attempt + 1 < timeouts.length) {
          if (retryDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, retryDelayMs))
          continue
        }
        throw new Error(`Session lookup failed (${response.status})`)
      }
      const data: unknown = await response.json().catch(() => null)
      if (!data || typeof data !== 'object' || !('session' in data) || !('user' in data)) {
        return { record: null, setCookies: [] }
      }
      const record = data as Partial<SessionRecord>
      if (!record.session || !record.user) {
        return { record: null, setCookies: [] }
      }
      return {
        record: { session: record.session, user: record.user },
        setCookies: typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [],
      }
    } catch (error) {
      lastError = error
      if (attempt + 1 < timeouts.length) {
        if (retryDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, retryDelayMs))
        continue
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Session lookup failed')
}

export function clearMemorySessionCacheForTests() {
  memoryCache.clear()
  inFlight.clear()
}
