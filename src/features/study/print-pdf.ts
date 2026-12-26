'use client'

import type { Question } from './api'
import { buildStudyHandoutCss, buildStudyHandoutInnerHtml, type StudyHandoutMeta } from './pdf-handout'

const PRINT_STYLE_ID = 'cqu-print-style'
const PRINT_SHEET_ID = 'cqu-print-sheet'
const PRINTING_CLASS = 'cqu-printing'

let activeCleanup: (() => void) | null = null

/**
 * Mounts an isolated A4 print-only handout portal onto document.body, swaps document.title
 * so browsers suggest a clean Chinese PDF filename, triggers native vector printing, and
 * tears everything down seamlessly once print preview closes.
 */
export function printStudyHandout(questions: readonly Question[], meta: StudyHandoutMeta): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return Promise.resolve()
  if (activeCleanup) activeCleanup()

  const { html, filename, runningRight } = buildStudyHandoutInnerHtml(questions, meta)
  const css = buildStudyHandoutCss(runningRight)

  const styleEl = document.createElement('style')
  styleEl.id = PRINT_STYLE_ID
  styleEl.textContent = css

  const sheetEl = document.createElement('div')
  sheetEl.id = PRINT_SHEET_ID
  sheetEl.setAttribute('aria-hidden', 'true')
  sheetEl.innerHTML = html

  const previousTitle = document.title
  document.head.appendChild(styleEl)
  document.body.appendChild(sheetEl)
  document.documentElement.classList.add(PRINTING_CLASS)
  document.title = filename

  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    if (activeCleanup === cleanup) activeCleanup = null
    window.removeEventListener('afterprint', cleanup)
    document.documentElement.classList.remove(PRINTING_CLASS)
    if (document.title === filename) document.title = previousTitle
    styleEl.remove()
    sheetEl.remove()
  }
  activeCleanup = cleanup
  window.addEventListener('afterprint', cleanup, { once: true })

  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        try {
          window.print()
        } catch {
          cleanup()
        }
        resolve()
      })
    })
  })
}
