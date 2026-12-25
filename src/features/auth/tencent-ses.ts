import { createHash, createHmac } from "node:crypto"
import type { OtpEvent } from "./neon-webhook.ts"
import { practiceSiteName } from "./otp-template.ts"
import { smtpAccount } from "./smtp-retry.ts"

const sesHost = "ses.tencentcloudapi.com"
const sesService = "ses"
const sesVersion = "2020-10-02"
const defaultSesRegion = "ap-hongkong"
const defaultSesFromEmail = "zju@mail.xiaoweihua.cn"

export type TencentSesConfig = {
  secretId: string
  secretKey: string
  region: string
  fromEmail: string
  replyTo: string
  verifyTemplateId?: number
  resetTemplateId?: number
  followupTemplateId?: number
}

type SesErrorPayload = {
  Code?: string
  Message?: string
}

type SesApiResponse = {
  Response?: {
    MessageId?: string
    RequestId?: string
    Error?: SesErrorPayload
  }
}

export class TencentSesError extends Error {
  readonly code: string
  readonly status: number
  readonly fallbackToSmtp: boolean
  readonly retryable: boolean

  constructor(code: string, message: string, status: number) {
    super(message)
    this.name = "TencentSesError"
    this.code = code
    this.status = status
    this.fallbackToSmtp = shouldFallbackToSmtp(code)
    this.retryable = isRetryableSesError(code, status)
  }
}

const templatePendingCooldownMs = 5 * 60 * 1_000
const pausedTemplates = new Map<number, number>()

function parsePositiveInt(value: string | undefined): number | undefined {
  if (!value || !/^[1-9]\d*$/.test(value.trim())) return undefined
  const num = Number(value.trim())
  return Number.isSafeInteger(num) ? num : undefined
}

export function readTencentSesConfig(env: NodeJS.ProcessEnv = process.env): TencentSesConfig | null {
  const secretId = env.TENCENT_SES_SECRET_ID?.trim()
  const secretKey = env.TENCENT_SES_SECRET_KEY?.trim()
  if (!secretId || !secretKey) return null
  return {
    secretId,
    secretKey,
    region: env.TENCENT_SES_REGION?.trim() || defaultSesRegion,
    fromEmail: env.TENCENT_SES_FROM_EMAIL?.trim() || defaultSesFromEmail,
    replyTo: env.TENCENT_SES_REPLY_TO?.trim() || smtpAccount,
    verifyTemplateId: parsePositiveInt(env.TENCENT_SES_VERIFY_TEMPLATE_ID),
    resetTemplateId: parsePositiveInt(env.TENCENT_SES_RESET_TEMPLATE_ID),
    followupTemplateId: parsePositiveInt(env.TENCENT_SES_FOLLOWUP_TEMPLATE_ID),
  }
}

function shouldFallbackToSmtp(code: string): boolean {
  return /Template|WithOutPermission|NotAuthenticatedSender|ExceedSendLimit|LimitExceeded|AuthFailure|UnauthorizedOperation|ServiceUnavailable|InternalError|FrequencyLimit|InsufficientBalance/i.test(code)
}

function isRetryableSesError(code: string, status: number): boolean {
  if (status >= 500 || status === 429) return true
  if (/InvalidEmail|EmailContentIsWrong|IncorrectEmail|InvalidRecipient|Blacklist/i.test(code)) return false
  if (/AuthFailure|UnauthorizedOperation/i.test(code)) return false
  return true
}

function isTemplatePendingError(code: string): boolean {
  return /InvalidTemplateID|TemplateStatus|TemplateNotExist|Template.*Audit|Template.*Review|WithOutPermission/i.test(code)
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest()
}

export function signTencentCloudTc3Request({
  secretId,
  secretKey,
  host,
  service,
  action,
  body,
  timestamp,
}: {
  secretId: string
  secretKey: string
  host: string
  service: string
  action: string
  body: string
  timestamp: number
}) {
  const date = new Date(timestamp * 1_000).toISOString().slice(0, 10)
  const hashedPayload = createHash("sha256").update(body).digest("hex")
  const canonicalHeaders = `content-type:application/json; charset=utf-8\nhost:${host}\nx-tc-action:${action.toLowerCase()}\n`
  const signedHeaders = "content-type;host;x-tc-action"
  const canonicalRequest = `POST\n/\n\n${canonicalHeaders}\n${signedHeaders}\n${hashedPayload}`
  const credentialScope = `${date}/${service}/tc3_request`
  const hashedCanonical = createHash("sha256").update(canonicalRequest).digest("hex")
  const stringToSign = `TC3-HMAC-SHA256\n${timestamp}\n${credentialScope}\n${hashedCanonical}`
  const secretDate = hmacSha256(`TC3${secretKey}`, date)
  const secretService = hmacSha256(secretDate, service)
  const secretSigning = hmacSha256(secretService, "tc3_request")
  const signature = createHmac("sha256", secretSigning).update(stringToSign).digest("hex")
  return `TC3-HMAC-SHA256 Credential=${secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
}

export function isSesTemplatePaused(templateId: number, now = Date.now()): boolean {
  const until = pausedTemplates.get(templateId)
  if (!until) return false
  if (until <= now) {
    pausedTemplates.delete(templateId)
    return false
  }
  return true
}

async function sendTencentSesTemplate({
  config,
  to,
  subject,
  templateId,
  templateData,
  triggerType,
  timeoutMs = 5_000,
}: {
  config: TencentSesConfig
  to: string
  subject: string
  templateId: number
  templateData: Record<string, string>
  triggerType: 0 | 1
  timeoutMs?: number
}) {
  const action = "SendEmail"
  const timestamp = Math.floor(Date.now() / 1_000)
  const payload = {
    FromEmailAddress: `${practiceSiteName} <${config.fromEmail}>`,
    Destination: [to],
    ReplyToAddresses: config.replyTo,
    Subject: subject,
    TriggerType: triggerType,
    Template: {
      TemplateID: templateId,
      TemplateData: JSON.stringify(templateData),
    },
  }
  const body = JSON.stringify(payload)
  const authorization = signTencentCloudTc3Request({
    secretId: config.secretId,
    secretKey: config.secretKey,
    host: sesHost,
    service: sesService,
    action,
    body,
    timestamp,
  })

  const response = await fetch(`https://${sesHost}/`, {
    method: "POST",
    headers: {
      Authorization: authorization,
      "Content-Type": "application/json; charset=utf-8",
      Host: sesHost,
      "X-TC-Action": action,
      "X-TC-Timestamp": String(timestamp),
      "X-TC-Version": sesVersion,
      "X-TC-Region": config.region,
    },
    body,
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  })

  const json = await response.json().catch(() => null) as SesApiResponse | null
  const apiError = json?.Response?.Error
  if (!response.ok || apiError) {
    const code = apiError?.Code || `HttpError.${response.status}`
    const message = apiError?.Message || `Tencent SES request failed (${response.status})`
    if (isTemplatePendingError(code)) {
      pausedTemplates.set(templateId, Date.now() + templatePendingCooldownMs)
    }
    throw new TencentSesError(code, message, response.status)
  }
  if (!json?.Response?.MessageId) {
    throw new TencentSesError("InvalidResponse", "Tencent SES returned no MessageId", response.status)
  }
  pausedTemplates.delete(templateId)
  return json.Response.MessageId
}

export async function sendOtpViaTencentSes(
  event: OtpEvent,
  config: TencentSesConfig,
  now = Date.now(),
): Promise<boolean> {
  const reset = event.purpose === "forget-password"
  const templateId = reset ? config.resetTemplateId : config.verifyTemplateId
  if (!templateId || isSesTemplatePaused(templateId, now)) return false
  const minutes = String(Math.max(1, Math.floor((event.expiresAt - now) / 60_000)))
  const subject = `${practiceSiteName} · ${reset ? "密码重置验证码" : "邮箱验证码"}`
  await sendTencentSesTemplate({
    config,
    to: event.email,
    subject,
    templateId,
    templateData: { code: event.code, minutes },
    triggerType: 1,
    timeoutMs: 4_500,
  })
  return true
}

export async function sendFollowupViaTencentSes(
  toEmail: string,
  config: TencentSesConfig,
  now = new Date(),
): Promise<boolean> {
  const templateId = config.followupTemplateId
  if (!templateId || isSesTemplatePaused(templateId, now.getTime())) return false
  const dateParts = Object.fromEntries(new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "numeric", day: "numeric",
  }).formatToParts(now).map(({ type, value }) => [type, value]))
  const compactDate = `${dateParts.year}.${dateParts.month.padStart(2, "0")}.${dateParts.day.padStart(2, "0")}`
  await sendTencentSesTemplate({
    config,
    to: toEmail,
    subject: `${practiceSiteName} · 欢迎把题库分享给同学`,
    templateId,
    templateData: { compactDate },
    triggerType: 0,
    timeoutMs: 5_000,
  })
  return true
}

export function tencentSesFailure(error: TencentSesError) {
  if (/AuthFailure|UnauthorizedOperation/i.test(error.code)) {
    return { state: "failed", reason: "smtp_auth" } as const
  }
  if (/FrequencyLimit|LimitExceeded|ExceedSendLimit/i.test(error.code)) {
    return { state: "retryable", reason: "smtp_temporary_rejection" } as const
  }
  if (!error.retryable) {
    return { state: "failed", reason: "smtp_rejection" } as const
  }
  return { state: "retryable", reason: "smtp_rejection" } as const
}
