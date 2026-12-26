export const announcementBoldToken = /(\*\*[^*\n]+\*\*)/gu

// Only server-issued AI broadcasts can embed a locally hosted handout preview.
export function broadcastImage(
  message: { id: string; author?: boolean; aiReplyTo?: string; body: string },
  siteUrl: string,
) {
  if (!message.author || message.aiReplyTo !== `-${message.id}`) return null
  const [caption, url, extra] = message.body.split('\n')
  if (!caption?.trim() || !url || extra !== undefined) return null
  const origin = siteUrl.replace(/\/+$/, '')
  if (!url.startsWith(origin)) return null
  const src = url.slice(origin.length)
  const match = /^(\/chat-images\/[a-z0-9-]+-[a-f0-9]{10})\.png$/.exec(src)
  return match ? { caption, src, thumbnail: `${match[1]}.thumb.png` } : null
}

const announcementSectionHeading = /^[一二三四五六七八九十]+、/u
const announcementBulletLine = /^[-*•·]\s+/u

export type AnnouncementNode =
  | { kind: 'heading'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'paragraph'; text: string }

/**
 * 将群公告纯文本（含 `一、…` 小节标题、`- / * / •` 无序列表）解析为结构化块，
 * 以便前端按标准 Markdown 语义（`<ul><li>`）渲染，同时兼容紧邻与松散列表。
 */
export function parseAnnouncementBlocks(body: string): AnnouncementNode[][] {
  const blocks: AnnouncementNode[][] = []
  let current: AnnouncementNode[] = []
  let sawBlankLine = false

  const flushBlock = () => {
    if (current.length > 0) {
      blocks.push(current)
      current = []
    }
  }

  for (const rawLine of body.replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = rawLine.trim()
    if (!trimmed) {
      sawBlankLine = true
      continue
    }
    if (announcementSectionHeading.test(trimmed)) {
      flushBlock()
      sawBlankLine = false
      current.push({ kind: 'heading', text: trimmed.replaceAll('**', '') })
      continue
    }
    if (announcementBulletLine.test(trimmed)) {
      const content = trimmed.replace(announcementBulletLine, '')
      const prev = current[current.length - 1]
      if (prev && prev.kind === 'list') {
        prev.items.push(content)
      } else {
        if (sawBlankLine) flushBlock()
        current.push({ kind: 'list', items: [content] })
      }
      sawBlankLine = false
      continue
    }
    if (sawBlankLine) flushBlock()
    sawBlankLine = false
    current.push({ kind: 'paragraph', text: rawLine })
  }
  flushBlock()
  return blocks
}
