'use client'

import { writeJson, type QuestionType, type Status } from './api'
import type { LibraryList } from './library-view'
import { detectPrintEnvironment } from './pdf-handout'

const READY_MODAL_ID = 'cqu-pdf-ready-modal'
const READY_STYLE_ID = 'cqu-pdf-ready-style'

let activeModalCleanup: (() => void) | null = null

type ServerPdfExportResponse = {
  token: string
  filename: string
  byteSize: number
  questionCount: number
  pageCount: number
  url: string
}

export type StudyPdfDownloadParams = {
  userId: string
  list: LibraryList
  topic: string
  type: QuestionType | ''
  status: Status | ''
  q: string
}

function triggerUrlNavigation(url: string) {
  window.location.assign(url)
}

function triggerDesktopFileDownload(url: string, filename: string) {
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.rel = 'noopener'
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  window.setTimeout(() => link.remove(), 200)
}

async function prepareShareFile(url: string, filename: string): Promise<File | null> {
  if (typeof navigator.share !== 'function' || typeof File !== 'function') return null
  try {
    const response = await fetch(url, { credentials: 'omit', cache: 'no-store' })
    if (!response.ok) return null
    const blob = await response.blob()
    const file = new File([blob], filename, { type: 'application/pdf' })
    if (typeof navigator.canShare === 'function' && !navigator.canShare({ files: [file] })) {
      return null
    }
    return file
  } catch {
    return null
  }
}

/**
 * Minimal monochrome action sheet for mobile browsers:
 * Heading is strictly "PDF 已生成" with 3 direct buttons (no extra fluff text).
 */
function openReadySheet({
  downloadUrl,
  inlineUrl,
  filename,
  shareFile,
}: {
  downloadUrl: string
  inlineUrl: string
  filename: string
  shareFile: File | null
}) {
  if (activeModalCleanup) activeModalCleanup()

  const styleEl = document.createElement('style')
  styleEl.id = READY_STYLE_ID
  styleEl.textContent = `
    #${READY_MODAL_ID} {
      position: fixed;
      inset: 0;
      z-index: 9999;
      display: flex;
      align-items: flex-end;
      justify-content: center;
      padding: 16px 16px max(16px, env(safe-area-inset-bottom));
      background: rgba(17, 19, 24, 0.42);
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
    }
    @media (min-width: 640px) {
      #${READY_MODAL_ID} { align-items: center; }
    }
    #${READY_MODAL_ID} .cqu-ready-card {
      width: min(100%, 380px);
      background: #ffffff;
      color: #111318;
      border-radius: 20px;
      padding: 20px;
      box-shadow: 0 20px 60px rgba(17, 19, 24, 0.18);
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    #${READY_MODAL_ID} .cqu-ready-title {
      margin: 0;
      font-size: 16px;
      font-weight: 700;
      color: #111318;
    }
    #${READY_MODAL_ID} .cqu-ready-actions {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    #${READY_MODAL_ID} .cqu-ready-btn {
      appearance: none;
      border: 0;
      border-radius: 12px;
      height: 44px;
      padding: 0 16px;
      font: inherit;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    #${READY_MODAL_ID} .cqu-ready-primary {
      background: #111318;
      color: #ffffff;
    }
    #${READY_MODAL_ID} .cqu-ready-secondary {
      background: #f4f5f8;
      color: #111318;
    }
  `

  const modal = document.createElement('div')
  modal.id = READY_MODAL_ID
  modal.setAttribute('role', 'dialog')
  modal.setAttribute('aria-modal', 'true')
  modal.setAttribute('aria-label', 'PDF 已生成')

  modal.innerHTML = `
    <div class="cqu-ready-card">
      <h2 class="cqu-ready-title">PDF 已生成</h2>
      <div class="cqu-ready-actions">
        <button type="button" class="cqu-ready-btn cqu-ready-primary" data-act="share">转发到微信 / QQ / 其他应用</button>
        <button type="button" class="cqu-ready-btn cqu-ready-secondary" data-act="save">保存到手机</button>
        <button type="button" class="cqu-ready-btn cqu-ready-secondary" data-act="close">关闭</button>
      </div>
    </div>
  `

  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    if (activeModalCleanup === cleanup) activeModalCleanup = null
    window.removeEventListener('popstate', cleanup)
    styleEl.remove()
    modal.remove()
  }
  activeModalCleanup = cleanup
  window.addEventListener('popstate', cleanup)

  modal.addEventListener('click', (event) => {
    if (event.target === modal) {
      cleanup()
      return
    }
    const btn = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-act]')
    if (!btn) return
    const act = btn.dataset.act
    if (act === 'close') {
      cleanup()
      return
    }
    if (act === 'share') {
      if (shareFile) {
        void navigator.share({ files: [shareFile], title: filename }).then(() => {
          cleanup()
        }, (err: unknown) => {
          if (err instanceof Error && err.name === 'AbortError') return
          triggerUrlNavigation(inlineUrl)
        })
      } else {
        // Quark / UC / browsers without reliable Web Share File API:
        // open genuine GET inline PDF viewer directly (provides native 分享到微信/QQ/其他应用).
        triggerUrlNavigation(inlineUrl)
      }
      return
    }
    if (act === 'save') {
      btn.disabled = true
      btn.textContent = '正在保存…'
      triggerUrlNavigation(downloadUrl)
      window.setTimeout(() => {
        if (!cleaned) {
          btn.disabled = false
          btn.textContent = '保存到手机'
        }
      }, 1500)
    }
  })

  document.head.appendChild(styleEl)
  document.body.appendChild(modal)
}

/**
 * Generates a true vector CJK `.pdf` on the server (sharp at any zoom, selectable &
 * searchable Chinese text, compact ~50 KB–1.3 MB even for the full 1,042-question bank)
 * and delivers it through a stateless GET/HEAD/Range URL:
 * - Desktop PC: immediate native browser file download (no preview).
 * - WeChat / QQ: direct GET delivery (inline on iOS WKWebView; attachment handoff on Android
 *   that opens cleanly in Quark/system browsers with HTTP 200/206 and zero 405 errors).
 * - Mobile browsers (Quark / UC / Safari / Chrome / etc.): minimal 3-button sheet
 *   ("PDF 已生成": 转发到微信 / QQ / 其他应用, 保存到手机, 关闭).
 */
export async function downloadStudyHandoutPdf(params: StudyPdfDownloadParams): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  const env = detectPrintEnvironment(navigator.userAgent ?? '', navigator.maxTouchPoints ?? 0)

  const result = await writeJson<ServerPdfExportResponse>(
    '/api/me/pdf-download',
    params.userId,
    'POST',
    {
      list: params.list,
      topic: params.topic,
      type: params.type,
      status: params.status,
      q: params.q,
    },
  )

  const downloadUrl = result.url
  const inlineUrl = `${result.url}?disposition=inline`

  // 1) Desktop PC: instant direct browser download of the true vector PDF.
  if (!env.mobile) {
    triggerDesktopFileDownload(downloadUrl, result.filename)
    return
  }

  // 2) WeChat / QQ: direct cookie-free GET URL (iOS renders inline with native forward;
  //    Android hands the real GET URL to external browser with HTTP 200/206 + Range support).
  if (env.inApp === 'wechat' || env.inApp === 'qq') {
    triggerUrlNavigation(env.ios ? inlineUrl : downloadUrl)
    return
  }

  // 3) Mobile browsers (Quark / UC / Safari / Chrome / Edge / system browsers):
  //    Pre-fetch File only on browsers whose navigator.share({ files }) truly works so
  //    tapping "转发到微信 / QQ / 其他应用" opens the OS share sheet synchronously at 0ms.
  const shareFile = env.brokenWebShareFiles
    ? null
    : await prepareShareFile(downloadUrl, result.filename)

  openReadySheet({
    downloadUrl,
    inlineUrl,
    filename: result.filename,
    shareFile,
  })
}
