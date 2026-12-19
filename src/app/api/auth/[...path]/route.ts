import {
  NEON_AUTH_SESSION_COOKIE_NAME,
  NEON_AUTH_SESSION_DATA_COOKIE_NAME,
  parseSetCookies,
} from "@neon/auth/server"
import {
  isAuthPost,
  isSameOrigin,
  parseAuthPost,
} from "@/features/auth/request"
import { authRetryAfter } from "@/features/auth/rate-limit"
import {
  evictSessionCache,
  getAuth,
  mintSessionDataSetCookieFromPayload,
  mintSessionDataSetCookieHeader,
  privateCacheControl,
  privateJson,
} from "@/features/auth/server"
import { query } from "@/server/db"

type Context = { params: Promise<{ path: string[] }> }

function withPrivateCache(response: Response) {
  const headers = new Headers(response.headers)
  headers.set("Cache-Control", privateCacheControl)
  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  })
}

async function emailIsRegistered(email: string) {
  try {
    const [result] = await query<{ registered: boolean }>(
      'SELECT EXISTS (SELECT 1 FROM neon_auth."user" WHERE email = $1) AS registered',
      [email],
    )
    return result?.registered === true
  } catch (error) {
    // A local application database may use a separately hosted Auth test instance.
    if (error && typeof error === "object" && "code" in error && error.code === "42P01") return false
    throw error
  }
}

export async function GET(request: Request, context: Context) {
  if ((await context.params).path.join("/") !== "get-session") {
    return privateJson({ code: "NOT_FOUND" }, 404)
  }

  try {
    const auth = getAuth()
    if (auth) return withPrivateCache(await auth.handler().GET(request, context))
  } catch (error) {
    console.error({ operation: "auth-proxy", path: "get-session", error: error instanceof Error ? error.name : "UnknownError" })
    return privateJson({ code: "AUTH_UNAVAILABLE" }, 503)
  }
  return privateJson({ code: "AUTH_UNAVAILABLE" }, 503)
}

export async function POST(request: Request, context: Context) {
  const path = (await context.params).path.join("/")
  if (!isAuthPost(path)) return privateJson({ code: "NOT_FOUND" }, 404)

  try {
    if (!isSameOrigin(request)) return privateJson({ code: "INVALID_ORIGIN" }, 403)

    const input = await parseAuthPost(request, path)
    if (!input) return privateJson({ code: "INVALID_AUTH_INPUT" }, 400)

    const auth = getAuth()
    if (!auth) return privateJson({ code: "AUTH_UNAVAILABLE" }, 503)

    const email = "email" in input ? input.email : undefined
    if (email) {
      const retryAfter = await authRetryAfter(request, path, email)
      if (retryAfter > 0) {
        const response = privateJson({ code: "RATE_LIMITED" }, 429)
        response.headers.set("Retry-After", String(retryAfter))
        return response
      }
      if (path === "sign-up/email" && await emailIsRegistered(email)) {
        return privateJson({ code: "EMAIL_ALREADY_REGISTERED" }, 409)
      }
    }

    const url = new URL(request.url)
    url.search = ""
    const headers = new Headers(request.headers)
    headers.set("content-type", "application/json")
    headers.delete("content-length")
    const forwarded = new Request(url, {
      method: "POST",
      headers,
      body: JSON.stringify(input),
      signal: request.signal,
    })

    const response = await auth.handler().POST(forwarded, context)
    if (path === "sign-out") evictSessionCache(request.headers.get("cookie"))
    if (path === "sign-in/email" && email && response.status === 401) {
      const error = await response.clone().json().catch(() => null)
      if (error?.code === "INVALID_EMAIL_OR_PASSWORD" && await emailIsRegistered(email)) {
        return privateJson({ code: "INVALID_PASSWORD" }, 401)
      }
    }
    if (response.ok && (path === "sign-in/email" || path === "email-otp/verify-email")) {
      const setCookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : []
      const hasSessionData = setCookies.some((header) =>
        parseSetCookies(header).some((cookie) => cookie.name === NEON_AUTH_SESSION_DATA_COOKIE_NAME && cookie.value),
      )
      if (!hasSessionData) {
        const tokenCookie = setCookies
          .flatMap((header) => parseSetCookies(header))
          .find((cookie) => cookie.name === NEON_AUTH_SESSION_COOKIE_NAME && cookie.value && cookie.maxAge !== 0)
        if (tokenCookie) {
          const payload = await response.clone().json().catch(() => null)
          const payloadUser = payload && typeof payload === "object" && "user" in payload
            ? (payload as { user?: unknown }).user
            : null
          const unverifiedInPayload = Boolean(
            payloadUser && typeof payloadUser === "object" && (payloadUser as { emailVerified?: unknown }).emailVerified === false,
          )
          let minted = await mintSessionDataSetCookieFromPayload(payload, tokenCookie)
          if (!minted && !unverifiedInPayload) {
            const tokenHeader = setCookies.find((header) =>
              parseSetCookies(header).some((cookie) =>
                cookie.name === NEON_AUTH_SESSION_COOKIE_NAME && cookie.value && cookie.maxAge !== 0,
              ),
            )
            const tokenPair = tokenHeader?.split(";")[0]?.trim()
            minted = tokenPair ? await mintSessionDataSetCookieHeader(tokenPair) : null
          }
          if (minted) {
            const nextHeaders = new Headers(response.headers)
            nextHeaders.append("Set-Cookie", minted)
            nextHeaders.set("Cache-Control", privateCacheControl)
            return new Response(response.body, {
              headers: nextHeaders,
              status: response.status,
              statusText: response.statusText,
            })
          }
        }
      }
    }
    return withPrivateCache(response)
  } catch (error) {
    console.error({ operation: "auth-proxy", path, error: error instanceof Error ? error.name : "UnknownError" })
    return privateJson({ code: "AUTH_UNAVAILABLE" }, 503)
  }
}
