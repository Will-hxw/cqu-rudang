import "server-only"

import { setTimeout as wait } from "node:timers/promises"
import { query } from "@/server/db"
import type { OtpEvent } from "./neon-webhook"
import { sendOtpMail, smtpFailure } from "./qq-mail"
import {
  sendOtpViaTencentSes,
  TencentSesError,
  tencentSesFailure,
  type TencentSesConfig,
} from "./tencent-ses"

type DeliveryState = "sending" | "sent" | "retryable" | "failed" | "uncertain"
export type OtpDeliveryChannels = {
  smtpAuthorizationCode?: string
  ses?: TencentSesConfig | null
}

const maxOtpAttempts = 10
const inlineRetryDelayMs = 2_500

function classifyOtpFailure(error: unknown) {
  if (error instanceof TencentSesError) return tencentSesFailure(error)
  return smtpFailure(error)
}

async function sendOtpThroughChannels(event: OtpEvent, channels: OtpDeliveryChannels) {
  const { ses, smtpAuthorizationCode } = channels
  if (ses) {
    try {
      const sentBySes = await sendOtpViaTencentSes(event, ses)
      if (sentBySes) return
    } catch (error) {
      if (!(error instanceof TencentSesError) || !error.fallbackToSmtp || !smtpAuthorizationCode) {
        throw error
      }
      console.warn({ operation: "otp_mail", provider: "tencent_ses", fallback: "qq_smtp", code: error.code })
    }
  }
  if (!smtpAuthorizationCode) {
    throw new TencentSesError("FailedOperation.InvalidTemplateID", "No available OTP mail channel", 503)
  }
  await sendOtpMail(event, smtpAuthorizationCode)
}

export async function deliverOtp(event: OtpEvent, mail: string | OtpDeliveryChannels) {
  const channels: OtpDeliveryChannels = typeof mail === "string" ? { smtpAuthorizationCode: mail } : mail
  const [claimed] = await query<{ event_id: string; attempts: number }>(
    `INSERT INTO auth_otp_deliveries (event_id, state, attempts, expires_at)
      VALUES ($1, 'sending', 1, $2)
      ON CONFLICT (event_id) DO UPDATE SET
        state = 'sending', attempts = auth_otp_deliveries.attempts + 1,
        failure = NULL, updated_at = statement_timestamp()
      WHERE auth_otp_deliveries.state = 'retryable'
        AND auth_otp_deliveries.attempts < $3
        AND auth_otp_deliveries.expires_at > statement_timestamp()
      RETURNING event_id, attempts`,
    [event.id, new Date(event.expiresAt).toISOString(), maxOtpAttempts],
  )

  if (!claimed) {
    const [existing] = await query<{ state: DeliveryState }>(
      "SELECT state FROM auth_otp_deliveries WHERE event_id = $1",
      [event.id],
    )
    return existing?.state === "sent"
  }

  let lastError: unknown
  let sent = false
  for (let pass = 0; pass < 2; pass++) {
    try {
      await sendOtpThroughChannels(event, channels)
      sent = true
      break
    } catch (error) {
      lastError = error
      const { state } = classifyOtpFailure(error)
      const canInlineRetry = pass === 0
        && claimed.attempts === 1
        && state === "retryable"
        && event.expiresAt - Date.now() > 15_000
      if (!canInlineRetry) break
      await wait(inlineRetryDelayMs)
    }
  }

  if (!sent) {
    const { state, reason } = classifyOtpFailure(lastError)
    await query(
      `UPDATE auth_otp_deliveries
        SET state = $2, failure = $3, updated_at = statement_timestamp()
        WHERE event_id = $1 AND state = 'sending'`,
      [event.id, state, reason],
    )
    return false
  }

  const [delivered] = await query<{ event_id: string }>(
    `UPDATE auth_otp_deliveries
      SET state = 'sent', updated_at = statement_timestamp()
      WHERE event_id = $1 AND state = 'sending'
      RETURNING event_id`,
    [event.id],
  )
  return Boolean(delivered)
}
