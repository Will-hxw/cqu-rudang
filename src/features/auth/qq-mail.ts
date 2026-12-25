import "server-only"

import { readFile } from "node:fs/promises"
import { join } from "node:path"
import nodemailer, { type SendMailOptions } from "nodemailer"
import type { OtpEvent } from "./neon-webhook"
import { crestContentId, otpTemplate, practiceSiteName } from "./otp-template"
import { shareQrContentId } from "./signup-followup-template"
import { smtpAccount } from "./smtp-retry"
export { smtpAccount, smtpFailure } from "./smtp-retry"

const smtpHost = "smtp.qq.com"

type QqTransportTimeouts = {
  connectionTimeout?: number
  greetingTimeout?: number
  socketTimeout?: number
}

function qqTransport(smtpAuthorizationCode: string, pool = false, timeouts?: QqTransportTimeouts) {
  return nodemailer.createTransport({
    host: smtpHost,
    port: 465,
    secure: true,
    auth: { user: smtpAccount, pass: smtpAuthorizationCode },
    tls: { minVersion: "TLSv1.2", servername: smtpHost },
    connectionTimeout: timeouts?.connectionTimeout ?? 2_500,
    greetingTimeout: timeouts?.greetingTimeout ?? 2_000,
    socketTimeout: timeouts?.socketTimeout ?? 4_000,
    disableFileAccess: true,
    disableUrlAccess: true,
    ...(pool ? { pool: true, maxConnections: 1, maxMessages: 3, maxRequeues: 0 } : {}),
  })
}

async function sendFromQq(transport: ReturnType<typeof qqTransport>, message: Omit<SendMailOptions, "from">) {
  const result = await transport.sendMail({
    ...message,
    from: { name: practiceSiteName, address: smtpAccount },
  })
  if (result.accepted?.length !== 1 || result.rejected?.length > 0) {
    throw Object.assign(new Error("Unexpected SMTP recipient result"), { code: "EENVELOPE" })
  }
}

export function sendQqMail(
  smtpAuthorizationCode: string,
  message: Omit<SendMailOptions, "from">,
  timeouts?: QqTransportTimeouts,
) {
  return sendFromQq(qqTransport(smtpAuthorizationCode, false, timeouts), message)
}

export async function sendOtpMail(event: OtpEvent, smtpAuthorizationCode: string) {
  const crest = await readFile(join(process.cwd(), "public/cqu-crest.png"))
  await sendQqMail(smtpAuthorizationCode, {
    ...otpTemplate(event),
    to: { name: "", address: event.email },
    attachments: [crestAttachment(crest)],
    messageId: `<otp-${event.id}@cqu.xiaoweihua.cn>`,
  })
}

function crestAttachment(crest: Buffer) {
  return { filename: "cqu-crest.png", content: crest, contentType: "image/png", cid: crestContentId }
}

function shareQrAttachment(qr: Buffer) {
  return { filename: "cqu-share-qr.png", content: qr, contentType: "image/png", cid: shareQrContentId }
}

export async function signupFollowupMailer(smtpAuthorizationCode: string) {
  const [crest, shareQr] = await Promise.all([
    readFile(join(process.cwd(), "public/cqu-crest.png")).then(crestAttachment),
    readFile(join(process.cwd(), "public/cqu-share-qr.png")).then(shareQrAttachment),
  ])
  const transport = qqTransport(smtpAuthorizationCode, false)
  return {
    send: (message: Omit<SendMailOptions, "from" | "attachments">) =>
      sendFromQq(transport, { ...message, attachments: [crest, shareQr] }),
    close: () => transport.close(),
  }
}
