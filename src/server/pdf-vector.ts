import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import PDFDocument from 'pdfkit'
import { answerLetters, letter, type Question } from '../features/study/api.ts'
import { cleanExplanationText, pickValuableDistractors } from '../features/study/explanation-distractors.ts'
import {
  buildFilterSummary,
  buildStudyHandoutFilename,
  formatExportDate,
  groupQuestionsByTopicOrder,
  listTitleMap,
  sectionNumber,
  type StudyHandoutMeta,
} from '../features/study/pdf-handout.ts'

const A4_WIDTH_PT = 595.28
const A4_HEIGHT_PT = 841.89

const MARGIN_X = 24
const MARGIN_TOP_FIRST = 21
const MARGIN_TOP = 26
const MARGIN_BOTTOM = 29
const COL_GAP = 13.6
const CONTENT_WIDTH = A4_WIDTH_PT - MARGIN_X * 2
const COL_WIDTH = (CONTENT_WIDTH - COL_GAP) / 2

const NO_LINE_START = /^[，。、；：！？》」』”）)】.,;:!?)}\]]$/u

type FontKey = 'serif' | 'serif-bold' | 'sans-bold'

type FontBuffers = Record<FontKey, Buffer>

let cachedFonts: FontBuffers | null = null

function loadFontBuffers(): FontBuffers {
  if (cachedFonts) return cachedFonts
  const dir = join(process.cwd(), 'assets', 'pdf-fonts')
  cachedFonts = {
    serif: readFileSync(join(dir, 'NotoSerifSC-Regular.ttf')),
    'serif-bold': readFileSync(join(dir, 'NotoSerifSC-SemiBold.ttf')),
    'sans-bold': readFileSync(join(dir, 'NotoSansSC-Bold.ttf')),
  }
  return cachedFonts
}

type RichToken = {
  kind: 'text' | 'pill'
  text: string
  font: FontKey
  size: number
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

class TextMeasurer {
  private readonly doc: PDFKit.PDFDocument
  private readonly charCache = new Map<string, Map<string, number>>()
  private activeKey = ''

  constructor(doc: PDFKit.PDFDocument) {
    this.doc = doc
  }

  private use(font: FontKey, size: number): Map<string, number> {
    const key = `${font}:${size}`
    if (this.activeKey !== key) {
      this.doc.font(font).fontSize(size)
      this.activeKey = key
    }
    let table = this.charCache.get(key)
    if (!table) {
      table = new Map<string, number>()
      this.charCache.set(key, table)
    }
    return table
  }

  charWidth(font: FontKey, size: number, ch: string): number {
    const table = this.use(font, size)
    let w = table.get(ch)
    if (w === undefined) {
      w = this.doc.widthOfString(ch)
      table.set(ch, w)
    }
    return w
  }

  measureText(font: FontKey, size: number, text: string): number {
    if (!text) return 0
    const table = this.use(font, size)
    let total = 0
    for (const ch of text) {
      let w = table.get(ch)
      if (w === undefined) {
        w = this.doc.widthOfString(ch)
        table.set(ch, w)
      }
      total += w
    }
    return total
  }
}

function wrapPlainText(measurer: TextMeasurer, text: string, font: FontKey, size: number, maxWidth: number): string[] {
  if (!text) return ['']
  const lines: string[] = []
  let current = ''
  let currentW = 0
  for (const ch of text) {
    if (ch === '\n') {
      lines.push(current)
      current = ''
      currentW = 0
      continue
    }
    const chW = measurer.charWidth(font, size, ch)
    if (current && currentW + chW > maxWidth && !NO_LINE_START.test(ch)) {
      lines.push(current)
      current = ch
      currentW = chW
    } else {
      current += ch
      currentW += chW
    }
  }
  if (current || lines.length === 0) lines.push(current)
  return lines
}

function layoutRichTokens(
  measurer: TextMeasurer,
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
      const chW = measurer.charWidth(token.font, token.size, ch)
      if ((lineTokens.length > 0 || chunk.length > 0) && x + chunkW + chW > maxWidth && !NO_LINE_START.test(ch)) {
        pushChunk()
        flush()
        chunk = ch
        chunkW = chW
      } else {
        chunk += ch
        chunkW += chW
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

function measureQuestion(measurer: TextMeasurer, question: Question, index: number): MeasuredQuestion {
  const isMultiple = question.type === 'multiple'
  const pillText = isMultiple ? '多选' : '单选'
  const pillPadX = 2.4
  const pillW = measurer.measureText('sans-bold', 5.9, pillText) + pillPadX * 2

  const stemTokens: RichToken[] = [
    { kind: 'text', text: `${index + 1}. `, font: 'sans-bold', size: 7.6, color: '#111827', width: 0 },
    {
      kind: 'pill',
      text: pillText,
      font: 'sans-bold',
      size: 5.9,
      color: isMultiple ? '#9a3412' : '#1d4ed8',
      bg: isMultiple ? '#fff7ed' : '#eff6ff',
      border: isMultiple ? '#fdba74' : '#bfdbfe',
      width: pillW,
      pillHeight: 8.6,
      padX: pillPadX,
      marginRight: 3,
    },
    { kind: 'text', text: question.stem, font: 'serif-bold', size: 7.6, color: '#111827', width: 0 },
  ]
  const stemLines = layoutRichTokens(measurer, stemTokens, COL_WIDTH, 10.2)

  const answerIds = question.answerIds ?? []
  const answerSet = new Set(answerIds)
  const options: MeasuredOption[] = []
  let optionsHeight = 0

  for (let i = 0; i < question.options.length; i++) {
    const option = question.options[i]
    const hit = answerSet.has(option.id)
    const font: FontKey = hit ? 'serif-bold' : 'serif'
    const textWidth = COL_WIDTH - (hit ? 26 : 19)
    const lines = wrapPlainText(measurer, option.text, font, 7.2, textWidth)
    const padY = hit ? 1.8 : 1.0
    const lineH = 9.3
    const h = lines.length * lineH + padY * 2
    options.push({ letterText: `${letter(i)}.`, hit, lines, height: h })
    optionsHeight += h + (i > 0 ? 1.0 : 0)
  }

  const answerText = answerIds.length > 0 ? answerLetters(question.options, answerIds) : '—'
  const explanationText = cleanExplanationText(question.explanation) || '暂无解析。'
  const distractors = pickValuableDistractors(question.options, answerIds, explanationText)

  const analysisLines = layoutRichTokens(
    measurer,
    [
      { kind: 'text', text: '【答案】', font: 'sans-bold', size: 6.85, color: '#047857', width: 0 },
      { kind: 'text', text: answerText, font: 'sans-bold', size: 6.85, color: '#047857', width: 0, marginRight: 2.0 },
      { kind: 'text', text: '【解析】', font: 'sans-bold', size: 6.85, color: '#8c1d18', width: 0 },
      { kind: 'text', text: explanationText, font: 'serif', size: 6.85, color: '#334155', width: 0 },
    ],
    COL_WIDTH,
    9.1,
  )

  let diffLines: RichLine[] = []
  if (distractors.length > 0) {
    const diffTokens: RichToken[] = [
      { kind: 'text', text: '【辨析】', font: 'sans-bold', size: 6.85, color: '#9a3412', width: 0 },
    ]
    distractors.forEach((item, idx) => {
      if (idx > 0) diffTokens.push({ kind: 'text', text: '；', font: 'serif', size: 6.85, color: '#334155', width: 0 })
      diffTokens.push({ kind: 'text', text: item.text, font: 'serif-bold', size: 6.85, color: '#1f2937', width: 0 })
      diffTokens.push({
        kind: 'text',
        text: `：${item.rationale.replace(/[。；;]+$/u, '')}`,
        font: 'serif',
        size: 6.85,
        color: '#334155',
        width: 0,
      })
    })
    diffTokens.push({ kind: 'text', text: '。', font: 'serif', size: 6.85, color: '#334155', width: 0 })
    diffLines = layoutRichTokens(measurer, diffTokens, COL_WIDTH, 9.1)
  }

  const height =
    2.4
    + stemLines.length * 10.2
    + 1.8
    + optionsHeight
    + 2.0
    + analysisLines.length * 9.1
    + (diffLines.length > 0 ? 1.2 + diffLines.length * 9.1 : 0)
    + 3.2

  return { kind: 'question', stemLines, options, analysisLines, diffLines, height }
}

function drawRichLines(doc: PDFKit.PDFDocument, lines: readonly RichLine[], startX: number, startY: number): number {
  let y = startY
  for (const line of lines) {
    let x = startX
    for (const token of line.tokens) {
      if (token.kind === 'pill') {
        const pillH = token.pillHeight ?? 8.6
        const padX = token.padX ?? 2.4
        const pillY = y + Math.max(0, (line.height - pillH) / 2 + 0.4)
        doc.save()
        if (token.bg && token.border) {
          doc.roundedRect(x, pillY, token.width, pillH, 1.5).lineWidth(0.45).fillAndStroke(token.bg, token.border)
        } else if (token.bg) {
          doc.roundedRect(x, pillY, token.width, pillH, 1.5).fill(token.bg)
        }
        doc.restore()
        doc.font(token.font).fontSize(token.size).fillColor(token.color)
          .text(token.text, x + padX, pillY + 0.8, { lineBreak: false })
        x += token.width + (token.marginRight ?? 0)
      } else {
        doc.font(token.font).fontSize(token.size).fillColor(token.color)
          .text(token.text, x, y, { lineBreak: false })
        x += token.width + (token.marginRight ?? 0)
      }
    }
    y += line.height
  }
  return y
}

function drawMasthead(
  doc: PDFKit.PDFDocument,
  measurer: TextMeasurer,
  meta: StudyHandoutMeta,
  total: number,
  singleCount: number,
  multipleCount: number,
  filterLines: readonly string[],
  dateStr: string,
): number {
  let y = MARGIN_TOP_FIRST
  const titlePrefix = '重庆大学入党积极分子背题讲义 '
  const titleAccent = `· ${listTitleMap[meta.list]}`

  doc.font('sans-bold').fontSize(12).fillColor('#111827').text(titlePrefix, MARGIN_X, y, { lineBreak: false })
  const prefixW = measurer.measureText('sans-bold', 12, titlePrefix)
  doc.font('sans-bold').fontSize(12).fillColor('#8c1d18').text(titleAccent, MARGIN_X + prefixW, y, { lineBreak: false })

  const statsText = `共 ${total} 题（单选 ${singleCount} · 多选 ${multipleCount}）｜ ${dateStr}`
  const statsW = measurer.measureText('serif', 7.1, statsText)
  doc.font('serif').fontSize(7.1).fillColor('#374151').text(statsText, A4_WIDTH_PT - MARGIN_X - statsW, y + 4.4, { lineBreak: false })

  y += 17.5
  doc.font('serif').fontSize(7.2).fillColor('#4b5563')
  for (const line of filterLines) {
    doc.text(line, MARGIN_X, y, { lineBreak: false })
    y += 9.8
  }

  y += 2.5
  doc.save()
  doc.strokeColor('#8c1d18').lineWidth(1.4).moveTo(MARGIN_X, y).lineTo(A4_WIDTH_PT - MARGIN_X, y).stroke()
  doc.strokeColor('#9ca3af').lineWidth(0.45).moveTo(MARGIN_X, y + 2.5).lineTo(A4_WIDTH_PT - MARGIN_X, y + 2.5).stroke()
  doc.restore()

  return y + 7.5
}

function drawHeading(doc: PDFKit.PDFDocument, measurer: TextMeasurer, heading: MeasuredHeading, x: number, y: number) {
  const boxTop = y + 1.5
  const boxH = heading.height - 3.5

  doc.save()
  doc.rect(x, boxTop, COL_WIDTH, boxH).fill('#f8f9fa')
  doc.rect(x, boxTop, 2.3, boxH).fill('#8c1d18')
  doc.restore()

  doc.font('sans-bold').fontSize(7.9).fillColor('#111827').text(heading.title, x + 6.5, boxTop + 1.8, { lineBreak: false })

  const countW = measurer.measureText('sans-bold', 6.6, heading.countText)
  doc.font('sans-bold').fontSize(6.6).fillColor('#6b7280')
    .text(heading.countText, x + COL_WIDTH - 4.5 - countW, boxTop + 2.8, { lineBreak: false })
}

function drawQuestion(doc: PDFKit.PDFDocument, q: MeasuredQuestion, x: number, y: number) {
  let cursorY = y + 2.4
  cursorY = drawRichLines(doc, q.stemLines, x, cursorY) + 1.8

  for (let i = 0; i < q.options.length; i++) {
    const opt = q.options[i]
    if (i > 0) cursorY += 1.0
    const padY = opt.hit ? 1.8 : 1.0
    if (opt.hit) {
      doc.save()
      doc.roundedRect(x, cursorY, COL_WIDTH, opt.height, 1.6).fill('#e3f7ec')
      doc.rect(x, cursorY, 2.0, opt.height).fill('#059669')
      doc.restore()
    }

    doc.font('sans-bold').fontSize(6.9).fillColor(opt.hit ? '#047857' : '#374151')
      .text(opt.letterText, x + 5.2, cursorY + padY + 0.3, { lineBreak: false })

    doc.font(opt.hit ? 'serif-bold' : 'serif').fontSize(7.2).fillColor(opt.hit ? '#065f46' : '#27272a')
    for (let l = 0; l < opt.lines.length; l++) {
      doc.text(opt.lines[l], x + 16.5, cursorY + padY + l * 9.3, { lineBreak: false })
    }

    if (opt.hit) {
      doc.font('sans-bold').fontSize(6.8).fillColor('#059669')
        .text('✓', x + COL_WIDTH - 9.0, cursorY + padY + 0.2, { lineBreak: false })
    }

    cursorY += opt.height
  }

  cursorY += 2.0
  cursorY = drawRichLines(doc, q.analysisLines, x, cursorY)
  if (q.diffLines.length > 0) {
    cursorY += 1.2
    drawRichLines(doc, q.diffLines, x, cursorY)
  }

  const ruleY = y + q.height - 0.5
  doc.save()
  doc.strokeColor('#cbd5e1').lineWidth(0.45).moveTo(x, ruleY).lineTo(x + COL_WIDTH, ruleY).stroke()
  doc.restore()
}

export async function generateStudyHandoutVectorPdf(
  questions: readonly Question[],
  meta: StudyHandoutMeta,
): Promise<{ bytes: Uint8Array; filename: string; pageCount: number; questionCount: number }> {
  const ordered = groupQuestionsByTopicOrder(questions, meta.topics)
  const exportedAt = meta.exportedAt ?? new Date()
  const dateStr = formatExportDate(exportedAt)
  const filename = `${buildStudyHandoutFilename(meta)}.pdf`
  const { line: filterLine, runningRight } = buildFilterSummary(meta)
  const topicMap = new Map(meta.topics.map((item) => [item.id, item.name]))
  const singleCount = ordered.filter((item) => item.type === 'single').length
  const multipleCount = ordered.length - singleCount

  const fonts = loadFontBuffers()
  const doc = new PDFDocument({
    pdfVersion: '1.4',
    size: [A4_WIDTH_PT, A4_HEIGHT_PT],
    margin: 0,
    autoFirstPage: false,
    compress: true,
    font: fonts.serif as unknown as string,
    info: {
      Title: `重庆大学入党积极分子背题讲义 · ${listTitleMap[meta.list]}`,
      Author: '重庆大学入党积极分子结业考试复习题库',
      Subject: filterLine,
    },
  })

  doc.registerFont('serif', fonts.serif)
  doc.registerFont('serif-bold', fonts['serif-bold'])
  doc.registerFont('sans-bold', fonts['sans-bold'])

  const chunks: Buffer[] = []
  const done = new Promise<Uint8Array>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk))
    doc.on('end', () => {
      const joined = Buffer.concat(chunks)
      resolve(new Uint8Array(joined.buffer, joined.byteOffset, joined.byteLength))
    })
    doc.on('error', reject)
  })

  const measurer = new TextMeasurer(doc)

  const filterLines = wrapPlainText(measurer, filterLine, 'serif', 7.2, CONTENT_WIDTH)
  const firstPageColTop = MARGIN_TOP_FIRST + 17.5 + filterLines.length * 9.8 + 10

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
        height: 18.0,
      })
      sectionIdx += 1
    }
    items.push(measureQuestion(measurer, q, i))
  }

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

  const totalPages = layoutPages.length
  for (let p = 0; p < totalPages; p++) {
    const page = layoutPages[p]
    doc.addPage({ size: [A4_WIDTH_PT, A4_HEIGHT_PT], margin: 0 })

    if (p === 0) {
      drawMasthead(doc, measurer, meta, ordered.length, singleCount, multipleCount, filterLines, dateStr)
    } else {
      doc.font('serif').fontSize(6.8).fillColor('#6b7280')
        .text('重庆大学入党积极分子背题讲义', MARGIN_X, 11, { lineBreak: false })
      const rightW = measurer.measureText('serif', 6.8, runningRight)
      doc.text(runningRight, A4_WIDTH_PT - MARGIN_X - rightW, 11, { lineBreak: false })
    }

    const hasRightCol = page.items.some((placed) => placed.col === 1)
    if (hasRightCol) {
      const ruleX = MARGIN_X + COL_WIDTH + COL_GAP / 2
      doc.save()
      doc.strokeColor('#e2e8f0').lineWidth(0.6).moveTo(ruleX, page.colTop).lineTo(ruleX, pageBottom).stroke()
      doc.restore()
    }

    for (const placed of page.items) {
      const colX = placed.col === 0 ? MARGIN_X : MARGIN_X + COL_WIDTH + COL_GAP
      if (placed.item.kind === 'heading') {
        drawHeading(doc, measurer, placed.item, colX, placed.y)
      } else {
        drawQuestion(doc, placed.item, colX, placed.y)
      }
    }

    const footerText = `第 ${p + 1} 页 / 共 ${totalPages} 页`
    const footerW = measurer.measureText('serif', 7.2, footerText)
    doc.font('serif').fontSize(7.2).fillColor('#4b5563')
      .text(footerText, (A4_WIDTH_PT - footerW) / 2, A4_HEIGHT_PT - 18, { lineBreak: false })
  }

  doc.end()
  const bytes = await done
  return { bytes, filename, pageCount: totalPages, questionCount: ordered.length }
}
