import { authorEmail, isSiteAuthor, requireStudyAccount } from '@/features/auth/server'
import { avatarMaxBytes, detectAvatarImageType } from '@/features/chat/avatar-validation'
import { authorIdSql, resetUserUploadedAvatar, saveUserUploadedAvatar } from '@/server/chat'
import { query } from '@/server/db'
import { HttpError, readMultipartFormData, route, uuid } from '@/server/http'
import {
  getCachedLeaderboardTopUserIds,
  leaderboardAccuracyMinAttempts,
  leaderboardTopLimit,
  updateLeaderboardCachedIdentity,
} from '@/server/leaderboard'

export const runtime = 'nodejs'

export const GET = route(async (request: Request) => {
  const user = await requireStudyAccount(request)
  const params = new URL(request.url).searchParams
  const id = uuid(params.get('id'))
  const leaderboardScope = params.get('scope') === 'leaderboard'
  const cachedTopIds = leaderboardScope ? getCachedLeaderboardTopUserIds() : null
  const [avatar] = await query<{ image: string }>(`
    WITH owner_account AS (${authorIdSql} $4)
    SELECT encode(a.image, 'base64') AS image
    FROM chat_avatars a
    WHERE a.id = $1 AND (
      a.user_id = $2
      OR (a.user_id IS DISTINCT FROM (SELECT id FROM owner_account) AND (
        EXISTS (SELECT 1 FROM chat_messages m WHERE m.user_id = a.user_id)
        OR ($5::boolean AND CASE
          WHEN $7::text[] IS NOT NULL THEN a.user_id = ANY($7::text[])
          ELSE a.user_id IN (
            WITH totals AS (
              SELECT
                qp.user_id,
                SUM(qp.attempt_count)::integer AS attempts,
                SUM(qp.correct_count)::integer AS correct,
                MAX(qp.updated_at) AS last_active
              FROM question_progress qp
              WHERE qp.attempt_count > 0
              GROUP BY qp.user_id
              HAVING SUM(qp.attempt_count) > 0
            )
            (SELECT user_id FROM totals ORDER BY attempts DESC, last_active ASC, user_id ASC LIMIT $6)
            UNION
            (SELECT user_id FROM totals WHERE correct > 0 ORDER BY correct DESC, attempts ASC, last_active ASC, user_id ASC LIMIT $6)
            UNION
            (SELECT user_id FROM totals WHERE attempts >= $8 ORDER BY correct::numeric / attempts DESC, attempts DESC, last_active ASC, user_id ASC LIMIT $6)
          )
        END)
      ))
      OR ($3::boolean AND EXISTS (SELECT 1 FROM author_conversations c WHERE c.user_id = a.user_id))
      OR (a.user_id = (SELECT id FROM owner_account) AND EXISTS (SELECT 1 FROM author_conversations c WHERE c.user_id = $2))
    )
  `, [id, user.id, isSiteAuthor(user), authorEmail, leaderboardScope, leaderboardTopLimit, cachedTopIds, leaderboardAccuracyMinAttempts])
  if (!avatar) throw new HttpError(404, '头像不存在。')
  const bytes = Uint8Array.from(Buffer.from(avatar.image, 'base64'))
  const detected = detectAvatarImageType(bytes)
  return new Response(bytes, {
    headers: {
      'Content-Type': detected?.mime ?? 'image/webp',
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  })
})

export const PUT = route(async (request: Request) => {
  const user = await requireStudyAccount(request, true)
  if (isSiteAuthor(user)) throw new HttpError(403, '作者头像由站点统一设置。')
  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (type !== 'multipart/form-data') throw new HttpError(415, '请上传图片文件。')
  const form = await readMultipartFormData(request, avatarMaxBytes + 8192, '裁剪后的头像过大，请重试。')
  const entry = form.get('image')
  if (!(entry instanceof File) || entry.size === 0) {
    throw new HttpError(400, '请选择要上传的头像图片。')
  }
  if (entry.size > avatarMaxBytes) {
    throw new HttpError(413, '裁剪后的头像过大，请重试。')
  }
  const bytes = new Uint8Array(await entry.arrayBuffer())
  if (bytes.byteLength < 12 || bytes.byteLength > avatarMaxBytes) {
    throw new HttpError(413, '裁剪后的头像过大，请重试。')
  }
  const detected = detectAvatarImageType(bytes)
  if (!detected) {
    throw new HttpError(400, '仅支持 WebP、JPG 或 PNG 图片。')
  }
  const profile = await saveUserUploadedAvatar(user, Buffer.from(bytes))
  updateLeaderboardCachedIdentity(user.id, { avatarImageId: profile.avatarImageId ?? null })
  return { profile }
})

export const DELETE = route(async (request: Request) => {
  const user = await requireStudyAccount(request, true)
  if (isSiteAuthor(user)) throw new HttpError(403, '作者头像由站点统一设置。')
  const profile = await resetUserUploadedAvatar(user)
  updateLeaderboardCachedIdentity(user.id, { avatarImageId: null })
  return { profile }
})
