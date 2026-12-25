export const smtpAccount = "1176843521@qq.com"

export const followupRetryScheduleMinutes = [20, 40, 60, 120, 240, 360] as const

export function signupFollowupRetryMinutes(reason: string, attempts: number) {
  if (reason === "smtp_auth") return 60
  const index = Math.min(Math.max(attempts - 1, 0), followupRetryScheduleMinutes.length - 1)
  return followupRetryScheduleMinutes[index]
}

const nonExistentRecipientPattern = /non-existent account|mailbox not found|user not found|no such user|user does not exist|invalid recipient|bad destination mailbox/i

export function smtpFailure(error: unknown) {
  const issue = error as {
    code?: string
    command?: string
    responseCode?: number
    response?: string
  } | null
  const response = issue?.responseCode

  if (issue?.code === "EAUTH") return { state: "failed", reason: "smtp_auth" } as const
  if (typeof response === "number" && response >= 400 && response < 500) {
    return { state: "retryable", reason: "smtp_temporary_rejection" } as const
  }
  if (typeof response === "number" && response >= 500 && response < 600) {
    if (typeof issue?.response === "string" && nonExistentRecipientPattern.test(issue.response)) {
      return { state: "failed", reason: "smtp_rejection" } as const
    }
    return { state: "retryable", reason: "smtp_rejection" } as const
  }
  if (issue?.code === "EDNS" || issue?.command === "CONN" || issue?.command === "EHLO") {
    return { state: "retryable", reason: "smtp_connection" } as const
  }
  return { state: "uncertain", reason: "smtp_unconfirmed" } as const
}
