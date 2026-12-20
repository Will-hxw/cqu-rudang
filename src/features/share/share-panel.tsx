'use client'

import Image from 'next/image'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { CheckIcon, CrossIcon } from '@/components/icons'
import { ActionLink, Button } from '@/components/ui'
import { siteConfig } from '@/config/site'

const shareUrl = 'https://cqu.xiaoweihua.cn'
const emptySubscribe = () => () => {}
const hasNativeShare = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function'
const noNativeShare = () => false

async function writeClipboardText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Fall through to legacy textarea copy when browser blocks async clipboard API.
    }
  }
  if (typeof document === 'undefined') return false
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.top = '-9999px'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.select()
  textarea.setSelectionRange(0, text.length)
  let copied = false
  try {
    copied = document.execCommand('copy')
  } catch {
    copied = false
  }
  document.body.removeChild(textarea)
  return copied
}

export function SharePanel({ autoCopy = false }: { autoCopy?: boolean }) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle')
  const [qrZoomed, setQrZoomed] = useState(false)
  const canNativeShare = useSyncExternalStore(emptySubscribe, hasNativeShare, noNativeShare)
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const attemptedAutoCopy = useRef(false)
  const dialogRef = useRef<HTMLDialogElement>(null)

  const clearResetTimer = useCallback(() => {
    if (resetTimer.current) {
      clearTimeout(resetTimer.current)
      resetTimer.current = null
    }
  }, [])

  const copyLink = useCallback(async () => {
    const ok = await writeClipboardText(shareUrl)
    clearResetTimer()
    if (ok) {
      setCopyState('copied')
      resetTimer.current = setTimeout(() => setCopyState('idle'), 3500)
      return
    }
    setCopyState('manual')
  }, [clearResetTimer])

  useEffect(() => {
    if (!autoCopy || attemptedAutoCopy.current) return
    attemptedAutoCopy.current = true
    const timer = setTimeout(() => { void copyLink() }, 0)
    return () => clearTimeout(timer)
  }, [autoCopy, copyLink])

  useEffect(() => clearResetTimer, [clearResetTimer])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (qrZoomed && !dialog.open) dialog.showModal()
    else if (!qrZoomed && dialog.open) dialog.close()
  }, [qrZoomed])

  async function triggerNativeShare() {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return
    try {
      await navigator.share({
        title: siteConfig.title,
        url: shareUrl,
      })
    } catch {
      // User cancelled share sheet; keep current state quiet.
    }
  }

  return (
    <div className="flex flex-col gap-5 animate-view-enter">
      <header className="text-center">
        <h1 className="font-serif m-0 text-page-title font-bold text-ink-primary">
          分享给身边的同学
        </h1>
        <p className="m-0 mt-1.5 text-control text-ink-secondary leading-relaxed">
          复制干净网址，或保存二维码发给同批备考的同学
        </p>
      </header>

      <div className="p-4 rounded-option bg-surface flex flex-col gap-3.5">
        <div className="flex items-center gap-2 p-1.5 pl-3.5 rounded-control bg-canvas">
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink-primary select-all">
            {shareUrl}
          </span>
          <Button
            variant={copyState === 'copied' ? 'surface' : 'cta'}
            size="sm"
            className={`shrink-0 px-3.5 ${copyState === 'copied' ? '!bg-correct-fill !text-correct-ink' : ''}`}
            onClick={() => void copyLink()}
          >
            {copyState === 'copied' ? (
              <>
                <CheckIcon />
                <span>已复制</span>
              </>
            ) : (
              <span>复制链接</span>
            )}
          </Button>
        </div>

        <p
          role="status"
          className={`m-0 text-xs text-center leading-relaxed ${
            copyState === 'copied'
              ? 'text-correct-ink font-medium'
              : 'text-ink-secondary'
          }`}
        >
          {copyState === 'copied'
            ? '链接已复制到剪贴板，直接粘贴发给同学即可。'
            : copyState === 'manual'
              ? '浏览器限制自动写入剪贴板，轻点上方「复制链接」即可复制。'
              : '仅复制纯网址，不附带推广文案。'}
        </p>
      </div>

      <div id="qr" className="p-5 rounded-option bg-surface flex flex-col items-center gap-3 text-center">
        <button
          type="button"
          aria-label="点击放大二维码"
          onClick={() => setQrZoomed(true)}
          className="tactile p-2.5 rounded-control bg-white inline-flex flex-col items-center gap-1"
        >
          <Image
            src={siteConfig.assets.shareQr}
            alt={siteConfig.assets.shareQrAlt}
            width={168}
            height={168}
            className="block w-42 h-42 rounded-tag"
            unoptimized
          />
        </button>
        <p className="m-0 text-xs text-ink-secondary">
          点击二维码可放大查看 · 长按或点击下方按钮保存图片
        </p>
        <div className="w-full flex flex-wrap items-center justify-center gap-2 pt-1">
          {canNativeShare && (
            <Button variant="cta" size="md" className="flex-1 min-w-32" onClick={() => void triggerNativeShare()}>
              调用系统分享
            </Button>
          )}
          <ActionLink
            variant="surface"
            size="md"
            className="flex-1 min-w-32 bg-canvas text-ink-primary"
            href={siteConfig.assets.shareQr}
            download="cqu-practice-qr.png"
          >
            保存二维码
          </ActionLink>
        </div>
      </div>

      <ActionLink variant="surface" size="lg" className="w-full" href={siteConfig.routes.practice}>
        前往题库开始刷题 →
      </ActionLink>

      <dialog
        ref={dialogRef}
        className="confirm-dialog text-center"
        aria-label="二维码大图预览"
        onCancel={(event) => {
          event.preventDefault()
          setQrZoomed(false)
        }}
        onClick={(event) => {
          if (event.target === dialogRef.current) setQrZoomed(false)
        }}
      >
        <div className="flex items-center justify-between gap-2 mb-4">
          <span className="font-serif text-base font-bold text-ink-primary">{siteConfig.title}</span>
          <Button variant="icon" aria-label="关闭大图预览" onClick={() => setQrZoomed(false)}>
            <CrossIcon />
          </Button>
        </div>
        <div className="p-3 rounded-option bg-white inline-block">
          <Image
            src={siteConfig.assets.shareQr}
            alt={siteConfig.assets.shareQrAlt}
            width={280}
            height={280}
            className="block w-64 h-64 max-w-full rounded-tag"
            unoptimized
          />
        </div>
        <p className="m-0 mt-3 text-xs text-ink-secondary">长按图片可直接保存或发送给同学</p>
        <div className="mt-4 flex items-center justify-center gap-2">
          <ActionLink
            variant="cta"
            size="md"
            className="flex-1"
            href={siteConfig.assets.shareQr}
            download="cqu-practice-qr.png"
          >
            保存高清二维码
          </ActionLink>
        </div>
      </dialog>
    </div>
  )
}
