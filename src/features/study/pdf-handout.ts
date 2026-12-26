import { answerLetters, letter, type Question, type QuestionType, type Status, type Topic } from './api.ts'
import { cleanExplanationText, pickValuableDistractors } from './explanation-distractors.ts'
import type { LibraryList } from './library-view.ts'

export type PrintClientEnvironment = {
  mobile: boolean
  ios: boolean
  inApp: 'wechat' | 'qq' | 'other' | null
  brokenWebShareFiles: boolean
}

export function detectPrintEnvironment(ua: string, maxTouchPoints = 0): PrintClientEnvironment {
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && maxTouchPoints > 1)
  const mobile = ios || /Android|Mobile|HarmonyOS|MicroMessenger|\bQQ\/|\bTIM\//i.test(ua)
  // Quark, UC, standalone QQBrowser, and Baidu App expose stubbed navigator.share({ files })
  // that silently no-ops instead of launching the OS file share sheet.
  const brokenWebShareFiles = /\bQuark\/|\bUCBrowser\/|\bUCWEB|\bMQQBrowser\/|\bbaiduboxapp\//i.test(ua)
  if (/MicroMessenger/i.test(ua)) return { mobile: true, ios, inApp: 'wechat', brokenWebShareFiles: true }
  if (/\bQQ\/|\bTIM\//i.test(ua)) return { mobile: true, ios, inApp: 'qq', brokenWebShareFiles: true }
  if (/DingTalk|Weibo|AlipayClient/i.test(ua)) return { mobile: true, ios, inApp: 'other', brokenWebShareFiles: true }
  return { mobile, ios, inApp: null, brokenWebShareFiles }
}

export type StudyHandoutMeta = {
  list: LibraryList
  topicId: string
  type: QuestionType | ''
  status: Status | ''
  search: string
  topics: readonly Topic[]
  exportedAt?: Date
}

export const listTitleMap: Record<LibraryList, string> = {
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

export function sectionNumber(index: number) {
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

const beijingDateFormatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export function formatExportDate(date: Date): string {
  return beijingDateFormatter.format(date)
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

export function buildFilterSummary(meta: StudyHandoutMeta): { line: string; runningRight: string } {
  const topicName = meta.topicId ? meta.topics.find((item) => item.id === meta.topicId)?.name : ''
  const scopeParts: string[] = []
  scopeParts.push(topicName ? `专题：${topicName}` : '范围：全部专题')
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
  html:not(.cqu-print-preview) #cqu-print-sheet {
    display: none !important;
  }

  html.cqu-print-preview,
  html.cqu-print-preview body {
    overflow: hidden !important;
  }

  html.cqu-print-preview #cqu-print-sheet {
    display: block !important;
    position: fixed;
    inset: 0;
    z-index: 9999;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    background: #ffffff;
    color: #111827;
    color-scheme: light;
    font-family: "Source Han Serif SC", "Noto Serif CJK SC", "Songti SC", "STSong", "SimSun", serif;
  }

  html.cqu-print-preview #cqu-print-sheet *,
  html.cqu-print-preview #cqu-print-sheet *::before,
  html.cqu-print-preview #cqu-print-sheet *::after {
    box-sizing: border-box;
  }

  html.cqu-print-preview #cqu-print-sheet .handout-toolbar {
    position: sticky;
    top: 0;
    z-index: 10;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: max(10px, env(safe-area-inset-top)) 14px 10px;
    background: rgba(255, 255, 255, 0.96);
    backdrop-filter: blur(8px);
    border-bottom: 1px solid #e5e7eb;
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
  }

  html.cqu-print-preview #cqu-print-sheet .toolbar-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  html.cqu-print-preview #cqu-print-sheet .toolbar-meta {
    font-size: 13px;
    font-weight: 600;
    color: #374151;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-variant-numeric: tabular-nums;
  }

  html.cqu-print-preview #cqu-print-sheet .toolbar-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  html.cqu-print-preview #cqu-print-sheet .toolbar-btn {
    appearance: none;
    border: 0;
    border-radius: 10px;
    height: 36px;
    padding: 0 12px;
    font-family: inherit;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    white-space: nowrap;
  }

  html.cqu-print-preview #cqu-print-sheet .toolbar-btn-ghost {
    background: #f4f5f8;
    color: #111318;
  }

  html.cqu-print-preview #cqu-print-sheet .toolbar-btn-primary {
    background: #111318;
    color: #ffffff;
  }

  html.cqu-print-preview #cqu-print-sheet .toolbar-btn-primary:disabled {
    background: #eceef2;
    color: #9ca3af;
    cursor: default;
  }

  html.cqu-print-preview #cqu-print-sheet .toolbar-btn-secondary {
    background: #f4f5f8;
    color: #111318;
  }

  html.cqu-print-preview #cqu-print-sheet .handout-tip {
    margin: 0;
    padding: 8px 14px;
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
    font-size: 12px;
    line-height: 1.5;
    background: #f4f5f8;
    color: #374151;
    border-bottom: 1px solid #eceef2;
  }

  html.cqu-print-preview #cqu-print-sheet .handout-paper {
    max-width: 780px;
    margin: 0 auto;
    padding: 14px 14px max(36px, env(safe-area-inset-bottom));
  }

  html.cqu-print-preview #cqu-print-sheet .handout-masthead {
    padding-bottom: 8px;
    margin-bottom: 10px;
    border-bottom: 2px solid #8c1d18;
  }

  html.cqu-print-preview #cqu-print-sheet .masthead-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 12px;
  }

  html.cqu-print-preview #cqu-print-sheet .masthead-title {
    margin: 0;
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
    font-size: 17px;
    font-weight: 700;
    color: #111827;
    line-height: 1.3;
  }

  html.cqu-print-preview #cqu-print-sheet .masthead-accent {
    color: #8c1d18;
  }

  html.cqu-print-preview #cqu-print-sheet .masthead-stats {
    margin: 0;
    font-size: 12px;
    color: #374151;
    font-variant-numeric: tabular-nums;
  }

  html.cqu-print-preview #cqu-print-sheet .masthead-filters {
    margin: 4px 0 0;
    font-size: 12px;
    color: #4b5563;
    line-height: 1.4;
  }

  html.cqu-print-preview #cqu-print-sheet .topic-heading {
    margin: 12px 0 6px;
    padding: 4px 8px;
    border-left: 3px solid #8c1d18;
    background: #f8f9fa;
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }

  html.cqu-print-preview #cqu-print-sheet .topic-heading-name {
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
    font-size: 14px;
    font-weight: 700;
    color: #111827;
  }

  html.cqu-print-preview #cqu-print-sheet .topic-heading-count {
    font-size: 12px;
    color: #6b7280;
    font-variant-numeric: tabular-nums;
  }

  html.cqu-print-preview #cqu-print-sheet .q-item {
    padding: 8px 0 9px;
    border-bottom: 1px solid #e2e8f0;
    content-visibility: auto;
    contain-intrinsic-size: auto 135px;
  }

  html.cqu-print-preview #cqu-print-sheet .q-stem {
    margin: 0 0 6px;
    font-size: 14px;
    font-weight: 600;
    color: #111827;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }

  html.cqu-print-preview #cqu-print-sheet .q-num {
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
    font-weight: 700;
    margin-right: 4px;
    font-variant-numeric: tabular-nums;
  }

  html.cqu-print-preview #cqu-print-sheet .q-type {
    display: inline-block;
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
    font-size: 11px;
    font-weight: 600;
    line-height: 1.2;
    padding: 1px 5px;
    border-radius: 3px;
    margin-right: 5px;
    vertical-align: 1px;
  }

  html.cqu-print-preview #cqu-print-sheet .q-type-single {
    color: #1d4ed8;
    background: #eff6ff;
    border: 1px solid #bfdbfe;
  }

  html.cqu-print-preview #cqu-print-sheet .q-type-multiple {
    color: #9a3412;
    background: #fff7ed;
    border: 1px solid #fdba74;
  }

  html.cqu-print-preview #cqu-print-sheet .q-options {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  html.cqu-print-preview #cqu-print-sheet .q-opt {
    display: flex;
    align-items: baseline;
    gap: 6px;
    padding: 3px 8px 3px 11px;
    border-radius: 4px;
    font-size: 13.5px;
    line-height: 1.4;
    color: #27272a;
  }

  html.cqu-print-preview #cqu-print-sheet .q-opt-correct {
    padding: 4px 8px;
    background: #e3f7ec;
    color: #065f46;
    border-left: 3px solid #059669;
    font-weight: 600;
  }

  html.cqu-print-preview #cqu-print-sheet .q-opt-letter {
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
    font-weight: 700;
    font-size: 13px;
    flex-shrink: 0;
    min-width: 16px;
    color: #374151;
  }

  html.cqu-print-preview #cqu-print-sheet .q-opt-correct .q-opt-letter {
    color: #047857;
  }

  html.cqu-print-preview #cqu-print-sheet .q-opt-text {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  html.cqu-print-preview #cqu-print-sheet .q-opt-tick {
    font-size: 12px;
    font-weight: 700;
    color: #059669;
    flex-shrink: 0;
  }

  html.cqu-print-preview #cqu-print-sheet .q-meta {
    margin-top: 6px;
    font-size: 12.5px;
    line-height: 1.45;
    color: #334155;
    overflow-wrap: anywhere;
  }

  html.cqu-print-preview #cqu-print-sheet .q-meta-line {
    margin: 0;
  }

  html.cqu-print-preview #cqu-print-sheet .q-meta-line + .q-meta-line {
    margin-top: 3px;
  }

  html.cqu-print-preview #cqu-print-sheet .tag-ans,
  html.cqu-print-preview #cqu-print-sheet .ans-val {
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
    font-weight: 700;
    color: #047857;
  }

  html.cqu-print-preview #cqu-print-sheet .ans-val {
    margin-right: 8px;
  }

  html.cqu-print-preview #cqu-print-sheet .tag-exp {
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
    font-weight: 700;
    color: #8c1d18;
  }

  html.cqu-print-preview #cqu-print-sheet .tag-diff {
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
    font-weight: 700;
    color: #9a3412;
  }

  html.cqu-print-preview #cqu-print-sheet .diff-term {
    font-weight: 700;
    color: #1f2937;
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
    width: 100% !important;
    max-width: 100% !important;
    min-width: 0 !important;
    margin: 0 !important;
    padding: 0 !important;
    box-sizing: border-box !important;
    overflow: visible !important;
    height: auto !important;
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
    position: static !important;
    inset: auto !important;
    z-index: auto !important;
    width: 100% !important;
    max-width: 100% !important;
    min-width: 0 !important;
    height: auto !important;
    max-height: none !important;
    overflow: visible !important;
    background: #ffffff !important;
    color: #111827 !important;
    font-family: "Source Han Serif SC", "Noto Serif CJK SC", "Songti SC", "STSong", "SimSun", serif;
    font-size: 7.5pt;
    line-height: 1.3;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }

  #cqu-print-sheet .handout-toolbar,
  #cqu-print-sheet .handout-tip {
    display: none !important;
  }

  #cqu-print-sheet .handout-paper {
    width: 100% !important;
    max-width: 100% !important;
    margin: 0 !important;
    padding: 0 0.6mm !important;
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
    flex-wrap: wrap;
    gap: 2pt 8pt;
  }

  #cqu-print-sheet .masthead-title {
    margin: 0;
    font-family: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimHei", sans-serif;
    font-size: 12pt;
    font-weight: 700;
    letter-spacing: 0.02em;
    color: #111827;
    line-height: 1.22;
  }

  #cqu-print-sheet .masthead-accent {
    color: #8c1d18;
  }

  #cqu-print-sheet .masthead-stats {
    margin: 0;
    font-size: 7.1pt;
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
    column-fill: auto !important;
    min-height: 248mm;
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
    content-visibility: visible !important;
    contain-intrinsic-size: auto !important;
    break-inside: avoid;
    page-break-inside: avoid;
  }

  #cqu-print-sheet .q-stem {
    margin: 0 0 1.6pt;
    font-size: 7.6pt;
    font-weight: 600;
    color: #111827;
    line-height: 1.28;
    text-align: left;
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
    text-align: left;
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

/**
 * Groups questions strictly by the canonical topic order (8 focus topics first,
 * then 6 other topics) while preserving the exact priority-ranked question order
 * within every topic.
 */
export function groupQuestionsByTopicOrder(
  questions: readonly Question[],
  topics: readonly Topic[],
): Question[] {
  if (questions.length <= 1) return [...questions]
  const buckets = new Map<string, Question[]>()
  for (const topic of topics) buckets.set(topic.id, [])
  const extra: Question[] = []
  for (const question of questions) {
    const bucket = buckets.get(question.topicId)
    if (bucket) bucket.push(question)
    else extra.push(question)
  }
  const ordered: Question[] = []
  for (const bucket of buckets.values()) {
    if (bucket.length > 0) ordered.push(...bucket)
  }
  if (extra.length > 0) ordered.push(...extra)
  return ordered
}

export function buildStudyHandoutInnerHtml(questions: readonly Question[], meta: StudyHandoutMeta): {
  html: string
  filename: string
  runningRight: string
} {
  const orderedQuestions = groupQuestionsByTopicOrder(questions, meta.topics)
  const exportedAt = meta.exportedAt ?? new Date()
  const filename = buildStudyHandoutFilename(meta)
  const { line: filterLine, runningRight } = buildFilterSummary(meta)
  const topicMap = new Map(meta.topics.map((item) => [item.id, item.name]))

  const singleCount = orderedQuestions.filter((item) => item.type === 'single').length
  const multipleCount = orderedQuestions.length - singleCount
  const showTopicHeaders = !meta.topicId && orderedQuestions.length > 0
  const topicTotals = new Map<string, number>()
  if (showTopicHeaders) {
    for (const item of orderedQuestions) {
      topicTotals.set(item.topicId, (topicTotals.get(item.topicId) ?? 0) + 1)
    }
  }

  const chunks: string[] = []
  chunks.push(`
    <div class="handout-paper">
    <header class="handout-masthead">
      <div class="masthead-row">
        <h1 class="masthead-title">重庆大学入党积极分子背题讲义 <span class="masthead-accent">· ${escapeHtml(listTitleMap[meta.list])}</span></h1>
        <p class="masthead-stats">共 ${orderedQuestions.length} 题（单选 ${singleCount} · 多选 ${multipleCount}）｜ ${escapeHtml(formatExportDate(exportedAt))}</p>
      </div>
      <p class="masthead-filters">${escapeHtml(filterLine)}</p>
    </header>
    <div class="handout-columns">
  `)

  let lastTopicId = ''
  let topicSectionIndex = 0

  for (let index = 0; index < orderedQuestions.length; index++) {
    const question = orderedQuestions[index]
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

  chunks.push('</div></div>')

  return {
    html: chunks.join(''),
    filename,
    runningRight,
  }
}
