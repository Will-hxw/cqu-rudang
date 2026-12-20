import "server-only"

import { setTimeout as wait } from "node:timers/promises"
import { query } from "@/server/db"
import { signupFollowupMailer, smtpAccount, smtpFailure } from "./qq-mail"
import { signupFollowupMessageId, signupFollowupTemplate } from "./signup-followup-template"

type Claim = { user_id: string; email: string; attempts: number; wave: number }

async function deliverOne(
  claim: Claim,
  send: Awaited<ReturnType<typeof signupFollowupMailer>>["send"],
) {
  const wave = claim.wave ?? 1
  try {
    await send({
      ...signupFollowupTemplate(smtpAccount),
      to: { name: "", address: claim.email },
      replyTo: smtpAccount,
      messageId: signupFollowupMessageId(claim.user_id, wave),
    })
  } catch (error) {
    const { state, reason } = smtpFailure(error)
    const shouldRetry = claim.attempts < 6 && (state === "retryable" || reason === "smtp_auth")
    const nextState = shouldRetry ? "retryable" : state === "retryable" ? "failed" : state
    await query(
      `UPDATE signup_followup_deliveries SET state = $2, failure = $3,
        retry_at = CASE WHEN $2 = 'retryable' THEN statement_timestamp() +
          CASE WHEN $3 = 'smtp_auth' THEN interval '1 hour' ELSE interval '15 minutes' END
          ELSE NULL END,
        updated_at = statement_timestamp()
        WHERE user_id = $1 AND state = 'sending' AND attempts = $4 AND wave = $5`,
      [claim.user_id, nextState, reason, claim.attempts, wave],
    )
    console.error({ operation: "signup_followup", state: nextState, reason, wave })
    return { state: nextState, reason }
  }

  // An interrupted send can have been accepted. Keep pending claims out of the retry pool.
  await query(
    `UPDATE signup_followup_deliveries SET state = 'sent', updated_at = statement_timestamp()
      WHERE user_id = $1 AND state = 'sending' AND attempts = $2 AND wave = $3`,
    [claim.user_id, claim.attempts, wave],
  )
  return { state: "sent" as const, reason: null }
}

export async function deliverSignupFollowup(
  smtpAuthorizationCode: string,
  options?: { enqueue?: boolean },
) {
  let mailer: Awaited<ReturnType<typeof signupFollowupMailer>> | null = null
  let sent = 0
  let processed = 0
  try {
    if (options?.enqueue !== false) {
      await query("SELECT enqueue_signup_followups()")
    }
    while (processed < 3) {
      const [claim] = await query<Claim>("SELECT * FROM claim_signup_followup(false)")
      if (!claim) return { result: sent > 0 ? "sent" as const : "idle" as const, sent, more: false }
      mailer ??= await signupFollowupMailer(smtpAuthorizationCode)
      const outcome = await deliverOne(claim, mailer.send)
      processed++
      if (outcome.state === "sent") {
        sent++
      } else if (outcome.reason !== "smtp_rejection") {
        // Stop immediately on auth, connection, throttling, or uncertain transport errors.
        return { result: outcome.state, sent, more: false }
      }
      if (processed < 3) await wait(1_000)
    }
    return { result: "sent" as const, sent, more: true }
  } finally {
    mailer?.close()
  }
}
