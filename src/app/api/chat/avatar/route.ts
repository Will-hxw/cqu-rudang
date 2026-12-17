import { authorEmail, isSiteAuthor, requireStudyAccount } from '@/features/auth/server'
import { avatarMaxBytes, detectAvatarImageType } from '@/features/chat/avatar-validation'
import { authorIdSql, resetUserUploadedAvatar, saveUserUploadedAvatar } from '@/server/chat'
import { query } from '@/server/db'
import { HttpError, route, uuid } from '@/server/http'
import { leaderboardTopLimit, updateLeaderboardCachedIdentity } from '@/server/leaderboard'

export const runtime = 'nodejs'

export const GET = route(async (request: Request) => {
  const user = await requireStudyAccount(request)
  const params = new URL(request.url).searchParams
  const id = uuid(params.get('id'))
  const leaderboardScope = params.get('scope') === 'leaderboard'
  const [avatar] = await query<{ image: string }>(`
    WITH owner_account AS (${authorIdSql} $4)
    SELECT encode(a.image, 'base64') AS image
    FROM chat_avatars a
    WHERE a.id = $1 AND (
      a.user_id = $2
      OR (a.user_id IS DISTINCT FROM (SELECT id FROM owner_account) AND (
        EXISTS (SELECT 1 FROM chat_messages m WHERE m.user_id = a.user_id)
        OR ($5::boolean AND a.user_id IN (
          SELECT qp.user_id
          FROM question_progress qp
          WHERE qp.attempt_count > 0
          GROUP BY qp.user_id
          HAVING SUM(qp.attempt_count) > 0
          ORDER BY SUM(qp.attempt_count) DESC, MAX(qp.updated_at) ASC, qp.user_id ASC
          LIMIT $6
        ))
      ))
      OR ($3::boolean AND EXISTS (SELECT 1 FROM author_conversations c WHERE c.user_id = a.user_id))
      OR (a.user_id = (SELECT id FROM owner_account) AND EXISTS (SELECT 1 FROM author_conversations c WHERE c.user_id = $2))
    )
  `, [id, user.id, isSiteAuthor(user), authorEmail, leaderboardScope, leaderboardTopLimit])
  if (!avatar) throw new HttpError(404, '头像不存在。')
  const bytes = Uint8Array.from(Buffer.from(avatar.image, 'base64'))
  const detected = detectAvatarImageType(bytes)
  return new Response(bytes, {
    headers: {
      'Content-Type': detected?.mime ?? 'image/webp',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
})

export const PUT = route(async (request: Request) => {
  const user = await requireStudyAccount(request, true)
  if (isSiteAuthor(user)) throw new HttpError(403, '作者头像由站点统一设置。')
  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (type !== 'multipart/form-data') throw new HttpError(415, '请上传图片文件。')
  const contentLengthHeader = request.headers.get('content-length')
  if (contentLengthHeader) {
    const contentLength = Number(contentLengthHeader)
    if (Number.isFinite(contentLength) && contentLength > avatarMaxBytes + 8192) {
      throw new HttpError(413, '裁剪后的头像过大，请重试。')
    }
  }
  let form: FormData
  try {
    form = await request.formData()
  } catch {
    throw new HttpError(400, '请求格式有误。')
  }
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
