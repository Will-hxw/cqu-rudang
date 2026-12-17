import "server-only"

import { createNeonAuth } from "@neon/auth/next/server"
import { NEON_AUTH_SESSION_COOKIE_NAME, NEON_AUTH_SESSION_DATA_COOKIE_NAME } from "@neon/auth/server"
import { cookies } from "next/headers"
import { HttpError, sameOrigin } from "@/server/http"
import {
  evictMemorySession,
  resolveCachedSession,
  SESSION_COOKIE_TTL_SECONDS,
  type SessionRecord,
  type VerifiedSessionUser,
} from "./session-cache"

export const authorEmail = "xiaoweihuacqu@gmail.com"

export type VerifiedUser = VerifiedSessionUser

export const privateCacheControl = "private, no-store"

export function getAuth() {
  const baseUrl = process.env.NEON_AUTH_BASE_URL
  const secret = process.env.NEON_AUTH_COOKIE_SECRET

  if (!baseUrl || !secret || secret.length < 32) {
    return null
  }

  return createNeonAuth({
    baseUrl,
    cookies: { secret, sameSite: "strict", sessionDataTtl: SESSION_COOKIE_TTL_SECONDS },
    logLevel: "silent",
  })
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

export async function getVerifiedUser(
  auth?: ReturnType<typeof getAuth>,
  options?: { mintCookie?: boolean },
): Promise<VerifiedUser | null> {
  const cookieStore = await cookies()
  const sessionToken = cookieStore.get(NEON_AUTH_SESSION_COOKIE_NAME)?.value
  if (!sessionToken) return null

  const secret = process.env.NEON_AUTH_COOKIE_SECRET
  if (!process.env.NEON_AUTH_BASE_URL || !secret || secret.length < 32) return null

  const sessionDataCookie = cookieStore.get(NEON_AUTH_SESSION_DATA_COOKIE_NAME)?.value

  return resolveCachedSession({
    sessionToken,
    sessionDataCookie,
    secret,
    loadUpstream: async () => {
      const client = auth ?? getAuth()
      if (!client) return null
      const { data, error } = await client.getSession({
        query: { disableCookieCache: "true" },
      })
      if (error) {
        if (error.status === 401 || error.status === 403) return null
        throw new Error("Session lookup failed")
      }
      if (!data?.session || !data?.user) return null
      return {
        session: data.session as unknown as SessionRecord["session"],
        user: data.user as unknown as SessionRecord["user"],
      }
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
