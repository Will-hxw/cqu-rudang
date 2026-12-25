'use client'

import { type ChangeEvent, type PointerEvent, type RefObject, useCallback, useEffect, useRef, useState } from 'react'
import { withTimeoutSignal } from '@/browser-compat'
import { BottomDrawer, Button } from '@/components/ui'
import { messages } from '@/config/messages'
import { siteConfig } from '@/config/site'
import { requestJson, StudyRequestError } from '@/features/study/api'
import { invalidateSharedLeaderboard } from '@/features/study/shared-leaderboard-cache'
import { avatarMaxBytes, avatarOutputSize, detectAvatarImageType } from './avatar-validation'
import type { ChatProfile } from './types'

const stageSize = 240
const cropDiameter = 216
const maxRawBytes = 20 * 1024 * 1024

type LoadedSource = {
  dataUrl: string
  image: HTMLImageElement
  width: number
  height: number
  baseScale: number
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error('Failed to read file'))
    }
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'))
    reader.readAsDataURL(file)
  })
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new window.Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Failed to decode image'))
    image.src = src
  })
}

function dataUrlToBytes(dataUrl: string): Uint8Array<ArrayBuffer> {
  const comma = dataUrl.indexOf(',')
  const binary = atob(comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

function clampOffset(value: number, displayedSide: number) {
  const limit = Math.max(0, (displayedSide - cropDiameter) / 2)
  return Math.max(-limit, Math.min(limit, value))
}

function exportCroppedAvatar(source: LoadedSource, zoom: number, offsetX: number, offsetY: number) {
  const scale = source.baseScale * zoom
  const dispW = source.width * scale
  const dispH = source.height * scale
  const clampedX = clampOffset(offsetX, dispW)
  const clampedY = clampOffset(offsetY, dispH)
  const sx = (dispW / 2 - cropDiameter / 2 - clampedX) / scale
  const sy = (dispH / 2 - cropDiameter / 2 - clampedY) / scale
  const sSide = cropDiameter / scale

  const canvas = document.createElement('canvas')
  canvas.width = avatarOutputSize
  canvas.height = avatarOutputSize
  const context = canvas.getContext('2d')
  if (!context) return null
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, avatarOutputSize, avatarOutputSize)
  context.drawImage(source.image, sx, sy, sSide, sSide, 0, 0, avatarOutputSize, avatarOutputSize)

  const attempts: Array<{ mime: 'image/webp' | 'image/jpeg'; ext: 'webp' | 'jpg'; quality: number }> = [
    { mime: 'image/webp', ext: 'webp', quality: 0.86 },
    { mime: 'image/webp', ext: 'webp', quality: 0.72 },
    { mime: 'image/jpeg', ext: 'jpg', quality: 0.86 },
    { mime: 'image/jpeg', ext: 'jpg', quality: 0.72 },
    { mime: 'image/jpeg', ext: 'jpg', quality: 0.56 },
  ]

  for (const attempt of attempts) {
    const encoded = canvas.toDataURL(attempt.mime, attempt.quality)
    const bytes = dataUrlToBytes(encoded)
    const detected = detectAvatarImageType(bytes)
    if (detected?.ext === attempt.ext && bytes.byteLength <= avatarMaxBytes) {
      return {
        blob: new Blob([bytes], { type: detected.mime }),
        filename: `avatar.${detected.ext}`,
      }
    }
  }
  return null
}

export function useAvatarUploader(
  userId: string,
  inputRef: RefObject<HTMLInputElement | null>,
  onUpdated: (profile: ChatProfile) => void,
) {
  const [source, setSource] = useState<LoadedSource | null>(null)
  const [uploading, setUploading] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [error, setError] = useState('')

  const openPicker = useCallback(() => {
    setError('')
    inputRef.current?.click()
  }, [inputRef])

  const onFileChange = useCallback(async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    if (file.size === 0 || file.size > maxRawBytes) {
      setError(messages.chat.avatarReadError)
      return
    }
    setError('')
    try {
      const dataUrl = await readFileAsDataUrl(file)
      const image = await loadImage(dataUrl)
      const width = image.naturalWidth || image.width
      const height = image.naturalHeight || image.height
      if (!width || !height) throw new Error('Empty image')
      setSource({
        dataUrl,
        image,
        width,
        height,
        baseScale: Math.max(cropDiameter / width, cropDiameter / height),
      })
    } catch {
      setError(messages.chat.avatarReadError)
    }
  }, [])

  const confirmCrop = useCallback(async (zoom: number, offsetX: number, offsetY: number) => {
    if (!source || uploading) return
    const cropped = exportCroppedAvatar(source, zoom, offsetX, offsetY)
    if (!cropped) {
      setError(messages.chat.avatarReadError)
      return
    }
    setUploading(true)
    setError('')
    const { signal, cleanup } = withTimeoutSignal(20_000)
    try {
      const formData = new FormData()
      formData.append('image', cropped.blob, cropped.filename)
      const result = await requestJson<{ profile: ChatProfile }>(siteConfig.api.chatAvatarUpload, {
        method: 'PUT',
        headers: { [siteConfig.api.accountHeader]: userId },
        body: formData,
        signal,
      })
      invalidateSharedLeaderboard()
      onUpdated(result.profile)
      setSource(null)
    } catch (failure) {
      setError(failure instanceof StudyRequestError ? failure.message : messages.chat.avatarUploadError)
    } finally {
      cleanup()
      setUploading(false)
    }
  }, [onUpdated, source, uploading, userId])

  const resetAvatar = useCallback(async () => {
    if (resetting || uploading) return
    setResetting(true)
    setError('')
    const { signal, cleanup } = withTimeoutSignal(15_000)
    try {
      const result = await requestJson<{ profile: ChatProfile }>(siteConfig.api.chatAvatarUpload, {
        method: 'DELETE',
        headers: { [siteConfig.api.accountHeader]: userId },
        signal,
      })
      invalidateSharedLeaderboard()
      onUpdated(result.profile)
    } catch (failure) {
      setError(failure instanceof StudyRequestError ? failure.message : messages.chat.avatarResetError)
    } finally {
      cleanup()
      setResetting(false)
    }
  }, [onUpdated, resetting, uploading, userId])

  const closeCropper = useCallback(() => {
    if (uploading) return
    setSource(null)
    setError('')
  }, [uploading])

  return {
    source,
    uploading,
    resetting,
    error,
    clearError: () => setError(''),
    openPicker,
    onFileChange,
    confirmCrop,
    resetAvatar,
    closeCropper,
  }
}

function AvatarCropStage({
  source,
  uploading,
  error,
  onRepick,
  onConfirm,
}: {
  source: LoadedSource
  uploading: boolean
  error: string
  onRepick: () => void
  onConfirm: (zoom: number, offsetX: number, offsetY: number) => void
}) {
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const stageRef = useRef<HTMLDivElement>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const dragOrigin = useRef<{ x: number; y: number; startX: number; startY: number } | null>(null)
  const pinchOrigin = useRef<{ distance: number; zoom: number } | null>(null)

  const updateZoom = useCallback((nextZoom: number) => {
    const clampedZoom = Math.max(1, Math.min(3, nextZoom))
    const scale = source.baseScale * clampedZoom
    setZoom(clampedZoom)
    setOffset((previous) => ({
      x: clampOffset(previous.x, source.width * scale),
      y: clampOffset(previous.y, source.height * scale),
    }))
  }, [source])

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (uploading) return
    event.currentTarget.setPointerCapture(event.pointerId)
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pointers.current.size === 1) {
      dragOrigin.current = { x: event.clientX, y: event.clientY, startX: offset.x, startY: offset.y }
      pinchOrigin.current = null
    } else if (pointers.current.size === 2) {
      const [first, second] = [...pointers.current.values()]
      pinchOrigin.current = {
        distance: Math.hypot(second.x - first.x, second.y - first.y) || 1,
        zoom,
      }
      dragOrigin.current = null
    }
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (uploading || !pointers.current.has(event.pointerId)) return
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pointers.current.size === 2 && pinchOrigin.current) {
      const [first, second] = [...pointers.current.values()]
      const distance = Math.hypot(second.x - first.x, second.y - first.y)
      updateZoom(pinchOrigin.current.zoom * (distance / pinchOrigin.current.distance))
      return
    }
    if (pointers.current.size === 1 && dragOrigin.current) {
      const scale = source.baseScale * zoom
      const dx = event.clientX - dragOrigin.current.x
      const dy = event.clientY - dragOrigin.current.y
      setOffset({
        x: clampOffset(dragOrigin.current.startX + dx, source.width * scale),
        y: clampOffset(dragOrigin.current.startY + dy, source.height * scale),
      })
    }
  }

  function handlePointerUp(event: PointerEvent<HTMLDivElement>) {
    pointers.current.delete(event.pointerId)
    if (pointers.current.size === 1) {
      const [remaining] = [...pointers.current.values()]
      dragOrigin.current = { x: remaining.x, y: remaining.y, startX: offset.x, startY: offset.y }
      pinchOrigin.current = null
    } else {
      dragOrigin.current = null
      pinchOrigin.current = null
    }
  }

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const onWheel = (event: WheelEvent) => {
      if (uploading) return
      event.preventDefault()
      updateZoom(zoom - event.deltaY * 0.0018)
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => stage.removeEventListener('wheel', onWheel)
  }, [uploading, updateZoom, zoom])

  const displayScale = source.baseScale * zoom
  const dispW = source.width * displayScale
  const dispH = source.height * displayScale

  return (
    <>
      <div
        ref={stageRef}
        className="relative overflow-hidden rounded-option bg-surface touch-none select-none cursor-grab active:cursor-grabbing"
        style={{ width: stageSize, height: stageSize }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={source.dataUrl}
          alt=""
          draggable={false}
          className="pointer-events-none select-none absolute top-1/2 left-1/2 max-w-none"
          style={{
            width: `${dispW}px`,
            height: `${dispH}px`,
            transform: `translate3d(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px), 0)`,
          }}
        />
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 w-full h-full"
          viewBox={`0 0 ${stageSize} ${stageSize}`}
        >
          <defs>
            <mask id="avatar-crop-circle-mask">
              <rect width={stageSize} height={stageSize} fill="white" />
              <circle cx={stageSize / 2} cy={stageSize / 2} r={cropDiameter / 2} fill="black" />
            </mask>
          </defs>
          <rect width={stageSize} height={stageSize} fill="rgba(0,0,0,0.52)" mask="url(#avatar-crop-circle-mask)" />
          <circle
            cx={stageSize / 2}
            cy={stageSize / 2}
            r={cropDiameter / 2}
            fill="none"
            stroke="rgba(255,255,255,0.88)"
            strokeWidth="1.5"
          />
        </svg>
      </div>

      <p className="m-0 text-xs text-ink-muted">{messages.chat.cropAvatarHint}</p>

      <div className="w-full max-w-64 flex items-center gap-2.5">
        <Button variant="surface" size="xs" disabled={uploading || zoom <= 1} onClick={() => updateZoom(zoom - 0.2)} aria-label="缩小">
          −
        </Button>
        <input
          type="range"
          min={1}
          max={3}
          step={0.02}
          value={zoom}
          disabled={uploading}
          aria-label="缩放比例"
          onChange={(event) => updateZoom(Number(event.target.value))}
          className="flex-1 accent-black dark:accent-white cursor-pointer"
        />
        <Button variant="surface" size="xs" disabled={uploading || zoom >= 3} onClick={() => updateZoom(zoom + 0.2)} aria-label="放大">
          +
        </Button>
      </div>

      {error && <p className="m-0 text-xs text-wrong-ink text-center" role="alert">{error}</p>}

      <div className="w-full flex items-center justify-end gap-2.5 pt-1">
        <Button variant="surface" size="md" disabled={uploading} onClick={onRepick}>
          {messages.chat.repickAvatar}
        </Button>
        <Button variant="cta" size="md" disabled={uploading} onClick={() => onConfirm(zoom, offset.x, offset.y)}>
          {uploading ? messages.chat.uploadingAvatar : messages.chat.confirmAvatar}
        </Button>
      </div>
    </>
  )
}

export function AvatarCropDrawer({
  source,
  uploading,
  error,
  onClose,
  onRepick,
  onConfirm,
}: {
  source: LoadedSource | null
  uploading: boolean
  error: string
  onClose: () => void
  onRepick: () => void
  onConfirm: (zoom: number, offsetX: number, offsetY: number) => void
}) {
  return (
    <BottomDrawer
      open={Boolean(source)}
      onClose={onClose}
      title={messages.chat.cropAvatarTitle}
      closeLabel={messages.common.cancel}
      bodyClassName="flex flex-col items-center gap-4"
    >
      {source && (
        <AvatarCropStage
          key={source.dataUrl}
          source={source}
          uploading={uploading}
          error={error}
          onRepick={onRepick}
          onConfirm={onConfirm}
        />
      )}
    </BottomDrawer>
  )
}
