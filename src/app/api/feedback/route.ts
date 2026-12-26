import { setTimeout as wait } from 'node:timers/promises'
import { sendQqMail, smtpFailure } from '@/features/auth/qq-mail'
import { feedbackMail, type FeedbackMailImage } from '@/features/auth/feedback-template'
import { feedbackRetryAfter } from '@/features/auth/rate-limit'
import { authorEmail, isSiteAuthor, requireStudyAccount } from '@/features/auth/server'
import {
  detectFeedbackImageType,
  feedbackMaxFormBytes,
  feedbackMaxImageBytes,
  feedbackMaxImages,
  feedbackMaxLength,
  feedbackMaxTotalImageBytes,
  feedbackRatings,
} from '@/features/study/feedback'
import { query } from '@/server/db'
import { HttpError, parseBody, readMultipartFormData, route, uuid } from '@/server/http'

export const runtime = 'nodejs'

type ParsedFeedback = {
  rating: typeof feedbackRatings[number]
  message: string
  images: FeedbackMailImage[]
}

export type StoredFeedbackItem = {
  id: string
  rating: string
  message: string
  userEmail: string
  nickname: string
  mailStatus: 'pending' | 'sent' | 'failed'
  mailError: string | null
  createdAt: string
  images: { id: string; filename: string }[]
}

function validateTextFields(rawRating: unknown, rawMessage: unknown) {
  const rating = feedbackRatings.find((value) => value === rawRating)
  if (!rating) throw new HttpError(400, '请选择一档评价。')
  if (rawMessage != null && typeof rawMessage !== 'string') {
    throw new HttpError(400, `意见或建议请控制在 ${feedbackMaxLength} 字以内。`)
  }
  const message = typeof rawMessage === 'string' ? rawMessage.trim() : ''
  if (message.length > feedbackMaxLength) {
    throw new HttpError(400, `意见或建议请控制在 ${feedbackMaxLength} 字以内。`)
  }
  return { rating, message }
}

async function parseMultipartFeedback(request: Request): Promise<ParsedFeedback> {
  const form = await readMultipartFormData(request, feedbackMaxFormBytes, '反馈内容或图片过大，请减少图片后重试。')

  const rawRating = form.get('rating')
  const rawMessage = form.get('message')
  const { rating, message } = validateTextFields(
    typeof rawRating === 'string' ? rawRating : undefined,
    rawMessage === null ? undefined : typeof rawMessage === 'string' ? rawMessage : 0,
  )

  const fileEntries = form.getAll('images')
  if (fileEntries.length > feedbackMaxImages) {
    throw new HttpError(400, `最多上传 ${feedbackMaxImages} 张图片。`)
  }

  const images: FeedbackMailImage[] = []
  let totalBytes = 0
  const maxSingleMb = Math.round(feedbackMaxImageBytes / (1024 * 1024))
  const maxTotalMb = Math.round(feedbackMaxTotalImageBytes / (1024 * 1024))
  for (let index = 0; index < fileEntries.length; index++) {
    const entry = fileEntries[index]
    if (!(entry instanceof File)) {
      throw new HttpError(400, '图片格式有误，请重新选择。')
    }
    if (entry.size === 0) {
      throw new HttpError(400, '检测到空图片文件，请重新选择。')
    }
    if (entry.size > feedbackMaxImageBytes) {
      throw new HttpError(413, `单张图片不能超过 ${maxSingleMb} MB。`)
    }
    totalBytes += entry.size
    if (totalBytes > feedbackMaxTotalImageBytes) {
      throw new HttpError(413, `图片总大小不能超过 ${maxTotalMb} MB。`)
    }
    const bytes = new Uint8Array(await entry.arrayBuffer())
    const detected = detectFeedbackImageType(bytes)
    if (!detected) {
      throw new HttpError(400, '仅支持 JPG、PNG、WebP 或 GIF 图片。')
    }
    images.push({
      filename: `feedback-${index + 1}.${detected.ext}`,
      contentType: detected.mime,
      content: Buffer.from(bytes),
    })
  }

  return { rating, message, images }
}

async function parseFeedbackRequest(request: Request): Promise<ParsedFeedback> {
  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (type === 'multipart/form-data') {
    return parseMultipartFeedback(request)
  }
  const body = await parseBody(request, 8 * 1024)
  const { rating, message } = validateTextFields(body.rating, body.message)
  return { rating, message, images: [] }
}

export async function GET(request: Request) {
  try {
    const user = await requireStudyAccount(request)
    if (!isSiteAuthor(user)) {
      return Response.json({ error: '仅站长可查看收到的意见反馈。' }, { status: 403, headers: { 'Cache-Control': 'no-store' } })
    }
    const imageId = new URL(request.url).searchParams.get('imageId')
    if (imageId) {
      const id = uuid(imageId)
      const [row] = await query<{ image: string; contentType: string }>(
        "SELECT encode(image, 'base64') AS image, content_type AS \"contentType\" FROM feedback_images WHERE id = $1",
        [id],
      )
      if (!row) return Response.json({ error: '图片不存在。' }, { status: 404, headers: { 'Cache-Control': 'no-store' } })
      const bytes = Buffer.from(row.image.replace(/\s/g, ''), 'base64')
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': row.contentType,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'private, max-age=3600',
        },
      })
    }

    const rows = await query<StoredFeedbackItem>(`
      SELECT
        s.id::text AS id,
        s.rating,
        s.message,
        s.user_email AS "userEmail",
        s.nickname,
        s.mail_status AS "mailStatus",
        s.mail_error AS "mailError",
        s.created_at AS "createdAt",
        COALESCE((
          SELECT jsonb_agg(jsonb_build_object('id', i.id::text, 'filename', i.filename) ORDER BY i.position ASC)
          FROM feedback_images i
          WHERE i.submission_id = s.id
        ), '[]'::jsonb) AS images
      FROM feedback_submissions s
      ORDER BY s.id DESC
      LIMIT 60
    `)
    return Response.json({
      items: rows.map((row) => ({ ...row, createdAt: new Date(row.createdAt).toISOString() })),
    }, { status: 200, headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (error instanceof HttpError) {
      return Response.json({ error: error.message }, { status: error.status, headers: { 'Cache-Control': 'no-store' } })
    }
    return Response.json({ error: '加载反馈列表失败，请重试。' }, { status: 500, headers: { 'Cache-Control': 'no-store' } })
  }
}

export const POST = route(async (request: Request) => {
  const user = await requireStudyAccount(request, true)
  const { rating, message, images } = await parseFeedbackRequest(request)

  const retryAfter = await feedbackRetryAfter(user.id)
  if (retryAfter > 0) {
    throw new HttpError(429, `提交过于频繁，请在 ${Math.ceil(retryAfter / 60)} 分钟后再试。`)
  }

  // Always persist feedback to PostgreSQL first so no submission is ever lost to SMTP or Gmail spam filtering.
  await query('INSERT INTO profiles (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [user.id])
  const [saved] = await query<{ id: string }>(`
    INSERT INTO feedback_submissions (user_id, user_email, nickname, rating, message, mail_status)
    VALUES (
      $1,
      $2,
      COALESCE((SELECT nickname FROM chat_profiles WHERE user_id = $1), ''),
      $3,
      $4,
      'pending'
    )
    RETURNING id::text AS id
  `, [user.id, user.email, rating, message])
  const submissionId = saved?.id

  if (submissionId && images.length > 0) {
    for (let position = 0; position < images.length; position++) {
      const image = images[position]
      await query(`
        INSERT INTO feedback_images (submission_id, position, filename, content_type, image)
        VALUES ($1::bigint, $2::smallint, $3, $4, $5)
      `, [submissionId, position, image.filename, image.contentType, image.content])
    }
  }

  let mailDelivered = false
  let mailError: string | null = null
  const code = process.env.QQ_SMTP_AUTH_CODE
  if (!code) {
    mailError = 'smtp_not_configured'
  } else {
    const mailPayload = {
      to: authorEmail,
      ...feedbackMail(rating, message, user.email, images, submissionId),
    }
    const timeouts = {
      connectionTimeout: 5_000,
      greetingTimeout: 4_000,
      socketTimeout: images.length > 0 ? 18_000 : 10_000,
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await sendQqMail(code, mailPayload, timeouts)
        mailDelivered = true
        mailError = null
        break
      } catch (error) {
        const failure = smtpFailure(error)
        mailError = failure.reason
        console.error({ operation: 'feedback-mail', submissionId, attempt: attempt + 1, reason: failure.reason })
        if (attempt === 0 && failure.state === 'retryable') {
          await wait(1_500)
          continue
        }
        break
      }
    }
  }

  if (submissionId) {
    await query(
      `UPDATE feedback_submissions SET mail_status = $2, mail_error = $3 WHERE id = $1::bigint`,
      [submissionId, mailDelivered ? 'sent' : 'failed', mailError],
    ).catch(() => {})
  }

  return { sent: true, id: submissionId, mailDelivered }
})
