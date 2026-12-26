import { answerLetters, letter, type Question, type QuestionType, type Status, type Topic } from './api.ts'
import { cleanExplanationText, pickValuableDistractors } from './explanation-distractors.ts'
import type { LibraryList } from './library-view.ts'

export type StudyHandoutMeta = {
  list: LibraryList
  topicId: string
  type: QuestionType | ''
  status: Status | ''
  search: string
  topics: readonly Topic[]
  exportedAt?: Date
}

const listTitleMap: Record<LibraryList, string> = {
  all: '总题库',
  wrong: '错题集',
  favorite: '收藏夹',
}

const typeLabelMap: Record<QuestionType, string> = {
  single: '单选',
  multiple: '多选',
}

const statusLabelMap: Record<Status, string> = {
  undone: '未做',
  done: '已做',
  wrong: '错题',
  favorite: '收藏',
}

const cnSectionNums = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十']

function sectionNumber(index: number) {
  return cnSectionNums[index] ?? String(index + 1)
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function escapeCssString(text: string): string {
  return text.replace(/[\\"\r\n]/g, ' ').trim()
}

function formatExportTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function sanitizeFilenameSegment(text: string): string {
  return text.replace(/[\\/:*?"<>|\s]+/g, '').slice(0, 24)
}

export function buildStudyHandoutFilename(meta: StudyHandoutMeta): string {
  const parts = ['重庆大学入党积极分子', listTitleMap[meta.list]]
  const topicName = meta.topicId ? meta.topics.find((item) => item.id === meta.topicId)?.name : ''
  if (topicName) parts.push(sanitizeFilenameSegment(topicName))
  if (meta.type) parts.push(typeLabelMap[meta.type])
  if (meta.list === 'all' && meta.status) parts.push(statusLabelMap[meta.status])
  if (meta.search.trim()) parts.push(sanitizeFilenameSegment(meta.search.trim()))
  return parts.filter(Boolean).join('-')
}

function buildFilterSummary(meta: StudyHandoutMeta): { line: string; runningRight: string } {
  const topicName = meta.topicId ? meta.topics.find((item) => item.id === meta.topicId)?.name : ''
  const scopeParts: string[] = []
  scopeParts.push(topicName ? `专题：${topicName}` : '范围：全部专题（考频优先）')
  if (meta.type) scopeParts.push(`题型：${typeLabelMap[meta.type]}`)
  if (meta.list === 'all' && meta.status) scopeParts.push(`状态：${statusLabelMap[meta.status]}`)
  if (meta.search.trim()) scopeParts.push(`关键词：“${meta.search.trim()}”`)

  const runningParts = [listTitleMap[meta.list]]
  if (topicName) runningParts.push(topicName)
  if (meta.type) runningParts.push(typeLabelMap[meta.type])
  if (meta.list === 'all' && meta.status) runningParts.push(statusLabelMap[meta.status])

  return {
    line: scopeParts.join('　｜　'),
    runningRight: runningParts.join(' · '),
  }
}

export function buildStudyHandoutCss(runningRight: string): string {
  const safeRight = escapeCssString(runningRight)
  return `
@media screen {
  #cqu-print-sheet {
    display: none !important;
  }
}

@media print {
  @page {
    size: A4 portrait;
    margin: 8.8mm 8.5mm 10.5mm 8.5mm;
    @top-left {
      content: "重庆大学入党积极分子背题讲义";
      font-family: "Source Han Serif SC", "Noto Serif CJK SC", "Songti SC", "STSong", "SimSun", serif;
      font-size: 6.8pt;
      color: #6b7280;
    }
    @top-right {
      content: "${safeRight}";
      font-family: "Source Han Serif SC", "Noto Serif CJK SC", "Songti SC", "STSong", "SimSun", serif;
      font-size: 6.8pt;
      color: #6b7280;
    }
    @bottom-center {
      content: "第 " counter(page) " 页 / 共 " counter(pages) " 页";
      font-family: "Source Han Serif SC", "Noto Serif CJK SC", "Songti SC", "STSong", "SimSun", serif;
      font-size: 7.2pt;
      color: #4b5563;
    }
  }

  @page :first {
    margin-top: 7.5mm;
    @top-left { content: none; }
    @top-right { content: none; }
  }

  html.cqu-printing,
  html.cqu-printing body {
    margin: 0 !important;
    padding: 0 !important;
    background: #ffffff !important;
    color: #111827 !important;
    color-scheme: light !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }

  html.cqu-printing body > :not(#cqu-print-sheet) {
    display: none !important;
  }

  #cqu-print-sheet {
    display: block !important;
    width: 100% !important;
    background: #ffffff !important;
    color: #111827 !important;
    font-family: "Source Han Serif SC", "Noto Serif CJK SC", "Songti SC", "STSong", "SimSun", serif;
    font-size: 7.5pt;
    line-height: 1.3;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }

  #cqu-print-sheet *,
  #cqu-print-sheet *::before,
  #cqu-print-sheet *::after {
    box-sizing: border-box;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }

  #cqu-print-sheet .handout-masthead {
    padding-bottom: 3.5pt;
    margin-bottom: 4.5pt;
    border-bottom: 1.4pt solid #8c1d18;
    position: relative;
  }

  #cqu-print-sheet .handout-masthead::after {
    content: "";
    display: block;
    position: absolute;
    left: 0;
    right: 0;
    bottom: -2.6pt;
    border-bottom: 0.45pt solid #9ca3af;
  }

  #cqu-print-sheet .masthead-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8pt;
  }

  #cqu-print-sheet .masthead-title {
    margin: 0;
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
    font-size: 12.5pt;
    font-weight: 700;
    letter-spacing: 0.03em;
    color: #111827;
    line-height: 1.22;
  }

  #cqu-print-sheet .masthead-accent {
    color: #8c1d18;
  }

  #cqu-print-sheet .masthead-stats {
    margin: 0;
    font-size: 7.2pt;
    color: #374151;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  #cqu-print-sheet .masthead-filters {
    margin: 2pt 0 0;
    font-size: 7.2pt;
    color: #4b5563;
    line-height: 1.25;
  }

  #cqu-print-sheet .handout-columns {
    column-count: 2;
    column-gap: 4.8mm;
    column-rule: 0.6pt solid #e2e8f0;
    margin-top: 3pt;
  }

  #cqu-print-sheet .topic-heading {
    margin: 3.5pt 0 2pt;
    padding: 1.6pt 4.5pt 1.6pt 5pt;
    border-left: 2.3pt solid #8c1d18;
    background: #f8f9fa;
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 4pt;
    break-inside: avoid;
    page-break-inside: avoid;
    break-after: avoid;
    page-break-after: avoid;
  }

  #cqu-print-sheet .topic-heading:first-child {
    margin-top: 0;
  }

  #cqu-print-sheet .topic-heading-name {
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
    font-size: 7.9pt;
    font-weight: 700;
    color: #111827;
    line-height: 1.22;
  }

  #cqu-print-sheet .topic-heading-count {
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
    font-size: 6.6pt;
    color: #6b7280;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  #cqu-print-sheet .q-item {
    padding: 2.2pt 0 2.8pt;
    border-bottom: 0.45pt solid #cbd5e1;
    background: transparent;
    break-inside: avoid;
    page-break-inside: avoid;
  }

  #cqu-print-sheet .q-stem {
    margin: 0 0 1.6pt;
    font-size: 7.6pt;
    font-weight: 600;
    color: #111827;
    line-height: 1.28;
    text-align: justify;
    overflow-wrap: anywhere;
  }

  #cqu-print-sheet .q-num {
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
    font-weight: 700;
    color: #111827;
    margin-right: 1.8pt;
    font-variant-numeric: tabular-nums;
  }

  #cqu-print-sheet .q-type {
    display: inline-block;
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
    font-size: 6pt;
    font-weight: 600;
    line-height: 1.12;
    padding: 0.3pt 2.4pt;
    border-radius: 1.5pt;
    margin-right: 2.8pt;
    vertical-align: 0.5pt;
  }

  #cqu-print-sheet .q-type-single {
    color: #1d4ed8;
    background: #eff6ff;
    border: 0.4pt solid #bfdbfe;
  }

  #cqu-print-sheet .q-type-multiple {
    color: #9a3412;
    background: #fff7ed;
    border: 0.4pt solid #fdba74;
  }

  #cqu-print-sheet .q-options {
    display: flex;
    flex-direction: column;
    gap: 0.85pt;
    margin: 0;
  }

  #cqu-print-sheet .q-opt {
    display: flex;
    align-items: baseline;
    gap: 2.6pt;
    padding: 0.65pt 3pt 0.65pt 5.2pt;
    border-radius: 1.6pt;
    font-size: 7.2pt;
    line-height: 1.22;
    color: #27272a;
    background: transparent;
  }

  #cqu-print-sheet .q-opt-correct {
    padding: 0.9pt 3pt 0.9pt 3.2pt;
    background: #e3f7ec;
    color: #065f46;
    border-left: 2pt solid #059669;
    font-weight: 600;
  }

  #cqu-print-sheet .q-opt-letter {
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
    font-weight: 700;
    font-size: 6.9pt;
    flex-shrink: 0;
    font-variant-numeric: tabular-nums;
    min-width: 9pt;
    color: #374151;
  }

  #cqu-print-sheet .q-opt-correct .q-opt-letter {
    color: #047857;
  }

  #cqu-print-sheet .q-opt-text {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  #cqu-print-sheet .q-opt-tick {
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
    font-size: 6.6pt;
    font-weight: 700;
    color: #059669;
    flex-shrink: 0;
    margin-left: 2pt;
  }

  #cqu-print-sheet .q-meta {
    margin-top: 1.7pt;
    font-size: 6.85pt;
    line-height: 1.25;
    color: #334155;
    text-align: justify;
    overflow-wrap: anywhere;
  }

  #cqu-print-sheet .q-meta-line {
    margin: 0;
  }

  #cqu-print-sheet .q-meta-line + .q-meta-line {
    margin-top: 1pt;
  }

  #cqu-print-sheet .tag-ans {
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
    font-weight: 700;
    color: #047857;
  }

  #cqu-print-sheet .ans-val {
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
    font-weight: 700;
    color: #047857;
    margin-right: 4.5pt;
    font-variant-numeric: tabular-nums;
  }

  #cqu-print-sheet .tag-exp {
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
    font-weight: 700;
    color: #8c1d18;
  }

  #cqu-print-sheet .tag-diff {
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
    font-weight: 700;
    color: #9a3412;
  }

  #cqu-print-sheet .diff-term {
    font-weight: 700;
    color: #1f2937;
  }
}
`
}

export function buildStudyHandoutInnerHtml(questions: readonly Question[], meta: StudyHandoutMeta): {
  html: string
  filename: string
  runningRight: string
} {
  const exportedAt = meta.exportedAt ?? new Date()
  const filename = buildStudyHandoutFilename(meta)
  const { line: filterLine, runningRight } = buildFilterSummary(meta)
  const topicMap = new Map(meta.topics.map((item) => [item.id, item.name]))

  const singleCount = questions.filter((item) => item.type === 'single').length
  const multipleCount = questions.length - singleCount
  const distinctTopics = new Set(questions.map((item) => item.topicId))
  const showTopicHeaders = !meta.topicId && distinctTopics.size > 1
  const topicTotals = new Map<string, number>()
  if (showTopicHeaders) {
    for (const item of questions) {
      topicTotals.set(item.topicId, (topicTotals.get(item.topicId) ?? 0) + 1)
    }
  }

  const chunks: string[] = []
  chunks.push(`
    <header class="handout-masthead">
      <div class="masthead-row">
        <h1 class="masthead-title">重庆大学入党积极分子背题讲义 <span class="masthead-accent">· ${escapeHtml(listTitleMap[meta.list])}</span></h1>
        <p class="masthead-stats">共 ${questions.length} 题（单选 ${singleCount} · 多选 ${multipleCount}）｜ ${escapeHtml(formatExportTime(exportedAt))}</p>
      </div>
      <p class="masthead-filters">${escapeHtml(filterLine)}</p>
    </header>
    <div class="handout-columns">
  `)

  let lastTopicId = ''
  let topicSectionIndex = 0

  for (let index = 0; index < questions.length; index++) {
    const question = questions[index]
    if (showTopicHeaders && question.topicId !== lastTopicId) {
      lastTopicId = question.topicId
      const name = topicMap.get(question.topicId) ?? question.topicId
      const count = topicTotals.get(question.topicId) ?? 0
      chunks.push(`
        <h2 class="topic-heading">
          <span class="topic-heading-name">${escapeHtml(sectionNumber(topicSectionIndex))}、${escapeHtml(name)}</span>
          <span class="topic-heading-count">${count} 题</span>
        </h2>
      `)
      topicSectionIndex += 1
    }

    const answerIds = question.answerIds ?? []
    const answerSet = new Set(answerIds)
    const answerText = answerIds.length > 0 ? answerLetters(question.options, answerIds) : '—'
    const explanationText = cleanExplanationText(question.explanation) || '暂无解析。'
    const distractors = pickValuableDistractors(question.options, answerIds, explanationText)
    const typeClass = question.type === 'multiple' ? 'q-type-multiple' : 'q-type-single'
    const typeText = question.type === 'multiple' ? '多选' : '单选'

    const optionsHtml = question.options.map((option, optIndex) => {
      const hit = answerSet.has(option.id)
      return `<div class="${hit ? 'q-opt q-opt-correct' : 'q-opt'}"><span class="q-opt-letter">${letter(optIndex)}.</span><span class="q-opt-text">${escapeHtml(option.text)}</span>${hit ? '<span class="q-opt-tick">✓</span>' : ''}</div>`
    }).join('')

    const diffHtml = distractors.length > 0
      ? `<p class="q-meta-line"><span class="tag-diff">【辨析】</span>${distractors.map((item) => `<span class="diff-term">${escapeHtml(item.text)}</span>：${escapeHtml(item.rationale.replace(/[。；;]+$/u, ''))}`).join('；')}。</p>`
      : ''

    chunks.push(`
      <article class="q-item">
        <p class="q-stem"><span class="q-num">${index + 1}.</span><span class="q-type ${typeClass}">${typeText}</span>${escapeHtml(question.stem)}</p>
        <div class="q-options">${optionsHtml}</div>
        <div class="q-meta">
          <p class="q-meta-line"><span class="tag-ans">【答案】</span><span class="ans-val">${escapeHtml(answerText)}</span><span class="tag-exp">【解析】</span>${escapeHtml(explanationText)}</p>
          ${diffHtml}
        </div>
      </article>
    `)
  }

  chunks.push('</div>')

  return {
    html: chunks.join(''),
    filename,
    runningRight,
  }
}
