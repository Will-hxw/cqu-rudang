export type FeedbackMailImage = {
  filename: string
  contentType: string
  content: Buffer
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function feedbackMail(
  rating: string,
  message: string,
  email: string,
  images: readonly FeedbackMailImage[] = [],
  submissionId?: string,
) {
  const baseText = `整体评价：${rating}\n注册邮箱：${email}${message ? `\n\n意见或建议：\n${message}` : ''}`
  const subject = submissionId
    ? `【练习站意见反馈 #${submissionId}】${rating}`
    : `【练习站意见反馈】${rating}`
  const threading = submissionId
    ? {
      messageId: `<feedback-${submissionId}@cqu.xiaoweihua.cn>`,
      headers: { 'X-Entity-Ref-ID': `feedback-${submissionId}` },
    }
    : {}
  const base = {
    replyTo: { name: '', address: email },
    subject,
    ...threading,
    text: images.length > 0 ? `${baseText}\n\n附带截图：${images.length} 张` : baseText,
  }
  if (!images.length) return base

  const attachments = images.map((image, index) => ({
    filename: image.filename,
    content: image.content,
    contentType: image.contentType,
    cid: `feedback-image-${index + 1}@cqu.xiaoweihua.cn`,
  }))
  const html = [
    '<div style="font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,\'PingFang SC\',\'Microsoft YaHei\',sans-serif;color:#111;line-height:1.65;">',
    `<p style="margin:0 0 8px;"><strong>整体评价：</strong>${escapeHtml(rating)}</p>`,
    `<p style="margin:0 0 16px;"><strong>注册邮箱：</strong>${escapeHtml(email)}</p>`,
    message ? `<div style="margin:0 0 16px;padding:12px 14px;background:#f5f5f5;border-radius:8px;white-space:pre-wrap;">${escapeHtml(message)}</div>` : '',
    `<p style="margin:0 0 10px;"><strong>附带截图（${attachments.length} 张）：</strong></p>`,
    ...attachments.map((attachment, index) =>
      `<div style="margin:0 0 14px;"><img src="cid:${attachment.cid}" alt="反馈截图 ${index + 1}" style="display:block;max-width:100%;height:auto;border:1px solid #e5e5e5;border-radius:8px;" /></div>`),
    '</div>',
  ].join('')

  return { ...base, html, attachments }
}
