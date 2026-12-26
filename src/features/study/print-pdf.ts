'use client'

import type { Question } from './api'
import {
  buildStudyHandoutCss,
  buildStudyHandoutInnerHtml,
  detectPrintEnvironment,
  escapeHtml,
  type PrintClientEnvironment,
  type StudyHandoutMeta,
} from './pdf-handout'

const PRINT_STYLE_ID = 'cqu-print-style'
const PRINT_SHEET_ID = 'cqu-print-sheet'
const PRINTING_CLASS = 'cqu-printing'
const PREVIEW_CLASS = 'cqu-print-preview'

let activeCleanup: (() => void) | null = null

function previewTipHtml(env: PrintClientEnvironment): string {
  if (env.inApp === 'wechat') {
    return '<p class="handout-tip handout-tip-warn" data-tip="">微信内置浏览器不支持直接保存 PDF：请点右上角「···」选择「在默认浏览器打开」后再点「打印 PDF」；或直接下滑背题。</p>'
  }
  if (env.inApp === 'qq') {
    return '<p class="handout-tip handout-tip-warn" data-tip="">QQ 内置浏览器不支持直接保存 PDF：请点右上角「···」选择「用浏览器打开」后再点「打印 PDF」；或直接下滑背题。</p>'
  }
  if (env.inApp === 'other') {
    return '<p class="handout-tip handout-tip-warn" data-tip="">当前应用内置浏览器可能不支持系统打印：请点右上角选择「在系统浏览器打开」后再点「打印 PDF」；或直接下滑背题。</p>'
  }
  if (env.ios) {
    return '<p class="handout-tip handout-tip-info" data-tip="">点上方「打印 / 存为 PDF」→ 预览页双指放大（或点右上角分享）→「存储到文件」即可保存彩色 PDF。</p>'
  }
  return '<p class="handout-tip handout-tip-info" data-tip="">点上方「打印 / 存为 PDF」→ 打印机选择「另存为 PDF」即可保存到手机。</p>'
}

/**
 * Renders the A4 two-column colored study handout into an isolated portal.
 * - Desktop browsers open native Print Preview immediately (falling back to the preview
 *   toolbar if the browser suppresses async `window.print()`).
 * - Mobile / WeChat / QQ open an instant full-screen handout preview first so `window.print()`
 *   runs 100% synchronously on tap (preserving iOS/Android user-gesture activation), while
 *   WeChat/QQ WebViews show clear open-in-browser + copy-link actions instead of silently failing.
 */
export function printStudyHandout(questions: readonly Question[], meta: StudyHandoutMeta): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  if (activeCleanup) activeCleanup()

  const env = detectPrintEnvironment(navigator.userAgent ?? '', navigator.maxTouchPoints ?? 0)
  const { html, filename, runningRight } = buildStudyHandoutInnerHtml(questions, meta)
  const css = buildStudyHandoutCss(runningRight)

  const styleEl = document.createElement('style')
  styleEl.id = PRINT_STYLE_ID
  styleEl.textContent = css

  const sheetEl = document.createElement('div')
  sheetEl.id = PRINT_SHEET_ID
  sheetEl.setAttribute('role', 'dialog')
  sheetEl.setAttribute('aria-modal', 'true')
  sheetEl.setAttribute('aria-label', `${filename} 打印预览`)

  const toolbarHtml = `
    <div class="handout-toolbar">
      <div class="toolbar-left">
        <button type="button" class="toolbar-btn toolbar-btn-ghost" data-action="close">← 返回</button>
        <span class="toolbar-meta">共 ${questions.length} 题 · 背题彩色版</span>
      </div>
      <div class="toolbar-actions">
        ${env.inApp ? '<button type="button" class="toolbar-btn toolbar-btn-secondary" data-action="copy">复制链接</button>' : ''}
        <button type="button" class="toolbar-btn toolbar-btn-primary" data-action="print">${env.inApp ? '尝试打印' : '打印 / 存为 PDF'}</button>
      </div>
    </div>
    ${previewTipHtml(env)}
  `

  sheetEl.innerHTML = `${toolbarHtml}${html}`

  const previousTitle = document.title
  document.head.appendChild(styleEl)
  document.body.appendChild(sheetEl)
  document.documentElement.classList.add(PRINTING_CLASS)
  document.title = filename

  let previewVisible = false
  let cleaned = false

  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    if (activeCleanup === cleanup) activeCleanup = null
    window.removeEventListener('afterprint', onAfterPrint)
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('popstate', cleanup)
    document.documentElement.classList.remove(PRINTING_CLASS, PREVIEW_CLASS)
    if (document.title === filename) document.title = previousTitle
    styleEl.remove()
    sheetEl.remove()
  }

  const showPreview = () => {
    previewVisible = true
    document.documentElement.classList.add(PREVIEW_CLASS)
    sheetEl.scrollTop = 0
  }

  const onAfterPrint = () => {
    // On desktop direct-print mode, auto-close once print dialog closes;
    // in mobile/fallback preview mode, keep preview open until user clicks 返回 so they can re-try easily.
    if (!previewVisible) cleanup()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && previewVisible) cleanup()
  }

  activeCleanup = cleanup
  window.addEventListener('afterprint', onAfterPrint)
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('popstate', cleanup)

  sheetEl.addEventListener('click', (event) => {
    const target = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-action]')
    if (!target) return
    const action = target.dataset.action
    if (action === 'close') {
      cleanup()
      return
    }
    if (action === 'copy') {
      const url = window.location.href
      const setCopied = () => {
        target.textContent = '已复制链接'
        window.setTimeout(() => { if (!cleaned) target.textContent = '复制链接' }, 1800)
      }
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(url).then(setCopied, () => {
          window.prompt('请长按复制链接后在系统浏览器打开：', url)
        })
      } else {
        window.prompt('请长按复制链接后在系统浏览器打开：', url)
      }
      return
    }
    if (action === 'print') {
      // Strictly synchronous call inside user tap so iOS Safari / Android Chrome preserve user activation.
      let firedPrintEvent = false
      const markPrinted = () => { firedPrintEvent = true }
      window.addEventListener('beforeprint', markPrinted, { once: true })
      const started = performance.now()
      try {
        window.print()
      } catch {
        firedPrintEvent = false
      }
      const elapsed = performance.now() - started
      window.setTimeout(() => {
        window.removeEventListener('beforeprint', markPrinted)
        if (!cleaned && !firedPrintEvent && elapsed < 80 && env.inApp) {
          const tip = sheetEl.querySelector<HTMLElement>('[data-tip]')
          if (tip) {
            tip.className = 'handout-tip handout-tip-warn'
            tip.innerHTML = escapeHtml('当前内置浏览器屏蔽了系统打印功能：请点右上角「···」选「在浏览器打开」，或点「复制链接」粘贴到 Safari / Chrome 打开后即可一键存为 PDF。')
          }
        }
      }, 250)
    }
  })

  if (env.mobile) {
    showPreview()
    return
  }

  // Desktop: force synchronous layout flush and invoke native print directly.
  void sheetEl.offsetHeight
  let firedPrintEvent = false
  const markPrinted = () => { firedPrintEvent = true }
  window.addEventListener('beforeprint', markPrinted, { once: true })
  const started = performance.now()
  try {
    window.print()
  } catch {
    showPreview()
    return
  }
  const elapsed = performance.now() - started
  // If a desktop browser silently ignored async window.print(), surface the preview modal immediately.
  window.setTimeout(() => {
    window.removeEventListener('beforeprint', markPrinted)
    if (!cleaned && !firedPrintEvent && elapsed < 60) {
      showPreview()
    }
  }, 200)
}
