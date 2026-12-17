import "server-only"

import { createNeonAuth } from "@neon/auth/next/server"
import {
  NEON_AUTH_SESSION_COOKIE_NAME,
  NEON_AUTH_SESSION_DATA_COOKIE_NAME,
  parseSetCookies,
  serializeSetCookie,
} from "@neon/auth/server"
import { cookies, headers } from "next/headers"
import { HttpError, sameOrigin } from "@/server/http"
import {
  cacheVerifiedSession,
  evictMemorySession,
  fetchUpstreamSession,
  resolveCachedSession,
  SESSION_COOKIE_TTL_SECONDS,
  sessionRecordFromAuthPayload,
  signVerifiedSessionCookie,
  type VerifiedSessionUser,
} from "./session-cache"

export const authorEmail = "xiaoweihuacqu@gmail.com"

export type VerifiedUser = VerifiedSessionUser

export const privateCacheControl = "private, no-store"

let cachedAuthKey: string | null = null
let cachedAuthInstance: ReturnType<typeof createNeonAuth> | null = null

export function getAuth() {
  const baseUrl = process.env.NEON_AUTH_BASE_URL
  const secret = process.env.NEON_AUTH_COOKIE_SECRET

  if (!baseUrl || !secret || secret.length < 32) {
    return null
  }

  const key = `${baseUrl}\0${secret}`
  if (cachedAuthInstance && cachedAuthKey === key) return cachedAuthInstance
  cachedAuthKey = key
  cachedAuthInstance = createNeonAuth({
    baseUrl,
    cookies: { secret, sameSite: "strict", sessionDataTtl: SESSION_COOKIE_TTL_SECONDS },
    logLevel: "silent",
  })
  return cachedAuthInstance
}

export function evictSessionCache(cookieHeader: string | null) {
  evictMemorySession(process.env.NEON_AUTH_COOKIE_SECRET, cookieHeader)
}

export function privateJson(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": privateCacheControl },
  })
}

function rawSessionTokenPair(cookieHeader: string | null, fallbackValue: string) {
  if (cookieHeader) {
    const prefix = `${NEON_AUTH_SESSION_COOKIE_NAME}=`
    for (const part of cookieHeader.split(";")) {
      const trimmed = part.trim()
      if (trimmed.startsWith(prefix)) return trimmed
    }
  }
  return `${NEON_AUTH_SESSION_COOKIE_NAME}=${encodeURIComponent(fallbackValue)}`
}

export async function mintSessionDataSetCookieFromPayload(
  payload: unknown,
  cookie: { value: string; maxAge?: number; expires?: Date },
): Promise<string | null> {
  const secret = process.env.NEON_AUTH_COOKIE_SECRET
  if (!secret || secret.length < 32) return null
  const record = sessionRecordFromAuthPayload(payload, cookie)
  if (!record) return null
  cacheVerifiedSession(secret, cookie.value, record)
  const signed = await signVerifiedSessionCookie(record, secret).catch(() => null)
  if (!signed) return null
  return serializeSetCookie({
    name: NEON_AUTH_SESSION_DATA_COOKIE_NAME,
    value: signed.value,
    path: "/",
    httpOnly: true,
    secure: true,
    sameSite: "strict",
    maxAge: signed.maxAge,
  })
}

export async function mintSessionDataSetCookieHeader(tokenCookiePair: string): Promise<string | null> {
  const baseUrl = process.env.NEON_AUTH_BASE_URL
  const secret = process.env.NEON_AUTH_COOKIE_SECRET
  if (!baseUrl || !secret || secret.length < 32) return null
  try {
    const { record } = await fetchUpstreamSession(baseUrl, tokenCookiePair)
    if (!record) return null
    const signed = await signVerifiedSessionCookie(record, secret)
    if (!signed) return null
    return serializeSetCookie({
      name: NEON_AUTH_SESSION_DATA_COOKIE_NAME,
      value: signed.value,
      path: "/",
      httpOnly: true,
      secure: true,
      sameSite: "strict",
      maxAge: signed.maxAge,
    })
  } catch {
    return null
  }
}

export async function getVerifiedUser(
  _auth?: ReturnType<typeof getAuth>,
  options?: { mintCookie?: boolean },
): Promise<VerifiedUser | null> {
  const cookieStore = await cookies()
  const sessionToken = cookieStore.get(NEON_AUTH_SESSION_COOKIE_NAME)?.value
  if (!sessionToken) return null

  const baseUrl = process.env.NEON_AUTH_BASE_URL
  const secret = process.env.NEON_AUTH_COOKIE_SECRET
  if (!baseUrl || !secret || secret.length < 32) return null

  const sessionDataCookie = cookieStore.get(NEON_AUTH_SESSION_DATA_COOKIE_NAME)?.value
  const headerStore = await headers()
  const tokenCookiePair = rawSessionTokenPair(headerStore.get("cookie"), sessionToken)

  return resolveCachedSession({
    sessionToken,
    sessionDataCookie,
    secret,
    loadUpstream: async () => {
      // Query Neon Auth directly instead of `client.getSession()` because @neon/auth calls
      // `cookieStore.set` without try/catch whenever Better Auth slides a session after updateAge,
      // which throws inside Server Components and breaks page loads with "暂时无法验证登录状态".
      const { record, setCookies } = await fetchUpstreamSession(baseUrl, tokenCookiePair)
      if (record && options?.mintCookie && setCookies.length > 0) {
        for (const header of setCookies) {
          for (const parsed of parseSetCookies(header)) {
            if (parsed.name !== NEON_AUTH_SESSION_COOKIE_NAME) continue
            try {
              cookieStore.set(parsed.name, parsed.value, {
                path: parsed.path ?? "/",
                httpOnly: true,
                secure: true,
                sameSite: "strict",
                ...(parsed.maxAge !== undefined ? { maxAge: parsed.maxAge } : {}),
                ...(parsed.expires ? { expires: parsed.expires } : {}),
              })
            } catch { /* Server Components cannot mutate cookies; Route Handlers refresh safely. */ }
          }
        }
      }
      return record
    },
    onMintCookie: options?.mintCookie ? ({ value, maxAge }) => {
      try {
        cookieStore.set(NEON_AUTH_SESSION_DATA_COOKIE_NAME, value, {
          path: "/",
          httpOnly: true,
          secure: true,
          sameSite: "strict",
          maxAge,
        })
      } catch { /* Server Components cannot mutate cookies; Route Handlers will mint on next API call. */ }
    } : undefined,
  })
}

export function isSiteAuthor(user: VerifiedUser) {
  return user.email === authorEmail
}

export async function requireStudyAccount(request: Request, writing = false) {
  if (writing) sameOrigin(request)
  const auth = getAuth()
  if (!auth) throw new HttpError(503, '账号服务暂未配置。')
  const user = await getVerifiedUser(auth, { mintCookie: true })
  if (!user) throw new HttpError(401, '请登录并验证邮箱。')
  const expectedAccount = request.headers.get('x-study-account')
  if ((writing || expectedAccount !== null) && expectedAccount !== user.id) {
    throw new HttpError(409, '当前账号已切换，请刷新后再试。')
  }
  return user
}
