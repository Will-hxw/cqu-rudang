import "server-only"

import { createHmac } from "node:crypto"
import { isIP } from "node:net"
import { query } from "@/server/db"
import type { AuthPost } from "./request"

const windowSeconds = 15 * 60

function limitsFor(path: AuthPost) {
  switch (path) {
    case "sign-in/email":
      return { scope: "password", account: 12, network: 400 }
    case "email-otp/verify-email":
    case "email-otp/reset-password":
      return { scope: "code", account: 12, network: 240 }
    default:
      return { scope: "send", account: 4, network: 120 }
  }
}

export async function authRetryAfter(request: Request, path: AuthPost, email: string) {
  const limits = limitsFor(path)
  const edgeClient = request.headers.get("eo-connecting-ip")?.trim() ?? ""
  const client = isIP(edgeClient) ? edgeClient : "unattributed"
  return consumeLimits(
    [`auth:${limits.scope}:account:${email}`, `auth:${limits.scope}:network:${client}`],
    [limits.account, limits.network],
  )
}

const fallbackBuckets = new Map<string, { hits: number; expiresAt: number }>()

function consumeMemoryLimits(buckets: string[], quotas: number[]) {
  const now = Date.now()
  if (fallbackBuckets.size > 1000) {
    for (const [key, entry] of fallbackBuckets) {
      if (entry.expiresAt <= now) fallbackBuckets.delete(key)
    }
  }
  let retryAfter = 0
  for (let index = 0; index < buckets.length; index++) {
    const key = buckets[index]
    const maxHits = quotas[index]
    const current = fallbackBuckets.get(key)
    const next = !current || current.expiresAt <= now
      ? { hits: 1, expiresAt: now + windowSeconds * 1000 }
      : { hits: Math.min(current.hits, 10_000) + 1, expiresAt: current.expiresAt }
    fallbackBuckets.set(key, next)
    if (next.hits > maxHits) {
      retryAfter = Math.max(retryAfter, Math.ceil((next.expiresAt - now) / 1000))
    }
  }
  return retryAfter
}

export async function feedbackRetryAfter(userId: string) {
  const buckets = [`feedback:account:${userId}`, "feedback:all"]
  const quotas = [4, 60]
  try {
    return await consumeLimits(buckets, quotas)
  } catch (error) {
    console.warn({ operation: "feedback-rate-limit-fallback", error: error instanceof Error ? error.name : "Error" })
    return consumeMemoryLimits(buckets, quotas)
  }
}

async function consumeLimits(buckets: string[], quotas: number[]) {
  const secret = process.env.NEON_AUTH_COOKIE_SECRET
  if (!secret) throw new Error("Rate limit hash key is not configured")
  const keys = buckets.map((bucket) => createHmac("sha256", secret).update(bucket).digest("hex"))
  const [result] = await query<{ retry_after: number }>(
    `WITH quotas AS (
      SELECT * FROM unnest($1::text[], $2::integer[]) AS input(bucket, max_hits)
    ), increments AS (
      INSERT INTO auth_rate_limits (bucket, hits, expires_at)
      SELECT bucket, 1, statement_timestamp() + make_interval(secs => $3) FROM quotas
      ORDER BY bucket
      ON CONFLICT (bucket) DO UPDATE SET
        hits = CASE
          WHEN auth_rate_limits.expires_at <= statement_timestamp() THEN 1
          ELSE LEAST(auth_rate_limits.hits, 10000) + 1
        END,
        expires_at = CASE
          WHEN auth_rate_limits.expires_at <= statement_timestamp() THEN EXCLUDED.expires_at
          ELSE auth_rate_limits.expires_at
        END
      RETURNING bucket, hits, expires_at
    )
    SELECT COALESCE(MAX(ceil(EXTRACT(EPOCH FROM expires_at - statement_timestamp()))), 0)::integer AS retry_after
    FROM increments JOIN quotas USING (bucket)
    WHERE hits > max_hits`,
    [keys, quotas, windowSeconds],
  )

  return result.retry_after
}
