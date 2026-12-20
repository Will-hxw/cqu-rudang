import type { OtpEvent } from "./neon-webhook"

export const practiceSiteName = "重庆大学入党积极分子练习"
export const crestContentId = "cqu-crest@cqu.xiaoweihua.cn"

export const mailSansFont = "-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Hiragino Sans GB','Microsoft YaHei','Noto Sans SC',sans-serif"
export const mailSerifFont = "'Songti SC','STSong','Noto Serif CJK SC',SimSun,Georgia,serif"
export const mailCreditFont = "'Times New Roman',Times,Georgia,serif"

export type PracticeMailOptions = {
  headerRight?: string
  preheader?: string
}

export function otpTemplate(
  event: Pick<OtpEvent, "purpose" | "code" | "expiresAt">,
  now = Date.now(),
) {
  const reset = event.purpose === "forget-password"
  const subject = `${practiceSiteName} · ${reset ? "密码重置验证码" : "邮箱验证码"}`
  const title = reset ? "重置密码" : "验证邮箱"
  const instruction = reset ? "请在重置密码页面输入以下验证码。" : "请在验证邮箱页面输入以下验证码。"
  const minutes = Math.floor((event.expiresAt - now) / 60_000)
  const validity = minutes > 0
    ? `请在 ${minutes} 分钟内使用，此验证码仅可使用一次。`
    : "验证码即将过期，请尽快使用。"
  const footer = "如非本人操作，可忽略这封邮件。"
  return {
    subject,
    text: [practiceSiteName, title, instruction, event.code, validity, footer].join("\n\n"),
    html: practiceMailHtml(subject, `<h1 style="margin:0 0 10px;font-family:${mailSerifFont};font-size:24px;font-weight:700;line-height:1.35;color:#111318">${title}</h1>
<p style="margin:0 0 20px;font-size:15px;line-height:1.7;color:#374151">${instruction}</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0">
<tr><td align="center" bgcolor="#f4f5f8" style="padding:18px 12px;background:#f4f5f8;border-radius:14px;color:#111318;font-family:${mailCreditFont};font-size:32px;font-weight:700;line-height:1.2;letter-spacing:0.18em;white-space:nowrap">${event.code}</td></tr>
</table>
<p style="margin:14px 0 0;color:#646a73;font-size:13.5px;line-height:1.65">${validity}</p>`, footer),
  }
}

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (char) => (
    char === "&" ? "&amp;" : char === "<" ? "&lt;" : char === ">" ? "&gt;" : char === '"' ? "&quot;" : "&#39;"
  ))
}

export function practiceMailHtml(
  subject: string,
  body: string,
  footer: string,
  options?: PracticeMailOptions,
) {
  const preheader = options?.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:#f4f5f8">${escapeHtml(options.preheader)}</div>\n`
    : ""
  const headerRight = options?.headerRight
    ? `<td align="right" valign="middle" style="padding:0 0 16px 10px;font-family:${mailSansFont};font-size:12px;line-height:1.4;color:#000000;text-decoration:none;white-space:nowrap"><span style="color:#000000;text-decoration:none">${escapeHtml(options.headerRight).replace(/\./g, "&#8203;.&#8203;")}</span></td>`
    : ""
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no">
<title>${escapeHtml(subject)}</title>
<style>a[x-apple-data-detectors],.no-link a{color:inherit!important;text-decoration:none!important;font-size:inherit!important;font-family:inherit!important;font-weight:inherit!important;line-height:inherit!important}</style>
</head>
<body style="margin:0;padding:0;background:#f4f5f8;color:#111318;font-family:${mailSansFont};-webkit-font-smoothing:antialiased">
${preheader}<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f4f5f8" style="background:#f4f5f8">
<tr><td align="center" style="padding:24px 10px 30px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="max-width:540px;border:1px solid #eceef2;border-radius:22px;background:#ffffff;box-shadow:0 12px 36px rgba(17,19,24,0.05)">
<tr><td style="padding:20px 22px 0">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-bottom:1px solid #eceef2"><tr>
<td valign="middle" style="padding-bottom:16px">
<table role="presentation" cellspacing="0" cellpadding="0"><tr>
<td valign="middle" style="padding-right:8px"><img src="cid:${crestContentId}" alt="" width="28" height="28" style="display:block;border:0;border-radius:999px"></td>
<td valign="middle" style="font-family:${mailSansFont};font-size:14.5px;font-weight:700;line-height:1.35;letter-spacing:-0.01em;color:#111318;white-space:nowrap">${practiceSiteName}</td>
</tr></table>
</td>
${headerRight}
</tr></table>
</td></tr>
<tr><td style="padding:24px 22px 22px;font-family:${mailSansFont}">
${body}
</td></tr>
<tr><td style="padding:0 22px 20px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-top:1px solid #eceef2"><tr>
<td style="padding-top:15px;color:#646a73;font-family:${mailSansFont};font-size:12.5px;line-height:1.7">${footer}</td>
</tr></table>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`
}
