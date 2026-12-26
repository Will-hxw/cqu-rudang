import { answerLetters, letter, type Question } from './api.ts'
import { cleanExplanationText, pickValuableDistractors } from './explanation-distractors.ts'
import {
  buildFilterSummary,
  buildStudyHandoutFilename,
  formatExportDate,
  groupQuestionsByTopicOrder,
  listTitleMap,
  sectionNumber,
  type StudyHandoutMeta,
} from './pdf-handout.ts'

const A4_WIDTH_PT = 595.28
const A4_HEIGHT_PT = 841.89
const RENDER_SCALE = 2.5 // 180 DPI (1488 × 2105 px) — crisp CJK strokes + compact JPEG size
const JPEG_QUALITY = 0.86

const SERIF_FONT = '"Source Han Serif SC", "Noto Serif CJK SC", "Songti SC", "STSong", "SimSun", serif'
const SANS_FONT = '"Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif'

const MARGIN_X = 24
const MARGIN_TOP_FIRST = 21
const MARGIN_TOP = 26
const MARGIN_BOTTOM = 29
const COL_GAP = 13.6
const CONTENT_WIDTH = A4_WIDTH_PT - MARGIN_X * 2
const COL_WIDTH = (CONTENT_WIDTH - COL_GAP) / 2

const NO_LINE_START = /^[，。、；：！？》」』”）)】.,;:!?)}\]]$/u

type RichToken = {
  kind: 'text' | 'pill'
  text: string
  font: string
  color: string
  bg?: string
  border?: string
  width: number
  pillHeight?: number
  padX?: number
  marginRight?: number
}

type RichLine = {
  tokens: RichToken[]
  height: number
}

type MeasuredOption = {
  letterText: string
  hit: boolean
  lines: string[]
  height: number
}

type MeasuredQuestion = {
  kind: 'question'
  stemLines: RichLine[]
  options: MeasuredOption[]
  analysisLines: RichLine[]
  diffLines: RichLine[]
  height: number
}

type MeasuredHeading = {
  kind: 'heading'
  title: string
  countText: string
  height: number
}

type LayoutItem = MeasuredHeading | MeasuredQuestion

type PlacedItem = {
  item: LayoutItem
  col: 0 | 1
  y: number
}

type LayoutPage = {
  pageIndex: number
  colTop: number
  items: PlacedItem[]
}

function makeFont(weight: number | string, sizePt: number, family: string) {
  return `${weight} ${sizePt}px ${family}`
}

function wrapPlainText(ctx: CanvasRenderingContext2D, text: string, font: string, maxWidth: number): string[] {
  if (!text) return ['']
  ctx.font = font
  const lines: string[] = []
  let current = ''
  for (const ch of text) {
    if (ch === '\n') {
      lines.push(current)
      current = ''
      continue
    }
    const candidate = current + ch
    if (current && ctx.measureText(candidate).width > maxWidth && !NO_LINE_START.test(ch)) {
      lines.push(current)
      current = ch
    } else {
      current = candidate
    }
  }
  if (current || lines.length === 0) lines.push(current)
  return lines
}

function layoutRichTokens(
  ctx: CanvasRenderingContext2D,
  tokens: readonly RichToken[],
  maxWidth: number,
  lineHeight: number,
): RichLine[] {
  const lines: RichLine[] = []
  let lineTokens: RichToken[] = []
  let x = 0

  const flush = () => {
    if (lineTokens.length > 0) {
      lines.push({ tokens: lineTokens, height: lineHeight })
      lineTokens = []
      x = 0
    }
  }

  for (const token of tokens) {
    if (token.kind === 'pill') {
      const totalW = token.width + (token.marginRight ?? 0)
      if (lineTokens.length > 0 && x + token.width > maxWidth) flush()
      lineTokens.push(token)
      x += totalW
      continue
    }

    ctx.font = token.font
    let chunk = ''
    let chunkW = 0

    const pushChunk = () => {
      if (!chunk) return
      lineTokens.push({ ...token, text: chunk, width: chunkW })
      x += chunkW
      chunk = ''
      chunkW = 0
    }

    for (const ch of token.text) {
      if (ch === '\n') {
        pushChunk()
        flush()
        continue
      }
      const next = chunk + ch
      const nextW = ctx.measureText(next).width
      if ((lineTokens.length > 0 || chunk.length > 0) && x + nextW > maxWidth && !NO_LINE_START.test(ch)) {
        pushChunk()
        flush()
        chunk = ch
        chunkW = ctx.measureText(ch).width
      } else {
        chunk = next
        chunkW = nextW
      }
    }
    pushChunk()
    if (token.marginRight) {
      x += token.marginRight
      if (lineTokens.length > 0) {
        lineTokens[lineTokens.length - 1] = {
          ...lineTokens[lineTokens.length - 1],
          marginRight: (lineTokens[lineTokens.length - 1].marginRight ?? 0) + token.marginRight,
        }
      }
    }
  }
  flush()
  return lines
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

function drawRichLines(ctx: CanvasRenderingContext2D, lines: readonly RichLine[], startX: number, startY: number) {
  let y = startY
  ctx.textBaseline = 'top'
  for (const line of lines) {
    let x = startX
    for (const token of line.tokens) {
      if (token.kind === 'pill') {
        const pillH = token.pillHeight ?? 8.2
        const padX = token.padX ?? 2.4
        const pillY = y + Math.max(0, (line.height - pillH) / 2 - 0.4)
        drawRoundedRect(ctx, x, pillY, token.width, pillH, 1.5)
        if (token.bg) {
          ctx.fillStyle = token.bg
          ctx.fill()
        }
        if (token.border) {
          ctx.strokeStyle = token.border
          ctx.lineWidth = 0.45
          ctx.stroke()
        }
        ctx.font = token.font
        ctx.fillStyle = token.color
        ctx.fillText(token.text, x + padX, pillY + 1.1)
        x += token.width + (token.marginRight ?? 0)
      } else {
        ctx.font = token.font
        ctx.fillStyle = token.color
        ctx.fillText(token.text, x, y + 0.6)
        x += token.width + (token.marginRight ?? 0)
      }
    }
    y += line.height
  }
  return y
}

function measureQuestion(ctx: CanvasRenderingContext2D, question: Question, index: number): MeasuredQuestion {
  const numFont = makeFont(700, 7.6, SANS_FONT)
  const pillFont = makeFont(600, 5.9, SANS_FONT)
  const stemFont = makeFont(600, 7.6, SERIF_FONT)
  const isMultiple = question.type === 'multiple'
  const pillText = isMultiple ? '多选' : '单选'
  ctx.font = pillFont
  const pillPadX = 2.4
  const pillW = ctx.measureText(pillText).width + pillPadX * 2

  const stemTokens: RichToken[] = [
    { kind: 'text', text: `${index + 1}. `, font: numFont, color: '#111827', width: 0 },
    {
      kind: 'pill',
      text: pillText,
      font: pillFont,
      color: isMultiple ? '#9a3412' : '#1d4ed8',
      bg: isMultiple ? '#fff7ed' : '#eff6ff',
      border: isMultiple ? '#fdba74' : '#bfdbfe',
      width: pillW,
      pillHeight: 8.2,
      padX: pillPadX,
      marginRight: 3,
    },
    { kind: 'text', text: question.stem, font: stemFont, color: '#111827', width: 0 },
  ]
  const stemLines = layoutRichTokens(ctx, stemTokens, COL_WIDTH, 9.8)

  const answerIds = question.answerIds ?? []
  const answerSet = new Set(answerIds)
  const options: MeasuredOption[] = []
  let optionsHeight = 0

  for (let i = 0; i < question.options.length; i++) {
    const option = question.options[i]
    const hit = answerSet.has(option.id)
    const optFont = makeFont(hit ? 600 : 400, 7.2, SERIF_FONT)
    const textWidth = COL_WIDTH - (hit ? 25 : 19)
    const lines = wrapPlainText(ctx, option.text, optFont, textWidth)
    const padY = hit ? 1.5 : 0.9
    const lineH = 8.9
    const h = lines.length * lineH + padY * 2
    options.push({ letterText: `${letter(i)}.`, hit, lines, height: h })
    optionsHeight += h + (i > 0 ? 1.0 : 0)
  }

  const ansTagFont = makeFont(700, 6.85, SANS_FONT)
  const expTextFont = makeFont(400, 6.85, SERIF_FONT)
  const diffTermFont = makeFont(700, 6.85, SERIF_FONT)

  const answerText = answerIds.length > 0 ? answerLetters(question.options, answerIds) : '—'
  const explanationText = cleanExplanationText(question.explanation) || '暂无解析。'
  const distractors = pickValuableDistractors(question.options, answerIds, explanationText)

  const analysisLines = layoutRichTokens(
    ctx,
    [
      { kind: 'text', text: '【答案】', font: ansTagFont, color: '#047857', width: 0 },
      { kind: 'text', text: answerText, font: ansTagFont, color: '#047857', width: 0, marginRight: 4.5 },
      { kind: 'text', text: '【解析】', font: ansTagFont, color: '#8c1d18', width: 0 },
      { kind: 'text', text: explanationText, font: expTextFont, color: '#334155', width: 0 },
    ],
    COL_WIDTH,
    8.7,
  )

  let diffLines: RichLine[] = []
  if (distractors.length > 0) {
    const diffTokens: RichToken[] = [
      { kind: 'text', text: '【辨析】', font: ansTagFont, color: '#9a3412', width: 0 },
    ]
    distractors.forEach((item, idx) => {
      if (idx > 0) diffTokens.push({ kind: 'text', text: '；', font: expTextFont, color: '#334155', width: 0 })
      diffTokens.push({ kind: 'text', text: item.text, font: diffTermFont, color: '#1f2937', width: 0 })
      diffTokens.push({
        kind: 'text',
        text: `：${item.rationale.replace(/[。；;]+$/u, '')}`,
        font: expTextFont,
        color: '#334155',
        width: 0,
      })
    })
    diffTokens.push({ kind: 'text', text: '。', font: expTextFont, color: '#334155', width: 0 })
    diffLines = layoutRichTokens(ctx, diffTokens, COL_WIDTH, 8.7)
  }

  const height =
    2.4
    + stemLines.length * 9.8
    + 1.8
    + optionsHeight
    + 2.0
    + analysisLines.length * 8.7
    + (diffLines.length > 0 ? 1.2 + diffLines.length * 8.7 : 0)
    + 3.2

  return { kind: 'question', stemLines, options, analysisLines, diffLines, height }
}

function drawMasthead(
  ctx: CanvasRenderingContext2D,
  meta: StudyHandoutMeta,
  total: number,
  singleCount: number,
  multipleCount: number,
  filterLine: string,
  dateStr: string,
): number {
  let y = MARGIN_TOP_FIRST
  const titlePrefix = '重庆大学入党积极分子背题讲义 '
  const titleAccent = `· ${listTitleMap[meta.list]}`
  ctx.textBaseline = 'top'

  ctx.font = makeFont(700, 12, SANS_FONT)
  ctx.fillStyle = '#111827'
  ctx.fillText(titlePrefix, MARGIN_X, y)
  const prefixW = ctx.measureText(titlePrefix).width
  ctx.fillStyle = '#8c1d18'
  ctx.fillText(titleAccent, MARGIN_X + prefixW, y)

  const statsText = `共 ${total} 题（单选 ${singleCount} · 多选 ${multipleCount}）｜ ${dateStr}`
  ctx.font = makeFont(400, 7.1, SERIF_FONT)
  ctx.fillStyle = '#374151'
  const statsW = ctx.measureText(statsText).width
  ctx.fillText(statsText, A4_WIDTH_PT - MARGIN_X - statsW, y + 4.4)

  y += 16.5
  ctx.font = makeFont(400, 7.2, SERIF_FONT)
  ctx.fillStyle = '#4b5563'
  const filterLines = wrapPlainText(ctx, filterLine, makeFont(400, 7.2, SERIF_FONT), CONTENT_WIDTH)
  for (const line of filterLines) {
    ctx.fillText(line, MARGIN_X, y)
    y += 9.5
  }

  y += 2.5
  ctx.strokeStyle = '#8c1d18'
  ctx.lineWidth = 1.4
  ctx.beginPath()
  ctx.moveTo(MARGIN_X, y)
  ctx.lineTo(A4_WIDTH_PT - MARGIN_X, y)
  ctx.stroke()

  ctx.strokeStyle = '#9ca3af'
  ctx.lineWidth = 0.45
  ctx.beginPath()
  ctx.moveTo(MARGIN_X, y + 2.5)
  ctx.lineTo(A4_WIDTH_PT - MARGIN_X, y + 2.5)
  ctx.stroke()

  return y + 7.5
}

function drawHeading(ctx: CanvasRenderingContext2D, heading: MeasuredHeading, x: number, y: number) {
  const boxTop = y + 1.5
  const boxH = heading.height - 3.5
  ctx.fillStyle = '#f8f9fa'
  ctx.fillRect(x, boxTop, COL_WIDTH, boxH)
  ctx.fillStyle = '#8c1d18'
  ctx.fillRect(x, boxTop, 2.3, boxH)

  ctx.textBaseline = 'top'
  ctx.font = makeFont(700, 7.9, SANS_FONT)
  ctx.fillStyle = '#111827'
  ctx.fillText(heading.title, x + 6.5, boxTop + 2.4)

  ctx.font = makeFont(400, 6.6, SANS_FONT)
  ctx.fillStyle = '#6b7280'
  const countW = ctx.measureText(heading.countText).width
  ctx.fillText(heading.countText, x + COL_WIDTH - 4.5 - countW, boxTop + 3.2)
}

function drawQuestion(ctx: CanvasRenderingContext2D, q: MeasuredQuestion, x: number, y: number) {
  let cursorY = y + 2.4
  cursorY = drawRichLines(ctx, q.stemLines, x, cursorY) + 1.8

  ctx.textBaseline = 'top'
  for (let i = 0; i < q.options.length; i++) {
    const opt = q.options[i]
    if (i > 0) cursorY += 1.0
    const padY = opt.hit ? 1.5 : 0.9
    if (opt.hit) {
      drawRoundedRect(ctx, x, cursorY, COL_WIDTH, opt.height, 1.6)
      ctx.fillStyle = '#e3f7ec'
      ctx.fill()
      ctx.fillStyle = '#059669'
      ctx.fillRect(x, cursorY, 2.0, opt.height)
    }

    ctx.font = makeFont(700, 6.9, SANS_FONT)
    ctx.fillStyle = opt.hit ? '#047857' : '#374151'
    ctx.fillText(opt.letterText, x + 5.2, cursorY + padY + 0.5)

    ctx.font = makeFont(opt.hit ? 600 : 400, 7.2, SERIF_FONT)
    ctx.fillStyle = opt.hit ? '#065f46' : '#27272a'
    for (let l = 0; l < opt.lines.length; l++) {
      ctx.fillText(opt.lines[l], x + 16.5, cursorY + padY + 0.3 + l * 8.9)
    }

    if (opt.hit) {
      ctx.font = makeFont(700, 6.6, SANS_FONT)
      ctx.fillStyle = '#059669'
      ctx.fillText('✓', x + COL_WIDTH - 8.5, cursorY + padY + 0.6)
    }

    cursorY += opt.height
  }

  cursorY += 2.0
  cursorY = drawRichLines(ctx, q.analysisLines, x, cursorY)
  if (q.diffLines.length > 0) {
    cursorY += 1.2
    cursorY = drawRichLines(ctx, q.diffLines, x, cursorY)
  }

  const ruleY = y + q.height - 0.5
  ctx.strokeStyle = '#cbd5e1'
  ctx.lineWidth = 0.45
  ctx.beginPath()
  ctx.moveTo(x, ruleY)
  ctx.lineTo(x + COL_WIDTH, ruleY)
  ctx.stroke()
}

const asciiEncoder = new TextEncoder()

/**
 * Packages an ordered list of raw JPEG page images into a standards-compliant
 * A4 PDF 1.4 binary Uint8Array with exact byte offsets and zero external dependencies.
 */
export function buildPdfFromJpegs(
  pages: readonly { bytes: Uint8Array; widthPx: number; heightPx: number }[],
): Uint8Array {
  const chunks: Uint8Array[] = []
  let offset = 0
  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes)
    offset += bytes.byteLength
  }
  const pushStr = (text: string) => pushBytes(asciiEncoder.encode(text))

  // PDF 1.4 header with binary comment marker
  pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))

  const pageCount = pages.length
  // Object IDs: 1 = Catalog, 2 = Pages, then per page i:
  // imageObj = 3 + i * 3, contentObj = 4 + i * 3, pageObj = 5 + i * 3
  const totalObjects = 2 + pageCount * 3
  const offsets: number[] = new Array(totalObjects + 1).fill(0)

  offsets[1] = offset
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')

  const kidsRefs = pages.map((_, i) => `${5 + i * 3} 0 R`).join(' ')
  offsets[2] = offset
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [${kidsRefs}] /Count ${pageCount} >>\nendobj\n`)

  for (let i = 0; i < pageCount; i++) {
    const page = pages[i]
    const imgId = 3 + i * 3
    const contentId = 4 + i * 3
    const pageId = 5 + i * 3

    offsets[imgId] = offset
    pushStr(
      `${imgId} 0 obj\n`
      + `<< /Type /XObject /Subtype /Image /Width ${page.widthPx} /Height ${page.heightPx} `
      + `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.bytes.byteLength} >>\nstream\n`,
    )
    pushBytes(page.bytes)
    pushStr('\nendstream\nendobj\n')

    const contentStream = `q ${A4_WIDTH_PT.toFixed(2)} 0 0 ${A4_HEIGHT_PT.toFixed(2)} 0 0 cm /Im0 Do Q\n`
    const contentBytes = asciiEncoder.encode(contentStream)
    offsets[contentId] = offset
    pushStr(`${contentId} 0 obj\n<< /Length ${contentBytes.byteLength} >>\nstream\n`)
    pushBytes(contentBytes)
    pushStr('endstream\nendobj\n')

    offsets[pageId] = offset
    pushStr(
      `${pageId} 0 obj\n`
      + `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4_WIDTH_PT.toFixed(2)} ${A4_HEIGHT_PT.toFixed(2)}] `
      + `/Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    )
  }

  const xrefOffset = offset
  pushStr(`xref\n0 ${totalObjects + 1}\n`)
  pushStr('0000000000 65535 f \n')
  for (let id = 1; id <= totalObjects; id++) {
    pushStr(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`)
  }
  pushStr(`trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`)

  const result = new Uint8Array(offset)
  let pos = 0
  for (const chunk of chunks) {
    result.set(chunk, pos)
    pos += chunk.byteLength
  }
  return result
}

function canvasToJpegBytes(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    if (canvas.toBlob) {
      canvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error('PDF 页面编码失败'))
          return
        }
        void blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject)
      }, 'image/jpeg', quality)
      return
    }
    try {
      const dataUrl = canvas.toDataURL('image/jpeg', quality)
      const base64 = dataUrl.split(',')[1] ?? ''
      const binary = atob(base64)
      const out = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
      resolve(out)
    } catch (error) {
      reject(error)
    }
  })
}

export async function generateStudyHandoutPdfBlob(
  questions: readonly Question[],
  meta: StudyHandoutMeta,
  onProgress?: (currentPage: number, totalPages: number) => void,
  options?: { compact?: boolean },
): Promise<{ blob: Blob; filename: string; pageCount: number }> {
  const ordered = groupQuestionsByTopicOrder(questions, meta.topics)
  const exportedAt = meta.exportedAt ?? new Date()
  const dateStr = formatExportDate(exportedAt)
  const filename = `${buildStudyHandoutFilename(meta)}.pdf`
  const { line: filterLine, runningRight } = buildFilterSummary(meta)
  const topicMap = new Map(meta.topics.map((item) => [item.id, item.name]))
  const singleCount = ordered.filter((item) => item.type === 'single').length
  const multipleCount = ordered.length - singleCount

  const canvas = document.createElement('canvas')
  canvas.width = Math.round(A4_WIDTH_PT * RENDER_SCALE)
  canvas.height = Math.round(A4_HEIGHT_PT * RENDER_SCALE)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('浏览器不支持 Canvas 渲染，无法生成 PDF。')

  // Measure masthead height on page 1
  const filterLines = wrapPlainText(ctx, filterLine, makeFont(400, 7.2, SERIF_FONT), CONTENT_WIDTH)
  const firstPageColTop = MARGIN_TOP_FIRST + 16.5 + filterLines.length * 9.5 + 10

  // Pass 1: build ordered layout items (topic headings + measured questions)
  const showTopicHeaders = !meta.topicId && ordered.length > 0
  const topicTotals = new Map<string, number>()
  if (showTopicHeaders) {
    for (const q of ordered) topicTotals.set(q.topicId, (topicTotals.get(q.topicId) ?? 0) + 1)
  }

  const items: LayoutItem[] = []
  let lastTopicId = ''
  let sectionIdx = 0
  for (let i = 0; i < ordered.length; i++) {
    const q = ordered[i]
    if (showTopicHeaders && q.topicId !== lastTopicId) {
      lastTopicId = q.topicId
      const name = topicMap.get(q.topicId) ?? q.topicId
      items.push({
        kind: 'heading',
        title: `${sectionNumber(sectionIdx)}、${name}`,
        countText: `${topicTotals.get(q.topicId) ?? 0} 题`,
        height: 17.5,
      })
      sectionIdx += 1
    }
    items.push(measureQuestion(ctx, q, i))
  }

  // Paginate across A4 2-column pages (never split a question; never orphan a topic heading)
  const pageBottom = A4_HEIGHT_PT - MARGIN_BOTTOM
  const layoutPages: LayoutPage[] = []
  let currentPage: LayoutPage = { pageIndex: 0, colTop: firstPageColTop, items: [] }
  let col: 0 | 1 = 0
  let y = firstPageColTop

  const advanceColumn = () => {
    if (col === 0) {
      col = 1
      y = currentPage.colTop
    } else {
      layoutPages.push(currentPage)
      currentPage = { pageIndex: layoutPages.length, colTop: MARGIN_TOP, items: [] }
      col = 0
      y = MARGIN_TOP
    }
  }

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx]
    const nextItem = item.kind === 'heading' ? items[idx + 1] : undefined
    const needed = item.kind === 'heading' && nextItem ? item.height + nextItem.height : item.height
    if (y > currentPage.colTop && y + needed > pageBottom) {
      advanceColumn()
    }
    currentPage.items.push({ item, col, y })
    y += item.height
  }
  if (currentPage.items.length > 0 || layoutPages.length === 0) {
    layoutPages.push(currentPage)
  }

  // Pass 2: pick crisp DPI/quality (stay compact on mobile so server-assisted delivery fits comfortably)
  const totalPages = layoutPages.length
  const compact = options?.compact ?? false
  const renderScale = compact
    ? (totalPages <= 14 ? RENDER_SCALE : totalPages <= 28 ? 2.0 : 1.65)
    : (totalPages <= 24 ? 2.6 : 2.15)
  const jpegQuality = compact
    ? (totalPages <= 14 ? JPEG_QUALITY : totalPages <= 28 ? 0.78 : 0.70)
    : (totalPages <= 24 ? 0.86 : 0.80)
  canvas.width = Math.round(A4_WIDTH_PT * renderScale)
  canvas.height = Math.round(A4_HEIGHT_PT * renderScale)

  const encodedPages: { bytes: Uint8Array; widthPx: number; heightPx: number }[] = []

  for (let p = 0; p < totalPages; p++) {
    onProgress?.(p + 1, totalPages)
    const page = layoutPages[p]

    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.scale(renderScale, renderScale)

    if (p === 0) {
      drawMasthead(ctx, meta, ordered.length, singleCount, multipleCount, filterLine, dateStr)
    } else {
      ctx.textBaseline = 'top'
      ctx.font = makeFont(400, 6.8, SERIF_FONT)
      ctx.fillStyle = '#6b7280'
      ctx.fillText('重庆大学入党积极分子背题讲义', MARGIN_X, 11)
      const rightW = ctx.measureText(runningRight).width
      ctx.fillText(runningRight, A4_WIDTH_PT - MARGIN_X - rightW, 11)
    }

    // Center column divider rule (only draw if right column has items)
    const hasRightCol = page.items.some((placed) => placed.col === 1)
    if (hasRightCol) {
      const ruleX = MARGIN_X + COL_WIDTH + COL_GAP / 2
      ctx.strokeStyle = '#e2e8f0'
      ctx.lineWidth = 0.6
      ctx.beginPath()
      ctx.moveTo(ruleX, page.colTop)
      ctx.lineTo(ruleX, pageBottom)
      ctx.stroke()
    }

    for (const placed of page.items) {
      const colX = placed.col === 0 ? MARGIN_X : MARGIN_X + COL_WIDTH + COL_GAP
      if (placed.item.kind === 'heading') {
        drawHeading(ctx, placed.item, colX, placed.y)
      } else {
        drawQuestion(ctx, placed.item, colX, placed.y)
      }
    }

    // Footer page number
    const footerText = `第 ${p + 1} 页 / 共 ${totalPages} 页`
    ctx.textBaseline = 'top'
    ctx.font = makeFont(400, 7.2, SERIF_FONT)
    ctx.fillStyle = '#4b5563'
    const footerW = ctx.measureText(footerText).width
    ctx.fillText(footerText, (A4_WIDTH_PT - footerW) / 2, A4_HEIGHT_PT - 18)

    const bytes = await canvasToJpegBytes(canvas, jpegQuality)
    encodedPages.push({ bytes, widthPx: canvas.width, heightPx: canvas.height })

    // Yield back to UI thread between pages so mobile browsers paint progress smoothly
    if (p + 1 < totalPages) {
      await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
    }
  }

  const pdfBytes = buildPdfFromJpegs(encodedPages)
  const buffer = new ArrayBuffer(pdfBytes.byteLength)
  new Uint8Array(buffer).set(pdfBytes)
  return {
    blob: new Blob([buffer], { type: 'application/pdf' }),
    filename,
    pageCount: totalPages,
  }
}
