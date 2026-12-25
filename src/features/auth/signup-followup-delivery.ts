import "server-only"

import { setTimeout as wait } from "node:timers/promises"
import { query } from "@/server/db"
import { signupFollowupMailer, smtpAccount, smtpFailure } from "./qq-mail"
import { signupFollowupMessageId, signupFollowupTemplate } from "./signup-followup-template"
import { signupFollowupRetryMinutes } from "./smtp-retry"
import {
  sendFollowupViaTencentSes,
  TencentSesError,
  tencentSesFailure,
  type TencentSesConfig,
} from "./tencent-ses"

type Claim = { user_id: string; email: string; attempts: number }
export type FollowupDeliveryChannels = {
  smtpAuthorizationCode?: string
  ses?: TencentSesConfig | null
}

const sesBatchLimit = 5
const sesItemDelayMs = 150

function classifyFollowupFailure(error: unknown) {
  if (error instanceof TencentSesError) return tencentSesFailure(error)
  return smtpFailure(error)
}

async function deliverOne(claim: Claim, channels: FollowupDeliveryChannels) {
  let mailer: Awaited<ReturnType<typeof signupFollowupMailer>> | null = null
  let provider: "tencent_ses" | "qq_smtp" = "qq_smtp"
  try {
    let sentBySes = false
    if (channels.ses) {
      try {
        sentBySes = await sendFollowupViaTencentSes(claim.email, channels.ses)
        if (sentBySes) provider = "tencent_ses"
      } catch (error) {
        if (!(error instanceof TencentSesError) || !error.fallbackToSmtp || !channels.smtpAuthorizationCode) {
          throw error
        }
        console.warn({ operation: "signup_followup", provider: "tencent_ses", fallback: "qq_smtp", code: error.code })
      }
    }
    if (!sentBySes) {
      if (!channels.smtpAuthorizationCode) {
        throw new TencentSesError("FailedOperation.InvalidTemplateID", "No available follow-up mail channel", 503)
      }
      mailer = await signupFollowupMailer(channels.smtpAuthorizationCode)
      await mailer.send({
        ...signupFollowupTemplate(smtpAccount),
        to: { name: "", address: claim.email },
        replyTo: smtpAccount,
        messageId: signupFollowupMessageId(claim.user_id),
      })
    }
  } catch (error) {
    const { state, reason } = classifyFollowupFailure(error)
    const shouldRetry = state === "retryable" || reason === "smtp_auth"
    const nextState = shouldRetry ? "retryable" : state
    const retryMinutes = shouldRetry ? signupFollowupRetryMinutes(reason, claim.attempts) : null
    await query(
      `UPDATE signup_followup_deliveries SET state = $2, failure = $3,
        retry_at = CASE WHEN $5::int IS NOT NULL THEN statement_timestamp() + ($5::int * interval '1 minute')
          ELSE NULL END,
        updated_at = statement_timestamp()
        WHERE user_id = $1 AND state = 'sending' AND attempts = $4`,
      [claim.user_id, nextState, reason, claim.attempts, retryMinutes],
    )
    console.error({ operation: "signup_followup", state: nextState, reason, retryMinutes })
    return { state: nextState, reason, provider }
  } finally {
    mailer?.close()
  }

  // An interrupted send can have been accepted. Keep pending claims out of the retry pool.
  await query(
    `UPDATE signup_followup_deliveries SET state = 'sent', updated_at = statement_timestamp()
      WHERE user_id = $1 AND state = 'sending' AND attempts = $2`,
    [claim.user_id, claim.attempts],
  )
  return { state: "sent" as const, reason: null, provider }
}

export async function deliverSignupFollowup(
  mail: string | FollowupDeliveryChannels,
  options?: { enqueue?: boolean },
) {
  const channels: FollowupDeliveryChannels = typeof mail === "string" ? { smtpAuthorizationCode: mail } : mail
  if (options?.enqueue !== false) {
    await query("SELECT enqueue_signup_followups()")
  }

  let sent = 0
  let usedSesOnly = true
  for (let processed = 0; processed < sesBatchLimit; processed++) {
    const [claim] = await query<Claim>("SELECT * FROM claim_signup_followup(false)")
    if (!claim) {
      return { result: sent > 0 ? "sent" as const : "idle" as const, sent, more: false, reason: null }
    }
    const outcome = await deliverOne(claim, channels)
    if (outcome.state !== "sent") {
      return {
        result: sent > 0 ? "sent" as const : outcome.state,
        sent,
        more: false,
        reason: sent > 0 ? null : outcome.reason,
      }
    }
    sent += 1
    // When falling back to personal QQ SMTP, stay at 1 email per tick to avoid QQ frequency limits.
    if (outcome.provider !== "tencent_ses") {
      usedSesOnly = false
      return { result: "sent" as const, sent, more: false, reason: null }
    }
    if (processed + 1 < sesBatchLimit) await wait(sesItemDelayMs)
  }

  return { result: "sent" as const, sent, more: usedSesOnly, reason: null }
}
