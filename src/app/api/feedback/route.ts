import { sendQqMail, smtpFailure } from '@/features/auth/qq-mail'
import { feedbackMail, type FeedbackMailImage } from '@/features/auth/feedback-template'
import { feedbackRetryAfter } from '@/features/auth/rate-limit'
import { authorEmail, requireStudyAccount } from '@/features/auth/server'
import {
  detectFeedbackImageType,
  feedbackMaxFormBytes,
  feedbackMaxImageBytes,
  feedbackMaxImages,
  feedbackMaxLength,
  feedbackMaxTotalImageBytes,
  feedbackRatings,
} from '@/features/study/feedback'
import { HttpError, parseBody, route } from '@/server/http'

export const runtime = 'nodejs'

type ParsedFeedback = {
  rating: typeof feedbackRatings[number]
  message: string
  images: FeedbackMailImage[]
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
  const contentLengthHeader = request.headers.get('content-length')
  if (contentLengthHeader) {
    const contentLength = Number(contentLengthHeader)
    if (Number.isFinite(contentLength) && contentLength > feedbackMaxFormBytes) {
      throw new HttpError(413, '反馈内容或图片过大，请减少图片后重试。')
    }
  }

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    throw new HttpError(400, '请求格式有误。')
  }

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

export const POST = route(async (request: Request) => {
  const user = await requireStudyAccount(request, true)
  const { rating, message, images } = await parseFeedbackRequest(request)

  const code = process.env.QQ_SMTP_AUTH_CODE
  if (!code) throw new HttpError(503, '暂时无法提交反馈，请稍后再试。')
  const retryAfter = await feedbackRetryAfter(user.id)
  if (retryAfter > 0) {
    throw new HttpError(429, `提交过于频繁，请在 ${Math.ceil(retryAfter / 60)} 分钟后再试。`)
  }

  try {
    await sendQqMail(code, {
      to: authorEmail,
      ...feedbackMail(rating, message, user.email, images),
    }, {
      connectionTimeout: 5_000,
      greetingTimeout: 4_000,
      socketTimeout: images.length > 0 ? 18_000 : 10_000,
    })
  } catch (error) {
    const failure = smtpFailure(error)
    console.error({ operation: 'feedback-mail', reason: failure.reason })
    if (failure.state === 'uncertain') {
      throw new HttpError(503, '暂未确认发送结果，请稍后再试。')
    }
    throw new HttpError(503, '反馈暂未发出，请稍后重试。')
  }

  return { sent: true }
})
