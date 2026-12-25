import "server-only"

import { query } from "@/server/db"
import { signupFollowupMailer, smtpAccount, smtpFailure } from "./qq-mail"
import { signupFollowupMessageId, signupFollowupTemplate } from "./signup-followup-template"
import { signupFollowupRetryMinutes } from "./smtp-retry"

type Claim = { user_id: string; email: string; attempts: number }

async function deliverOne(
  claim: Claim,
  send: Awaited<ReturnType<typeof signupFollowupMailer>>["send"],
) {
  try {
    await send({
      ...signupFollowupTemplate(smtpAccount),
      to: { name: "", address: claim.email },
      replyTo: smtpAccount,
      messageId: signupFollowupMessageId(claim.user_id),
    })
  } catch (error) {
    const { state, reason } = smtpFailure(error)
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
    return { state: nextState, reason }
  }

  // An interrupted send can have been accepted. Keep pending claims out of the retry pool.
  await query(
    `UPDATE signup_followup_deliveries SET state = 'sent', updated_at = statement_timestamp()
      WHERE user_id = $1 AND state = 'sending' AND attempts = $2`,
    [claim.user_id, claim.attempts],
  )
  return { state: "sent" as const, reason: null }
}

export async function deliverSignupFollowup(
  smtpAuthorizationCode: string,
  options?: { enqueue?: boolean },
) {
  let mailer: Awaited<ReturnType<typeof signupFollowupMailer>> | null = null
  try {
    if (options?.enqueue !== false) {
      await query("SELECT enqueue_signup_followups()")
    }
    const [claim] = await query<Claim>("SELECT * FROM claim_signup_followup(false)")
    if (!claim) return { result: "idle" as const, sent: 0, more: false, reason: null }
    mailer = await signupFollowupMailer(smtpAuthorizationCode)
    const outcome = await deliverOne(claim, mailer.send)
    if (outcome.state === "sent") {
      return { result: "sent" as const, sent: 1, more: false, reason: null }
    }
    return { result: outcome.state, sent: 0, more: false, reason: outcome.reason }
  } finally {
    mailer?.close()
  }
}
