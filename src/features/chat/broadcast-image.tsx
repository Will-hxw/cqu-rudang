'use client'

import Image from 'next/image'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui'
import { messages } from '@/config/messages'
import type { ChatMessage } from './types'

export function BroadcastImage({ image }: { image: NonNullable<ChatMessage['image']> }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const [zoomed, setZoomed] = useState(false)

  return (
    <>
      <button
        type="button"
        aria-label={messages.chat.broadcastPreview}
        aria-haspopup="dialog"
        className="block p-0 border-0 bg-transparent w-full max-w-80 rounded-compact cursor-zoom-in"
        onClick={() => {
          setOpen(true)
          dialog.current?.showModal()
        }}
      >
        <Image src={image.thumbnail} alt={messages.chat.broadcastImage} width={778} height={1100}
          unoptimized className="block w-full h-auto rounded-compact" />
      </button>
      <dialog
        ref={dialog}
        aria-label={messages.chat.broadcastPreview}
        className="bg-canvas text-ink-primary border-0 p-0 rounded-sheet shadow-desktop backdrop:bg-scrim overflow-hidden w-[min(96vw,1100px)] max-h-[94dvh]"
        onClick={event => { if (event.target === event.currentTarget) dialog.current?.close() }}
        onClose={() => { setOpen(false); setZoomed(false) }}
      >
        {open && (
          <div className="flex flex-col max-h-[94dvh]">
            <div className="flex justify-end gap-2 p-2 shrink-0">
              <Button variant="surface" size="sm" onClick={() => setZoomed(!zoomed)}>
                {zoomed ? messages.chat.fitImage : messages.chat.zoomImage}
              </Button>
              <Button variant="surface" size="sm" onClick={() => dialog.current?.close()}>{messages.common.close}</Button>
            </div>
            <div className="min-h-0 overflow-auto overscroll-contain">
              <Image src={image.src} alt={messages.chat.broadcastImage} unoptimized loading="eager" width={3508} height={4960}
                className="block h-auto max-w-none mx-auto" style={{ width: zoomed ? 'max(160%, 1080px)' : '100%' }} />
            </div>
          </div>
        )}
      </dialog>
    </>
  )
}
