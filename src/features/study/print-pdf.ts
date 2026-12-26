'use client'

import type { Question } from './api'
import { generateStudyHandoutPdfBlob } from './pdf-binary'
import { detectPrintEnvironment, escapeHtml, type StudyHandoutMeta } from './pdf-handout'

const READY_MODAL_ID = 'cqu-pdf-ready-modal'
const READY_STYLE_ID = 'cqu-pdf-ready-style'
const SERVER_DELIVERY_MAX_BYTES = 4_200_000

let activeModalCleanup: (() => void) | null = null

function triggerBlobSave(blobUrl: string, filename: string) {
  const link = document.createElement('a')
  link.href = blobUrl
  link.download = filename
  link.rel = 'noopener'
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  window.setTimeout(() => link.remove(), 150)
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.onerror = () => reject(new Error('读取 PDF 数据失败'))
    reader.readAsDataURL(blob)
  })
}

/**
 * Submits the locally generated `.pdf` binary via same-origin `<form method="POST">`
 * to `/api/me/pdf-download` so mobile browsers receive a genuine HTTPS `application/pdf`
 * stream:
 * - WeChat / QQ (`inline`): opens native PDF viewer with one-tap 转发给文件传输助手 / QQ / 其他应用打开.
 * - Quark / UC / Safari / Android browsers (`attachment`): triggers native file manager save.
 */
async function submitServerPdfStream(
  blob: Blob,
  filename: string,
  disposition: 'attachment' | 'inline',
) {
  const form = document.createElement('form')
  form.method = 'POST'
  form.action = '/api/me/pdf-download'
  form.enctype = 'multipart/form-data'
  form.target = '_self'
  form.style.display = 'none'

  const addHidden = (name: string, value: string) => {
    const input = document.createElement('input')
    input.type = 'hidden'
    input.name = name
    input.value = value
    form.appendChild(input)
  }

  addHidden('filename', filename)
  addHidden('disposition', disposition)

  let attachedFile = false
  if (typeof DataTransfer === 'function' && typeof File === 'function') {
    try {
      const dt = new DataTransfer()
      dt.items.add(new File([blob], filename, { type: 'application/pdf' }))
      const fileInput = document.createElement('input')
      fileInput.type = 'file'
      fileInput.name = 'pdf'
      fileInput.files = dt.files
      if (fileInput.files.length === 1) {
        form.appendChild(fileInput)
        attachedFile = true
      }
    } catch {
      attachedFile = false
    }
  }

  if (!attachedFile) {
    addHidden('pdfBase64', await blobToBase64(blob))
  }

  document.body.appendChild(form)
  form.submit()
  window.setTimeout(() => form.remove(), 1500)
}

function canSharePdfFile(blob: Blob, filename: string): File | null {
  if (typeof navigator.share !== 'function' || typeof File !== 'function') return null
  try {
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
 * Compact, site-native monochrome sheet shown ONLY when a mobile browser needs a fresh
 * 0ms user tap to open the OS share sheet (forward to WeChat File Transfer / QQ / WPS)
 * or when an oversized full-bank export inside WeChat/QQ needs user guidance.
 */
function openReadySheet({
  blob,
  blobUrl,
  filename,
  questionCount,
  pageCount,
  shareFile,
  inApp,
  note,
}: {
  blob: Blob
  blobUrl: string
  filename: string
  questionCount: number
  pageCount: number
  shareFile: File | null
  inApp: 'wechat' | 'qq' | 'other' | null
  note?: string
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
      width: min(100%, 400px);
      background: #ffffff;
      color: #111318;
      border-radius: 20px;
      padding: 20px;
      box-shadow: 0 20px 60px rgba(17, 19, 24, 0.18);
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    #${READY_MODAL_ID} .cqu-ready-title {
      margin: 0;
      font-size: 16px;
      font-weight: 700;
      color: #111318;
    }
    #${READY_MODAL_ID} .cqu-ready-meta {
      margin: 0;
      font-size: 13px;
      color: #646a73;
      line-height: 1.5;
    }
    #${READY_MODAL_ID} .cqu-ready-actions {
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin-top: 4px;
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
  modal.setAttribute('aria-label', 'PDF 已就绪')

  const defaultNote = shareFile
    ? '点击下方按钮可直接转发到微信（文件传输助手/群）、QQ 或用其他应用打开保存。'
    : '点击下方按钮即可保存 PDF 文件到手机。'

  modal.innerHTML = `
    <div class="cqu-ready-card">
      <h2 class="cqu-ready-title">PDF 已生成（${questionCount} 题 · ${pageCount} 页）</h2>
      <p class="cqu-ready-meta" data-note="">${escapeHtml(note ?? defaultNote)}</p>
      <div class="cqu-ready-actions">
        ${shareFile ? '<button type="button" class="cqu-ready-btn cqu-ready-primary" data-act="share">转发到微信 / QQ / 其他应用</button>' : ''}
        ${!inApp || blob.size <= SERVER_DELIVERY_MAX_BYTES ? `<button type="button" class="cqu-ready-btn ${shareFile ? 'cqu-ready-secondary' : 'cqu-ready-primary'}" data-act="save">${inApp ? '打开 PDF 并转发' : '保存到手机'}</button>` : ''}
        ${inApp && blob.size > SERVER_DELIVERY_MAX_BYTES ? '<button type="button" class="cqu-ready-btn cqu-ready-primary" data-act="copy">复制链接到浏览器打开</button>' : ''}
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
    URL.revokeObjectURL(blobUrl)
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
    if (act === 'share' && shareFile) {
      void navigator.share({ files: [shareFile], title: filename }).then(() => {
        cleanup()
      }, (err: unknown) => {
        if (err instanceof Error && err.name === 'AbortError') return
        const noteEl = modal.querySelector<HTMLElement>('[data-note]')
        if (noteEl) noteEl.textContent = '系统分享不可用，请改点「保存到手机」。'
      })
      return
    }
    if (act === 'save') {
      btn.disabled = true
      btn.textContent = inApp ? '正在打开…' : '正在保存…'
      if (blob.size <= SERVER_DELIVERY_MAX_BYTES) {
        void submitServerPdfStream(blob, filename, inApp ? 'inline' : 'attachment').finally(() => {
          window.setTimeout(cleanup, 1200)
        })
      } else {
        triggerBlobSave(blobUrl, filename)
        window.setTimeout(cleanup, 600)
      }
      return
    }
    if (act === 'copy') {
      const url = window.location.href
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(url).then(() => {
          btn.textContent = '已复制链接'
        }, () => {
          window.prompt('请长按复制链接后在系统浏览器打开：', url)
        })
      } else {
        window.prompt('请长按复制链接后在系统浏览器打开：', url)
      }
    }
  })

  document.head.appendChild(styleEl)
  document.body.appendChild(modal)
}

/**
 * Generates and delivers a real A4 two-column colored `.pdf` file directly without any
 * redundant preview screen:
 * - Desktop: immediately starts native browser file save (`<a download>`).
 * - WeChat / QQ: immediately opens native in-app PDF viewer (`inline`) for one-tap forwarding
 *   to 微信文件传输助手 / 微信群 / QQ 我的电脑 / 其他应用打开.
 * - Mobile browsers (Safari / Chrome / Edge / Quark / UC / etc.): prioritizes OS native File
 *   Share Sheet (direct forward to WeChat / QQ / WPS / Files); falls back cleanly to real
 *   HTTPS `application/pdf` file save via `/api/me/pdf-download` (works in Quark & UC!).
 */
export async function printStudyHandout(
  questions: readonly Question[],
  meta: StudyHandoutMeta,
  onProgress?: (currentPage: number, totalPages: number) => void,
): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  const env = detectPrintEnvironment(navigator.userAgent ?? '', navigator.maxTouchPoints ?? 0)
  const { blob, filename, pageCount } = await generateStudyHandoutPdfBlob(
    questions,
    meta,
    onProgress,
    { compact: env.mobile },
  )
  const blobUrl = URL.createObjectURL(blob)

  // 1) Desktop: instant direct browser save — zero preview, zero print dialog.
  if (!env.mobile) {
    triggerBlobSave(blobUrl, filename)
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000)
    return
  }

  // 2) WeChat / QQ in-app WebView: open native in-app PDF viewer directly (supports forwarding
  //    to 微信文件传输助手 / QQ / 用其他应用打开).
  if (env.inApp === 'wechat' || env.inApp === 'qq') {
    if (blob.size <= SERVER_DELIVERY_MAX_BYTES) {
      await submitServerPdfStream(blob, filename, 'inline')
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000)
      return
    }
    openReadySheet({
      blob,
      blobUrl,
      filename,
      questionCount: questions.length,
      pageCount,
      shareFile: null,
      inApp: env.inApp,
      note: '当前题量较大，微信/QQ 内建议按单个专题筛选后再下载，或复制链接在系统浏览器直接下载全库。',
    })
    return
  }

  // 3) Mobile browsers supporting Web Share with Files: invoke OS Share Sheet directly so users
  //    can forward straight to 微信文件传输助手 / QQ / WPS / 存储到文件 in one tap!
  const shareFile = canSharePdfFile(blob, filename)
  if (shareFile) {
    try {
      await navigator.share({ files: [shareFile], title: filename })
      URL.revokeObjectURL(blobUrl)
      return
    } catch (err) {
      const name = err instanceof Error ? err.name : ''
      if (name === 'AbortError') {
        // User dismissed share sheet; offer quick one-tap re-share or direct save.
        openReadySheet({ blob, blobUrl, filename, questionCount: questions.length, pageCount, shareFile, inApp: env.inApp })
        return
      }
      if (name === 'NotAllowedError') {
        // Generation took slightly longer than the browser's user-gesture window: show compact
        // pure-black button for 0ms synchronous share straight to WeChat / QQ!
        openReadySheet({ blob, blobUrl, filename, questionCount: questions.length, pageCount, shareFile, inApp: env.inApp })
        return
      }
    }
  }

  // 4) Quark / UC / other mobile browsers without Web Share File support: deliver genuine
  //    HTTPS `application/pdf` response so native browser PDF viewer/downloader handles it cleanly.
  if (blob.size <= SERVER_DELIVERY_MAX_BYTES) {
    await submitServerPdfStream(blob, filename, 'attachment')
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000)
    return
  }

  triggerBlobSave(blobUrl, filename)
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000)
}
