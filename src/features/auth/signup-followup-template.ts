import { createHash } from "node:crypto"
import {
  mailCreditFont,
  mailSansFont,
  mailSerifFont,
  practiceMailHtml,
  practiceSiteName,
} from "./otp-template.ts"

export const signupFollowupSite = "https://cqu.xiaoweihua.cn"
export const signupFollowupPath = "/api/internal/signup-followup"
export const shareQrContentId = "cqu-share-qr@cqu.xiaoweihua.cn"

export function signupFollowupMessageId(userId: string, wave = 1) {
  const recipientKey = createHash("sha256").update(userId).digest("hex")
  return wave > 1
    ? `<signup-followup-w${wave}-${recipientKey}@cqu.xiaoweihua.cn>`
    : `<signup-followup-${recipientKey}@cqu.xiaoweihua.cn>`
}

export function signupFollowupTemplate(sender: string, now = new Date()) {
  const site = signupFollowupSite + "/"
  const shareUrl = signupFollowupSite + "/share"
  const copyUrl = shareUrl + "?copy=1"
  const qrImageUrl = signupFollowupSite + "/cqu-share-qr.png"
  const feedback = site + "#feedback"
  const dateParts = Object.fromEntries(new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "numeric", day: "numeric",
  }).formatToParts(now).map(({ type, value }) => [type, value]))
  const date = `${dateParts.year} 年 ${dateParts.month} 月 ${dateParts.day} 日`
  const compactDate = `${dateParts.year}.${dateParts.month.padStart(2, "0")}.${dateParts.day.padStart(2, "0")}`
  const title = "欢迎把题库分享给同学"
  const subject = `${practiceSiteName} · ${title}`
  const preheader = "把题库分享给身边的同学，也欢迎通过意见反馈告诉我们你的体验是「夯爆了」还是「拉完了」。"

  const introStart = "同学你好，感谢使用练习平台。若题库对你的备考有帮助，"
  const invitation = "欢迎分享给身边的同学"
  const introEnd = "，也欢迎日后推荐给学弟学妹。"
  const compensation = "如你使用本平台备考后未通过本次结业考试，可联系下方邮箱申请补偿。"

  const emphasis = "color:#111318;font-weight:600"
  const linkStyle = "color:#1d4ed8;font-weight:600;text-decoration:underline;text-underline-offset:3px;white-space:nowrap"

  const body = `<h1 style="margin:0 0 12px;font-family:${mailSerifFont};font-size:24px;font-weight:700;line-height:1.35;letter-spacing:-0.01em;color:#111318">${title}</h1>
<p style="margin:0 0 22px;font-size:15px;line-height:1.78;color:#374151">${introStart}<strong style="${emphasis}">${invitation}</strong>${introEnd}</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f4f5f8" style="background:#f4f5f8;border-radius:16px">
<tr><td style="padding:16px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0">
<tr>
<td valign="middle" style="padding-right:14px">
<div style="margin:0 0 6px;font-family:${mailSansFont};font-size:15px;font-weight:700;line-height:1.4;color:#111318">扫码或复制链接分享</div>
<div style="margin:0;font-size:12.5px;line-height:1.65;color:#646a73">手机长按二维码保存，电脑点图可看大图发群。</div>
</td>
<td width="92" valign="middle" align="right" style="width:92px">
<table role="presentation" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="background:#ffffff;border:1px solid #e5e7eb;border-radius:12px">
<tr><td align="center" style="padding:6px 6px 5px">
<a href="${qrImageUrl}" style="display:block;text-decoration:none"><img src="cid:${shareQrContentId}" alt="扫码访问${practiceSiteName}" width="76" height="76" style="display:block;border:0;border-radius:4px"></a>
<div style="padding-top:4px;font-size:10px;line-height:1.2;color:#69707c;white-space:nowrap">长按保存</div>
</td></tr>
</table>
</td>
</tr>
</table>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:13px">
<tr><td bgcolor="#ffffff" style="background:#ffffff;border:1px solid #e2e5ec;border-radius:12px;padding:5px 5px 5px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0">
<tr>
<td valign="middle" style="padding-right:8px">
<a href="${site}" style="color:#111318;font-family:${mailSansFont};font-size:12.5px;font-weight:600;line-height:1.3;letter-spacing:-0.01em;text-decoration:none;white-space:nowrap">${signupFollowupSite}</a>
</td>
<td valign="middle" align="right" style="white-space:nowrap">
<a href="${copyUrl}" style="display:inline-block;padding:8px 12px;background:#111318;color:#ffffff;font-family:${mailSansFont};font-size:12.5px;font-weight:600;line-height:1.2;border-radius:8px;text-decoration:none;white-space:nowrap">分享 / 复制</a>
</td>
</tr>
</table>
</td></tr>
</table>
</td></tr>
</table>
<p style="margin:22px 0 0;font-size:14.5px;line-height:1.78;color:#374151">欢迎通过<a href="${feedback}" style="${linkStyle}">意见反馈</a>告诉我们，你的体验是<strong style="${emphasis};white-space:nowrap">「夯爆了」</strong>还是<strong style="${emphasis};white-space:nowrap">「拉完了」</strong>。</p>
<p style="margin:14px 0 0;font-size:13.5px;line-height:1.7;color:#646a73">${compensation}</p>`

  const footer = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0">
<tr>
<td colspan="2" style="padding-bottom:4px;font-family:${mailSansFont};font-size:12.5px;line-height:1.6;color:#646a73">联系邮箱 <a href="mailto:${sender}" style="color:#111318;text-decoration:underline">${sender}</a></td>
</tr>
<tr>
<td valign="baseline" style="font-family:${mailSansFont};font-size:12.5px;line-height:1.6;color:#646a73;white-space:nowrap">练习站 <a href="${site}" style="color:#111318;text-decoration:underline">cqu.xiaoweihua.cn</a></td>
<td align="right" valign="baseline" style="padding-left:10px;font-family:${mailCreditFont};font-size:13.5px;line-height:1.5;color:#646a73;white-space:nowrap">Hua Xiaowei &mdash; ZJU</td>
</tr>
</table>`

  const text = [
    `${practiceSiteName} · ${date}`,
    title,
    introStart + invitation + introEnd,
    `分享链接：${signupFollowupSite}\n一键复制 / 保存二维码：${copyUrl}`,
    `欢迎通过意见反馈告诉我们，你的体验是「夯爆了」还是「拉完了」。\n意见反馈：${feedback}`,
    compensation,
    `联系邮箱：${sender}\nHua Xiaowei — ZJU`,
  ].join("\n\n")

  return {
    subject,
    text,
    html: practiceMailHtml(subject, body, footer, { headerRight: compactDate, preheader }),
  }
}
